import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseClosingTime } from '../src/time.js';
import { runFacebookBatch } from '../src/facebook/reader.js';
import { absoluteComment, postPage, startMockServer } from '../test-support/facebook-mock.mjs';

const RELATIVE_ONLY_COMMENT = `
  <div role="article" aria-label="Comment by Tester 3 hours ago">
    <span>Tester</span>
    <div dir="auto">$20</div>
    <a role="link" aria-label="3h, 3 hours ago, view comment" href="?comment_id=flaky">3h</a>
    <a role="link" href="?like=flaky">Like</a>
  </div>
`;

test('runFacebookBatch automatically rechecks Needs review rows and keeps the resolved row', async () => {
  let reads = 0;
  const server = await startMockServer((request, url) => {
    if (url.pathname !== '/flaky-lot') {
      return null;
    }
    reads += 1;
    return postPage({
      title: 'Lot 30 — Flaky Comment Time',
      body: 'Auction Ends 12/26 at 10:00pm (MST)',
      commentsHtml:
        reads === 1
          ? RELATIVE_ONLY_COMMENT
          : absoluteComment({
              author: 'Tester',
              iso: '2026-12-26T21:50:00-07:00',
              text: '$20',
              id: 'flaky',
            }),
      extraHtml: '<span>1 comment</span>',
    });
  });
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'fb-recheck-'));
  const events = [];
  try {
    const result = await runFacebookBatch({
      targets: [{ post_url: `${server.baseUrl}/flaky-lot`, lot_number: '30' }],
      closingAt: parseClosingTime('2026-12-26 22:00'),
      profileDir,
      headless: true,
      delayMs: 0,
      recheckReviewPasses: 2,
      recheckDelayMs: 0,
      recheckOptions: {
        contentWaitMs: 150,
        settleMs: 20,
        tooltipTimeoutMs: 30,
        maxExpansions: 5,
        postTimeoutMs: 5_000,
        navigationTimeoutMs: 5_000,
      },
      onRecheck: (event) => events.push(event),
    });

    assert.equal(reads, 2);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].status, 'OK');
    assert.equal(result.rows[0].latest_commenter, 'Tester');
    assert.equal(result.rows[0].comment_time, '2026-12-26 21:50:00 MST');
    assert.equal(result.recheck.attempted, 1);
    assert.equal(result.recheck.resolved, 1);
    assert.equal(result.recheck.unresolved, 0);
    assert.deepEqual(
      events.map((event) => event.type),
      ['pass-start', 'row', 'pass-end'],
    );
  } finally {
    await server.close();
    await rm(profileDir, { recursive: true, force: true });
  }
});

test('runFacebookBatch leaves review rows alone when recheck passes are disabled', async () => {
  const server = await startMockServer(() =>
    postPage({
      title: 'Lot 31 — Still Unclear',
      body: 'Auction Ends 12/26 at 10:00pm (MST)',
      commentsHtml: RELATIVE_ONLY_COMMENT,
      extraHtml: '<span>1 comment</span>',
    }),
  );
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'fb-recheck-off-'));
  try {
    const result = await runFacebookBatch({
      targets: [{ post_url: `${server.baseUrl}/unclear`, lot_number: '31' }],
      closingAt: parseClosingTime('2026-12-26 22:00'),
      profileDir,
      headless: true,
      delayMs: 0,
      recheckReviewPasses: 0,
      recheckDelayMs: 0,
      tooltipTimeoutMs: 30,
    });
    assert.equal(result.rows[0].status, 'Needs review.');
    assert.equal(result.recheck.attempted, 0);
    assert.equal(result.recheck.resolved, 0);
    assert.equal(result.recheck.unresolved, 1);
  } finally {
    await server.close();
    await rm(profileDir, { recursive: true, force: true });
  }
});
