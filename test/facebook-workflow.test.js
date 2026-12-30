import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readPostManifest } from '../src/facebook/manifest.js';
import { writePassMarker } from '../src/facebook/verification.js';
import {
  absoluteComment,
  groupFeedPage,
  loginPage,
  photoViewerPage,
  postPage,
  startMockServer,
  tooltipComment,
} from '../test-support/facebook-mock.mjs';

const execFileAsync = promisify(execFile);
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_CLOSING = '2026-12-26 22:00';
const NIGHTLY_CLOSING = '2026-12-27 22:00';

const TEST_POSTS = [
  {
    lot: '1',
    title: 'Lot 1 — Busy Quilt',
    busy: true,
    last: 'Sam R.',
    noComments: false,
    before: 3,
    after: 1,
    build() {
      const initial = [
        absoluteComment({ author: 'Maya C.', iso: '2026-12-26T21:48:00-07:00', id: 'm' }),
        absoluteComment({ author: 'Jordan L.', iso: '2026-12-26T21:57:00-07:00', id: 'j' }),
        absoluteComment({ author: 'Sam R.', iso: '2026-12-26T22:00:00-07:00', id: 's' }),
      ].join('\n');
      const hidden = absoluteComment({
        author: 'Alex P.',
        iso: '2026-12-26T22:03:00-07:00',
        id: 'a',
      });
      return postPage({
        title: this.title,
        commentsHtml: `${initial}\n<div id="hidden-comments"></div>`,
        extraHtml:
          '<button id="view-more" type="button">View all 4 comments</button><span id="count"></span>',
        script: `
          document.getElementById('view-more').addEventListener('click', () => {
            document.getElementById('hidden-comments').innerHTML = ${JSON.stringify(hidden)};
            document.getElementById('view-more').remove();
            document.getElementById('count').textContent = '4 comments';
          });
        `,
      });
    },
  },
  {
    lot: '2',
    title: 'Lot 2 — Out of Order',
    last: 'Taylor K.',
    noComments: false,
    before: 3,
    after: 0,
    build() {
      return postPage({
        title: this.title,
        commentsHtml: [
          absoluteComment({ author: 'Taylor K.', iso: '2026-12-26T21:58:00-07:00', id: 't' }),
          absoluteComment({ author: 'Maya C.', iso: '2026-12-26T21:40:00-07:00', id: 'm' }),
          absoluteComment({ author: 'Diego R.', iso: '2026-12-26T21:52:00-07:00', id: 'd' }),
        ].join('\n'),
        extraHtml: '<span>3 comments</span>',
      });
    },
  },
  {
    lot: '3',
    title: 'Lot 3 — After Close',
    last: 'Parker L.',
    noComments: false,
    before: 1,
    after: 2,
    build() {
      return postPage({
        title: this.title,
        commentsHtml: [
          absoluteComment({ author: 'Parker L.', iso: '2026-12-26T21:55:00-07:00', id: 'p' }),
          absoluteComment({ author: 'Alex P.', iso: '2026-12-26T22:02:00-07:00', id: 'a' }),
          absoluteComment({ author: 'Sam R.', iso: '2026-12-26T22:10:00-07:00', id: 's' }),
        ].join('\n'),
        extraHtml: '<span>3 comments</span>',
      });
    },
  },
  {
    lot: '4',
    title: 'Lot 4 — Empty Lot',
    last: '',
    noComments: true,
    before: 0,
    after: 0,
    build() {
      return postPage({ title: this.title, commentsHtml: '', extraHtml: '<p>No comments yet.</p>' });
    },
  },
  {
    lot: '5',
    title: 'Lot 5 — Late Only',
    last: '',
    noComments: true,
    before: 0,
    after: 2,
    build() {
      return postPage({
        title: this.title,
        commentsHtml: [
          absoluteComment({ author: 'Alex P.', iso: '2026-12-26T22:04:00-07:00', id: 'a' }),
          absoluteComment({ author: 'Sam R.', iso: '2026-12-26T22:09:00-07:00', id: 's' }),
        ].join('\n'),
        extraHtml: '<span>2 comments</span>',
      });
    },
  },
  {
    lot: '6',
    title: 'Lot 6 — Exact Cutoff',
    last: 'Riley T.',
    noComments: false,
    before: 2,
    after: 1,
    build() {
      return postPage({
        title: this.title,
        commentsHtml: [
          absoluteComment({ author: 'Casey M.', iso: '2026-12-26T21:59:00-07:00', id: 'c' }),
          absoluteComment({ author: 'Riley T.', iso: '2026-12-26T22:00:00-07:00', id: 'r' }),
          absoluteComment({ author: 'Avery B.', iso: '2026-12-26T22:01:00-07:00', id: 'a' }),
        ].join('\n'),
        extraHtml: '<span>3 comments</span>',
      });
    },
  },
  ...[
    ['7', 'Lot 7 — Cutting Board', 'Maya C.', '2026-12-26T21:51:00-07:00', 'Jordan L.', '2026-12-26T21:59:00-07:00'],
    ['8', 'Lot 8 — Lantern', 'Diego R.', '2026-12-26T21:45:00-07:00', 'Parker L.', '2026-12-26T21:58:00-07:00'],
    ['9', 'Lot 9 — Quilt', 'Sam R.', '2026-12-26T21:50:00-07:00', 'Taylor K.', '2026-12-26T21:59:00-07:00'],
    ['10', 'Lot 10 — Books', 'Alex P.', '2026-12-26T21:55:00-07:00', 'Casey M.', '2026-12-26T21:58:00-07:00'],
  ].map(([lot, title, firstAuthor, firstIso, lastAuthor, lastIso]) => ({
    lot,
    title,
    last: lastAuthor,
    noComments: false,
    before: 2,
    after: 0,
    build() {
      return postPage({
        title,
        commentsHtml: [
          absoluteComment({ author: firstAuthor, iso: firstIso, id: `${lot}-a` }),
          absoluteComment({ author: lastAuthor, iso: lastIso, id: `${lot}-b` }),
        ].join('\n'),
        extraHtml: '<span>2 comments</span>',
      });
    },
  })),
];

