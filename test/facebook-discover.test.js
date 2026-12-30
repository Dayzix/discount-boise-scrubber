import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { discoverAuctionPosts, normalizeGroupUrl } from '../src/facebook/discover.js';
import { parseClosingTime } from '../src/time.js';
import { groupFeedPage, startMockServer } from '../test-support/facebook-mock.mjs';

const execFileAsync = promisify(execFile);
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let server;
let rootDir;

before(async () => {
  rootDir = await mkdtemp(path.join(os.tmpdir(), 'fb-discover-'));
  const feedHtml = groupFeedPage({
    groupId: '12345',
    auctions: [
      {
        lot: 'Sun301',
        fbid: '9001',
        postId: '501',
        title: 'Sunday Quilt',
        closing: 'Auction Ends Today 12/26 at 10:10pm (MST)',
      },
      {
        lot: 'Sun302',
        fbid: '9002',
        postId: '502',
        title: 'Long description item',
        closing: 'Auction Ends Today 12/26 at 10:30pm (MST)',
        truncated: true,
      },
      {
        lot: 'Sun303',
        fbid: '9003',
        postId: '503',
        title: 'No closing line',
        unresolvedClosing: true,
      },
      {
        lot: 'Sun299',
        fbid: '9004',
        postId: '504',
        title: 'Yesterday item',
        closing: 'Auction Ends Today 12/25 at 10:10pm (MST)',
      },
    ],
  });

  server = await startMockServer((request, url) => {
    if (
      url.pathname === '/groups/12345' ||
      url.pathname === '/groups/12345/' ||
      url.pathname === '/groups/12345/search/'
    ) {
      return feedHtml;
    }
    return undefined;
  });
});

after(async () => {
  try {
    if (server) {
      await server.close();
    }
  } finally {
    if (rootDir) {
      await rm(rootDir, { recursive: true, force: true });
    }
  }
});

test('normalizeGroupUrl extracts group keys and rejects non-group URLs', () => {
  const normalized = normalizeGroupUrl('https://www.facebook.com/groups/1417128775568470?sorting=1');
  assert.equal(normalized.groupKey, '1417128775568470');
  assert.equal(normalized.numericGroupId, '1417128775568470');
  assert.equal(normalized.url, 'https://www.facebook.com/groups/1417128775568470/');

  assert.throws(() => normalizeGroupUrl('https://www.facebook.com/'), /groups/);
  assert.throws(() => normalizeGroupUrl('not a url'), /Invalid group URL/);
});

test('discoverAuctionPosts scans a feed, expands truncated captions, filters date, and keeps unresolved closings', async () => {
  const profileDir = path.join(rootDir, 'discover-profile');
  const cutoff = parseClosingTime('2026-12-26 22:00');
  const result = await discoverAuctionPosts({
    groupUrl: `${server.baseUrl}/groups/12345`,
    auctionDate: cutoff,
    maxPosts: 10,
    maxScrolls: 2,
    scrollStepPx: 800,
    scrollPauseMs: 0,
    initialWaitMs: 0,
    profileDir,
    headless: true,
    now: new Date('2026-12-26T20:00:00-07:00'),
  });

  assert.equal(result.group.groupKey, '12345');
  assert.equal(result.targetDateKey, '2026-12-26');
  assert.deepEqual(
    result.posts.map((post) => post.lot_number),
    ['Sun301', 'Sun302', 'Sun303'],
  );
  assert.equal(result.unresolvedClosing, 1);
  assert.equal(result.skipped.otherDate, 1);

  const [first, second, third] = result.posts;
  assert.equal(first.post_url, `${server.baseUrl}/photo/?fbid=9001&set=g.12345`);
  assert.equal(first.closes_at, '2026-12-27T05:10:00.000Z');
  assert.equal(first.closing_text, 'Auction Ends Today 12/26 at 10:10pm (MST)');
  assert.equal(second.post_url, `${server.baseUrl}/photo/?fbid=9002&set=g.12345`);
  assert.equal(second.closes_at, '2026-12-27T05:30:00.000Z');
  assert.match(second.closing_text, /10:30pm \(MST\)/);
  assert.equal(third.post_url, `${server.baseUrl}/photo/?fbid=9003&set=g.12345`);
  assert.equal(third.closes_at, '');
  assert.equal(third.closing_text, '');
});

test('fb:discover CLI writes the discovered manifest and reports lots', async () => {
  const outPath = path.join(rootDir, 'imports', 'discovered.jsonl');
  const profileDir = path.join(rootDir, 'cli-discover-profile');
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [
      'src/facebook/cli.js',
      'discover',
      '--group',
      `${server.baseUrl}/groups/12345`,
      '--search',
      'Auction Ends 12/26 at',
      '--closing',
      '2026-12-26 22:00',
      '--max-posts',
      '10',
      '--max-scrolls',
      '2',
      '--scroll-pause-ms',
      '0',
      '--profile-dir',
      profileDir,
      '--out',
      outPath,
    ],
    { cwd: PROJECT_ROOT, timeout: 60_000 },
  );

  assert.equal(stderr, '');
  assert.match(stdout, /Discovered 2 auction posts/);
  assert.match(stdout, /Unresolved closing times from feed: 0/);
  assert.match(stdout, /Lots: Sun301, Sun302/);
  assert.match(stdout, /"noClosing":1/);
  assert.match(stdout, /Manifest saved to:/);

  const lines = (await readFile(outPath, 'utf8')).trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]).lot_number, 'Sun301');
  assert.equal(JSON.parse(lines[1]).closes_at, '2026-12-27T05:30:00.000Z');
  assert.ok(path.isAbsolute(outPath));
});
