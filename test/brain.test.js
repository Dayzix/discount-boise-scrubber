import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  answerQuestion,
  buildLocalBriefing,
  defaultAuctionDateKey,
  generateBriefing,
  loadBrainContext,
  parseAuctionSheetCsv,
  summarizeSheetRows,
} from '../src/facebook/brain.js';

const DATE = '2026-12-27';

const SHEET_CSV = `SUNDAY,12/27,,
Auction #,Bid,Winner,Description
Sun1,$40.00,Tee Marie,Area Rugs 6x9 for Living Room
Sun2,$10.00,Regina Nordgreen,Gold Metal Cake Stand
Sun3,,,SCITOO 11464 Alternator 12V 180A
Sun4,,Needs review.,Thick Red Carpet Runner for Party
Sun5,,Couldn’t read.,Broken Post Item

3 sold,,,
`;

function reportPayload() {
  return {
    ok: false,
    mode: 'auto-discover',
    validationGate: 'overridden',
    expectedPosts: 5,
    requestedPosts: 5,
    discoveryShortfall: 0,
    missingLots: ['Sun6'],
    unexpectedLots: [],
    loginProblem: null,
    runTimeSeconds: 123.4,
    generatedAt: '2026-12-28T05:00:00.000Z',
    needsReviewPosts: [
      {
        lot_number: 'Sun4',
        post_url: 'https://example.invalid/sun4',
        reason: 'Winning comment did not contain a readable bid amount.',
      },
    ],
    unreadablePosts: [
      { lot_number: 'Sun5', post_url: 'https://example.invalid/sun5', reason: 'HTTP 500' },
    ],
  };
}

async function makeFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'brain-test-'));
  const reportsDir = path.join(root, 'reports', DATE);
  const stateDir = path.join(root, 'state');
  await mkdir(reportsDir, { recursive: true });
  await mkdir(stateDir, { recursive: true });
  await writeFile(path.join(reportsDir, `facebook-nightly-${DATE}-run-report.json`), JSON.stringify(reportPayload()));
  await writeFile(path.join(reportsDir, `facebook-auction-sheet-${DATE}.csv`), SHEET_CSV);
  await writeFile(path.join(stateDir, 'facebook-test-latest.json'), JSON.stringify({ post_count: 20 }));
  return { root, reportsDir, stateDir };
}

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

test('defaultAuctionDateKey uses today in Boise, or yesterday before 5am', () => {
  assert.equal(defaultAuctionDateKey(new Date('2026-12-28T20:00:00Z')), '2026-12-28');
  assert.equal(defaultAuctionDateKey(new Date('2026-12-28T09:00:00Z')), '2026-12-27');
});

test('parseAuctionSheetCsv and summarizeSheetRows read stats and stop at summary lines', () => {
  const rows = parseAuctionSheetCsv(SHEET_CSV);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0], {
    lot: 'Sun1',
    bid: '$40.00',
    winner: 'Tee Marie',
    description: 'Area Rugs 6x9 for Living Room',
  });

  const stats = summarizeSheetRows(rows);
  assert.equal(stats.totalLots, 5);
  assert.equal(stats.sold, 2);
  assert.equal(stats.noBids, 1);
  assert.equal(stats.needsReview, 1);
  assert.equal(stats.couldntRead, 1);
  assert.equal(stats.totalBids, 50);
  assert.equal(stats.averageBid, 25);
  assert.deepEqual(stats.topSales.map((sale) => sale.lot), ['Sun1', 'Sun2']);
});