const AUTO_GROUP_ID = '1417128775568470';
const AUTO_POSTS = Array.from({ length: 20 }, (_, index) => {
  const lot = `Auto${index + 1}`;
  return {
    lot,
    fbid: `800${index + 1}`,
    postId: `700${index + 1}`,
    title: `Auto Item ${index + 1}`,
    closing: 'Auction Ends 12/26 at 10:30pm (MST)',
  };
});
const AUTO_FEED_HTML = groupFeedPage({ groupId: AUTO_GROUP_ID, auctions: AUTO_POSTS });

let server;
let rootDir;

function runCli(args, options = {}) {
  const exec = (env) =>
    execFileAsync(process.execPath, ['src/facebook/cli.js', ...args], {
      cwd: PROJECT_ROOT,
      timeout: 180_000,
      env: env ?? process.env,
    });
  return exec(options.env).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    (error) => ({
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    }),
  );
}

async function writeJsonLines(filePath, lines) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf8');
}

before(async () => {
  rootDir = await mkdtemp(path.join(os.tmpdir(), 'fb-workflow-'));
  server = await startMockServer((request, url) => {
    if (
      url.pathname === `/groups/${AUTO_GROUP_ID}` ||
      url.pathname === `/groups/${AUTO_GROUP_ID}/` ||
      url.pathname === `/groups/${AUTO_GROUP_ID}/search/`
    ) {
      return AUTO_FEED_HTML;
    }
    if (url.pathname === '/photo/' || url.pathname === '/photo') {
      const fbid = url.searchParams.get('fbid');
      const post = AUTO_POSTS.find((candidate) => candidate.fbid === fbid);
      if (!post) {
        return undefined;
      }
      return photoViewerPage({
        title: post.title,
        lot: post.lot,
        closesText: post.closing,
        comments: [
          {
            author: `Buyer ${post.lot}`,
            relativeLabel: '52 minutes ago',
            shortTime: '52m',
            tooltip: 'Saturday, December 26, 2026 at 7:07 PM',
            bid: '30',
          },
        ],
      });
    }
    if (url.pathname.startsWith('/fb/post/')) {
      const lot = url.pathname.split('/').pop();
      const post = TEST_POSTS.find((candidate) => candidate.lot === lot);
      return post ? post.build() : undefined;
    }
    if (url.pathname.startsWith('/nightly/post/')) {
      const lot = Number(url.pathname.split('/').pop());
      if (!Number.isInteger(lot) || lot < 1 || lot > 300) {
        return undefined;
      }
      if (lot === 42) {
        return postPage({
          title: 'Lot 420 — Mismatch Item',
          commentsHtml: absoluteComment({
            author: 'Maya C.',
            iso: '2026-12-27T21:50:00-07:00',
            id: 'm',
          }),
          extraHtml: '<span>1 comment</span>',
        });
      }
      if (lot === 43) {
        return { status: 500, html: '<h1>Server error</h1>' };
      }
      if (lot === 44) {
        return postPage({
          title: 'Lot 44 — Nightly Item 44',
          commentsHtml: [
            absoluteComment({ author: 'Maya C.', iso: '2026-12-27T21:50:00-07:00', id: 'm' }),
            tooltipComment({
              author: 'Priya S.',
              tooltip: 'a little while ago',
              relative: '1h',
              id: 'p',
            }),
          ].join('\n'),
          extraHtml: '<span>2 comments</span>',
        });
      }
      if (lot === 50) {
        return postPage({
          title: 'Lot 50 — Nightly Item 50',
          commentsHtml: '',
          extraHtml: '<p>No comments yet.</p>',
        });
      }
      return postPage({
        title: `Lot ${lot} — Nightly Item ${lot}`,
        commentsHtml: [
          absoluteComment({ author: 'Maya C.', iso: '2026-12-27T21:50:00-07:00', id: 'a' }),
          absoluteComment({ author: 'Jordan L.', iso: '2026-12-27T21:55:00-07:00', id: 'b' }),
        ].join('\n'),
        extraHtml: '<span>2 comments</span>',
      });
    }
    if (url.pathname.startsWith('/login-nightly/')) {
      return loginPage();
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

test('10-post test, Facebook comparison, pass gate, and 300-lot nightly run with missing-post reporting', async () => {
  const stateDir = path.join(rootDir, 'state');
  const outDir = path.join(rootDir, 'out');
  const profileDir = path.join(rootDir, 'profile');
  const testManifestPath = path.join(rootDir, 'imports', 'facebook-test-10.jsonl');
  const templatePath = path.join(rootDir, 'imports', 'observed-10.template.jsonl');
  const goodObservedPath = path.join(rootDir, 'imports', 'observed-10.jsonl');
  const badObservedPath = path.join(rootDir, 'imports', 'observed-10-bad.jsonl');
  const nightlyManifestPath = path.join(rootDir, 'imports', 'facebook-posts-300.jsonl');

  await writeJsonLines(
    testManifestPath,
    TEST_POSTS.map((post) => ({
      post_url: `${server.baseUrl}/fb/post/${post.lot}`,
      lot_number: post.lot,
      title_hint: post.title,
      ...(post.busy ? { test_role: 'busy_both_sides' } : {}),
    })),
  );

  const nightlyPosts = [];
  for (let lot = 1; lot <= 300; lot += 1) {
    nightlyPosts.push({
      post_url: `${server.baseUrl}/nightly/post/${lot}`,
      lot_number: String(lot),
      title_hint: `Lot ${lot} — Nightly Item ${lot}`,
    });
  }
  await writeJsonLines(nightlyManifestPath, nightlyPosts);

  await writeJsonLines(
    goodObservedPath,
    TEST_POSTS.map((post) => ({
      post_url: `${server.baseUrl}/fb/post/${post.lot}`,
      observed_title: post.title,
      observed_lot_number: post.lot,
      observed_last_commenter: post.last,
      observed_no_comments: post.noComments,
    })),
  );
  await writeJsonLines(
    badObservedPath,
    TEST_POSTS.map((post) => ({
      post_url: `${server.baseUrl}/fb/post/${post.lot}`,
      observed_title: post.title,
      observed_lot_number: post.lot,
      observed_last_commenter: post.lot === '6' ? 'Wrong Name' : post.last,
      observed_no_comments: post.noComments,
    })),
  );

  const common = [
    '--state-dir',
    stateDir,
    '--out-dir',
    outDir,
    '--profile-dir',
    profileDir,
    '--delay-ms',
    '0',
    '--no-ai',
  ];

  const gated = await runCli(['nightly', '--manifest', nightlyManifestPath, ...common]);
  assert.equal(gated.code, 1);
  assert.match(gated.stderr, /Facebook validation test has not passed yet/);
  assert.equal((await readdir(outDir).catch(() => [])).some((name) => name.startsWith('facebook-nightly-')), false);

  const testRun = await runCli([
    'test',
    '--manifest',
    testManifestPath,
    '--closing',
    TEST_CLOSING,
    '--observed-template',
    templatePath,
    ...common,
  ]);
  assert.equal(testRun.code, 0, testRun.stderr);
  assert.match(testRun.stdout, /Status counts: OK 8 \| No comments\. 2 \| Couldn’t read\. 0 \| Needs review\. 0/);
  assert.match(testRun.stdout, /Busy thread lot 1: status OK, comments before cutoff 3, after cutoff 1/);
  assert.match(testRun.stdout, /Auction sheet \(XLSX\):/);
  assert.match(testRun.stdout, /Detailed test report CSV:/);

  const testCsvPath = path.join(outDir, 'facebook-test-2026-12-26.csv');
  const testCsv = await readFile(testCsvPath, 'utf8');
  assert.equal(testCsv.trimEnd().split('\n').length, 11);
  assert.match(testCsv, /Lot 1 — Busy Quilt,1,Sam R\.,2026-12-26 22:00:00 MST,OK,3,1,yes,4,4,/);
  assert.match(testCsv, /Lot 4 — Empty Lot,4,,,No comments\.,0,0,yes,0,,/);

  const templateLines = (await readFile(templatePath, 'utf8')).trimEnd().split('\n');
  assert.equal(templateLines.length, 10);
  assert.equal(JSON.parse(templateLines[0]).observed_title, '');
  assert.equal((await readdir(stateDir)).includes('facebook-test-pass.json'), false);

  const badCheck = await runCli([
    'check',
    '--manifest',
    testManifestPath,
    '--observed',
    badObservedPath,
    '--state-dir',
    stateDir,
    '--out-dir',
    outDir,
  ]);
  assert.equal(badCheck.code, 1);
  assert.match(badCheck.stdout, /TEST NOT MATCHED/);
  assert.match(badCheck.stdout, /Lot 6: NO MATCH/);
  assert.equal((await readdir(stateDir)).includes('facebook-test-pass.json'), false);

  const goodCheck = await runCli([
    'check',
    '--manifest',
    testManifestPath,
    '--observed',
    goodObservedPath,
    '--state-dir',
    stateDir,
    '--out-dir',
    outDir,
  ]);
  assert.equal(goodCheck.code, 0, goodCheck.stderr);
  assert.match(goodCheck.stdout, /Comparison: 10\/10 rows matched/);
  assert.match(goodCheck.stdout, /Busy thread lot 1: VERIFIED/);
  assert.match(goodCheck.stdout, /TEST MATCHED/);
  assert.match(goodCheck.stdout, /nothing has been scheduled/);

  const passMarker = JSON.parse(
    await readFile(path.join(stateDir, 'facebook-test-pass.json'), 'utf8'),
  );
  assert.equal(passMarker.passed, true);
  assert.equal(passMarker.postCount, 10);
  assert.equal(passMarker.busyThreadVerified, true);
  assert.equal(passMarker.matchedRows, 10);

  const comparisonCsv = await readFile(
    path.join(outDir, 'facebook-test-comparison-2026-12-26.csv'),
    'utf8',
  );
  const comparisonLines = comparisonCsv.trimEnd().split('\n');
  assert.equal(comparisonLines.length, 11);

  const nightlyRun = await runCli([
    'nightly',
    '--manifest',
    nightlyManifestPath,
    '--closing',
    NIGHTLY_CLOSING,
    ...common,
  ]);
  assert.equal(nightlyRun.code, 3, nightlyRun.stderr);
  assert.match(nightlyRun.stdout, /Posts requested: 300; daily rows: 300; duplicate rows skipped: 0/);
  assert.match(
    nightlyRun.stdout,
    /Status counts: OK 296 \| No comments\. 1 \| Couldn’t read\. 1 \| Needs review\. 2/,
  );
  assert.match(nightlyRun.stdout, /Missing posts\/lots: 42/);
  assert.match(nightlyRun.stdout, /Unexpected lots: 420/);
  assert.match(nightlyRun.stdout, /Couldn’t read posts: 43/);
  assert.match(nightlyRun.stdout, /Login problems: none/);
  assert.match(nightlyRun.stdout, /Nightly status: ISSUES FOUND/);
  assert.match(nightlyRun.stdout, /Run time: \d+\.\d{2}s/);

  const nightlyCsvPath = path.join(outDir, 'facebook-auction-close-2026-12-27.csv');
  const nightlyCsv = await readFile(nightlyCsvPath, 'utf8');
  const nightlyLines = nightlyCsv.trimEnd().split('\n');
  assert.equal(nightlyLines.length, 301);
  assert.equal(nightlyLines[0], 'post_url,title,lot_number,latest_commenter,comment_time,status');
  assert.equal(nightlyCsv.includes('-duplicate'), false);

  const runReport = JSON.parse(
    await readFile(path.join(outDir, 'facebook-nightly-2026-12-27-run-report.json'), 'utf8'),
  );
  assert.equal(runReport.ok, false);
  assert.equal(runReport.dailyRows, 300);
  assert.deepEqual(runReport.missingLots, ['42']);
  assert.deepEqual(runReport.unexpectedLots, ['420']);
  assert.equal(runReport.verificationOk, false);
  assert.equal(runReport.loginProblem, null);
  assert.equal(runReport.unreadablePosts.length, 1);
  assert.equal(runReport.needsReviewPosts.length, 2);
  assert.equal(runReport.statusCounts.OK, 296);
  assert.equal(runReport.statusCounts['No comments.'], 1);
  assert.equal(runReport.statusCounts['Couldn’t read.'], 1);
  assert.equal(runReport.statusCounts['Needs review.'], 2);
  assert.equal(runReport.testPass.busyThreadVerified, true);
});

test('fb:test --auto discovers 20 posts from the group feed and uses each post’s stated closing time', async () => {
  const stateDir = path.join(rootDir, 'auto-state');
  const outDir = path.join(rootDir, 'auto-out');
  const profileDir = path.join(rootDir, 'auto-profile');
  const manifestPath = path.join(rootDir, 'imports', 'auto-test-10.jsonl');
  const templatePath = path.join(rootDir, 'imports', 'auto-observed.template.jsonl');

  const run = await runCli([
    'test',
    '--auto',
    '--group',
    `${server.baseUrl}/groups/${AUTO_GROUP_ID}`,
    '--search',
    'Auction Ends 12/26 at',
    '--closing',
    TEST_CLOSING,
    '--manifest',
    manifestPath,
    '--observed-template',
    templatePath,
    '--state-dir',
    stateDir,
    '--out-dir',
    outDir,
    '--profile-dir',
    profileDir,
    '--delay-ms',
    '0',
    '--no-ai',
    '--max-scrolls',
    '1',
    '--scroll-pause-ms',
    '0',
  ]);

  assert.equal(run.code, 0, run.stderr);
  assert.match(run.stdout, /Auto-discovered 20 auction posts/);
  assert.match(run.stdout, /Results \(20 posts; auction number, bid, winner, description\):/);
  assert.match(run.stdout, /1\. Auto1 — Auto Item 1/);
  assert.match(run.stdout, /Bid: \$30\.00 \| Winner \(last commenter\): Buyer Auto1/);
  assert.match(run.stdout, /Auction sheet \(XLSX\):/);
  assert.match(run.stdout, /Auction sheet \(CSV\):/);
  assert.match(
    run.stdout,
    /Status counts: OK 20 \| No comments\. 0 \| Couldn’t read\. 0 \| Needs review\. 0/,
  );
  assert.match(run.stdout, /Busy-thread check: no post has comments on both sides/);

  const manifestLines = (await readFile(manifestPath, 'utf8')).trimEnd().split('\n');
  assert.equal(manifestLines.length, 20);
  const firstManifest = JSON.parse(manifestLines[0]);
  assert.equal(firstManifest.lot_number, 'Auto1');
  assert.equal(firstManifest.closes_at, '2026-12-27T05:30:00.000Z');
  assert.equal(
    firstManifest.post_url,
    `${server.baseUrl}/photo/?fbid=8001&set=g.${AUTO_GROUP_ID}`,
  );
  assert.equal(JSON.parse(manifestLines[19]).lot_number, 'Auto20');

  const testResult = JSON.parse(
    await readFile(path.join(stateDir, 'facebook-test-latest.json'), 'utf8'),
  );
  assert.equal(testResult.mode, 'auto-discover');
  assert.equal(testResult.post_count, 20);
  assert.equal(testResult.rows.length, 20);
  assert.ok(
    testResult.rows.every(
      (row) =>
        row.status === 'OK' &&
        row.closing_source === 'post' &&
        row.closing_time === '2026-12-26 22:30:00 MST' &&
        row.comments_before_cutoff === 1 &&
        row.item_description === row.title,
    ),
  );

  const reportCsv = await readFile(path.join(outDir, 'facebook-test-2026-12-26.csv'), 'utf8');
  assert.match(reportCsv, /closing_time,item_description,bid,description/);
  assert.equal(reportCsv.trimEnd().split('\n').length, 21);

  const sheetCsvPath = path.join(outDir, 'facebook-test-sheet-2026-12-26.csv');
  const sheetCsv = await readFile(sheetCsvPath, 'utf8');
  const sheetLines = sheetCsv.trimEnd().split('\n');
  assert.equal(sheetLines.length, 26);
  assert.equal(sheetLines[0], 'SATURDAY,12/26,,');
  assert.equal(sheetLines[1], 'Auction #,Bid,Winner,Description');
  assert.equal(sheetLines[2], 'Auto1,$30.00,Buyer Auto1,Auto Item 1');
  assert.equal(sheetLines[21], 'Auto20,$30.00,Buyer Auto20,Auto Item 20');
  assert.equal(sheetLines[22], '');
  assert.equal(sheetLines[23], '0 no bids,,,');
  assert.equal(sheetLines[24], '20 sold,,,');
  assert.equal(sheetLines[25], '$600 total bids,,,');

  const sheetXlsxPath = path.join(outDir, 'facebook-test-sheet-2026-12-26.xlsx');
  const sheetXlsx = await readFile(sheetXlsxPath);
  assert.equal(sheetXlsx.subarray(0, 2).toString('utf8'), 'PK');
  assert.ok(sheetXlsx.length > 500);
  assert.equal(testResult.sheet_csv, sheetCsvPath);
  assert.equal(testResult.sheet_xlsx, sheetXlsxPath);
  assert.equal((await readdir(stateDir)).includes('facebook-test-pass.json'), false);
});

test('nightly --auto exits 4 when discovery finds no auction posts for the date', async () => {
  const stateDir = path.join(rootDir, 'empty-state');
  const outDir = path.join(rootDir, 'empty-out');
  const profileDir = path.join(rootDir, 'empty-profile');
  const manifestPath = path.join(rootDir, 'imports', 'auto-empty.jsonl');

  const run = await runCli([
    'nightly',
    '--auto',
    '--allow-unvalidated',
    '--group',
    `${server.baseUrl}/groups/${AUTO_GROUP_ID}`,
    '--search',
    'Auction Ends 12/25 at',
    '--closing',
    '2026-12-25 22:00',
    '--expected-posts',
    '0',
    '--manifest',
    manifestPath,
    '--state-dir',
    stateDir,
    '--out-dir',
    outDir,
    '--profile-dir',
    profileDir,
    '--delay-ms',
    '0',
    '--no-ai',
    '--max-scrolls',
    '1',
    '--scroll-pause-ms',
    '0',
  ]);

  assert.equal(run.code, 4, run.stderr);
  assert.match(run.stderr, /found no auction posts closing on 2026-12-25/);
});

test('nightly reports a login problem, writes a run report, and does not write a daily CSV', async () => {
  const stateDir = path.join(rootDir, 'login-state');
  const outDir = path.join(rootDir, 'login-out');
  const profileDir = path.join(rootDir, 'login-profile');
  const manifestPath = path.join(rootDir, 'imports', 'facebook-posts-300-login.jsonl');

  await writePassMarker(path.join(stateDir, 'facebook-test-pass.json'), {
    passed: true,
    verifiedAt: '2026-12-26T23:00:00.000Z',
    postCount: 10,
    busyThreadVerified: true,
    matchedRows: 10,
  });

  const posts = [];
  for (let lot = 1; lot <= 300; lot += 1) {
    posts.push({
      post_url: `${server.baseUrl}/login-nightly/${lot}`,
      lot_number: String(lot),
    });
  }
  await writeJsonLines(manifestPath, posts);

  const run = await runCli([
    'nightly',
    '--manifest',
    manifestPath,
    '--closing',
    '2026-12-25 22:00',
    '--state-dir',
    stateDir,
    '--out-dir',
    outDir,
    '--profile-dir',
    profileDir,
    '--delay-ms',
    '0',
    '--no-ai',
  ]);

  assert.equal(run.code, 2);
  assert.match(run.stderr, /LOGIN PROBLEM/);
  assert.match(run.stderr, /No nightly daily CSV was written/);

  const files = await readdir(outDir);
  assert.deepEqual(files, ['facebook-nightly-2026-12-25-run-report.json']);
  const report = JSON.parse(
    await readFile(path.join(outDir, 'facebook-nightly-2026-12-25-run-report.json'), 'utf8'),
  );
  assert.equal(report.ok, false);
  assert.equal(report.loginProblem.kind, 'login');
  assert.equal(report.partialPostsRead, 0);
  assert.equal(report.dailyCsv, null);
  assert.equal(report.expectedPosts, 300);
});

test('manifests require exact counts, unique lots, valid URLs, and a busy thread for the test', async () => {
  const filePath = path.join(rootDir, 'imports', 'bad-manifest.jsonl');
  await writeJsonLines(filePath, [
    { post_url: `${server.baseUrl}/fb/post/1`, lot_number: '1' },
    { post_url: `${server.baseUrl}/fb/post/2`, lot_number: '1' },
  ]);

  await assert.rejects(
    readPostManifest(filePath, { expectedCount: 2, label: 'Bad manifest' }),
    /duplicate lot_number 1/,
  );
  await assert.rejects(
    readPostManifest(filePath, { expectedCount: 10, label: 'Bad manifest' }),
    /expected exactly 10 posts, found 2/,
  );
});