test('loadBrainContext merges the daily report, sheet stats, and review reasons', async () => {
  const fixture = await makeFixture();
  try {
    const context = await loadBrainContext({
      date: DATE,
      reportsDir: fixture.reportsDir,
      stateDir: fixture.stateDir,
    });
    assert.equal(context.hasData, true);
    assert.equal(context.stats.sold, 2);
    assert.equal(context.stats.noBids, 1);
    assert.equal(context.stats.totalBids, 50);
    assert.deepEqual(context.report.missingLots, ['Sun6']);
    assert.equal(context.stats.reviewItems[0].reason, 'Winning comment did not contain a readable bid amount.');
    assert.equal(context.stats.reviewItems[1].reason, 'HTTP 500');
    assert.equal(context.verification.testPostCount, 20);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test('buildLocalBriefing gives a useful fallback when no report exists yet', () => {
  const briefing = buildLocalBriefing({
    date: DATE,
    hasData: false,
    hasReport: false,
    reportsFolder: '/tmp/none',
    stats: { totalLots: 0, sold: 0, noBids: 0, needsReview: 0, couldntRead: 0, totalBids: 0, averageBid: 0, topSales: [], reviewItems: [], noBidLots: [] },
  });
  assert.equal(briefing.source, 'local-fallback');
  assert.match(briefing.headline, /No full report yet/);
  assert.ok(briefing.nextSteps.length > 0);
});

test('generateBriefing uses DeepSeek, caches by signature, and falls back cleanly on API errors', async () => {
  const fixture = await makeFixture();
  try {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                headline: 'Two sold, one lot needs eyes',
                mood: 'warning',
                summary: 'Two lots sold for $50 total, with one review row and one missing lot.',
                insights: ['Sun1 and Sun2 sold.', 'Sun4 needs manual review.'],
                reviewActions: [{ lot: 'Sun4', action: 'Check the bid text.', why: 'No readable bid.' }],
                nextSteps: ['Review Sun4.', 'Locate Sun6.'],
              }),
            },
          },
        ],
      });
    };

    const first = await generateBriefing({
      date: DATE,
      apiKey: 'test-key',
      reportsDir: fixture.reportsDir,
      stateDir: fixture.stateDir,
      fetchImpl,
    });
    assert.equal(calls, 1);
    assert.equal(first.source, 'deepseek');
    assert.equal(first.cached, false);
    assert.equal(first.headline, 'Two sold, one lot needs eyes');
    assert.equal(first.stats.sold, 2);
    assert.equal(first.stats.totalBids, 50);
    assert.equal(first.reviewActions[0].lot, 'Sun4');
    assert.equal(first.error, null);

    const cacheText = await readFile(path.join(fixture.stateDir, `deepseek-brain-${DATE}.json`), 'utf8');
    assert.equal(cacheText.includes('test-key'), false);

    const second = await generateBriefing({
      date: DATE,
      apiKey: 'test-key',
      reportsDir: fixture.reportsDir,
      stateDir: fixture.stateDir,
      fetchImpl: async () => {
        throw new Error('should use cached briefing');
      },
    });
    assert.equal(second.cached, true);
    assert.equal(second.source, 'deepseek');

    const fallback = await generateBriefing({
      date: DATE,
      apiKey: 'test-key',
      refresh: true,
      reportsDir: fixture.reportsDir,
      stateDir: fixture.stateDir,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'Insufficient Balance' } }), {
          status: 402,
          headers: { 'content-type': 'application/json' },
        }),
    });
    assert.equal(fallback.source, 'local-fallback');
    assert.match(fallback.error, /Insufficient Balance/);
    assert.equal(fallback.stats.sold, 2);
    assert.match(fallback.headline, /2 sold/);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test('answerQuestion answers from DeepSeek or falls back to local facts', async () => {
  const fixture = await makeFixture();
  try {
    const answer = await answerQuestion({
      date: DATE,
      question: 'What was the top sale?',
      apiKey: 'test-key',
      reportsDir: fixture.reportsDir,
      stateDir: fixture.stateDir,
      fetchImpl: async () =>
        jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: 'Sun1 was the top sale at $40.00 to Tee Marie.',
                  keyPoints: ['Sun1: $40.00, Tee Marie.'],
                  suggestedActions: [],
                }),
              },
            },
          ],
        }),
    });
    assert.equal(answer.source, 'deepseek');
    assert.match(answer.answer, /Sun1/);
    assert.equal(answer.keyPoints[0], 'Sun1: $40.00, Tee Marie.');

    const local = await answerQuestion({
      date: DATE,
      question: 'How many lots sold?',
      apiKey: '',
      reportsDir: fixture.reportsDir,
      stateDir: fixture.stateDir,
    });
    assert.equal(local.source, 'local-fallback');
    assert.match(local.answer, /2 sold/);
    assert.ok(local.keyPoints.some((point) => /Sun1/.test(point)));
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});
