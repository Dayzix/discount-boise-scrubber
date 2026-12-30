import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
} from '../src/auction.js';
import {
  compareTestResults,
  isPassMarkerValid,
  toComparisonCsv,
} from '../src/facebook/verification.js';

function baseRow(overrides = {}) {
  return {
    post_url: 'https://example.invalid/posts/1',
    title: 'Lot 1 — Quilt',
    lot_number: '1',
    latest_commenter: 'Sam R.',
    comment_time: '2026-12-26 22:00:00 MST',
    status: STATUS_OK,
    observed_title: 'Lot 1 — Quilt',
    observed_lot_number: '1',
    comments_before_cutoff: 2,
    comments_after_cutoff: 1,
    thread_complete: true,
    ...overrides,
  };
}

function manifest(overrides = {}) {
  return [
    {
      post_url: 'https://example.invalid/posts/1',
      lot_number: '1',
      test_role: 'busy_both_sides',
      ...overrides,
    },
  ];
}

function observation(overrides = {}) {
  return {
    post_url: 'https://example.invalid/posts/1',
    observed_title: 'Lot 1 — Quilt',
    observed_lot_number: '1',
    observed_last_commenter: 'Sam R.',
    observed_no_comments: false,
    ...overrides,
  };
}

test('a matching busy thread with comments on both sides passes comparison', () => {
  const comparison = compareTestResults({
    testResult: { rows: [baseRow()] },
    observedEntries: [observation()],
    manifestPosts: manifest(),
  });

  assert.equal(comparison.passed, true);
  assert.equal(comparison.matchedRows, 1);
  assert.equal(comparison.busyThread.verified, true);
  assert.match(toComparisonCsv(comparison.rows), /,yes,yes,yes,yes,/);
});

test('a busy thread without comments on both sides of the cutoff fails comparison', () => {
  const comparison = compareTestResults({
    testResult: { rows: [baseRow({ comments_after_cutoff: 0 })] },
    observedEntries: [observation()],
    manifestPosts: manifest(),
  });

  assert.equal(comparison.passed, false);
  assert.equal(comparison.matchedRows, 1);
  assert.equal(comparison.busyThread.verified, false);
  assert.ok(comparison.failures.some((failure) => /Busy thread/.test(failure)));
});

test('a Needs review row cannot pass even when observations are filled in', () => {
  const comparison = compareTestResults({
    testResult: {
      rows: [
        baseRow({
          status: STATUS_NEEDS_REVIEW,
          latest_commenter: '',
          comment_time: '',
          reviewReason: 'Thread could not be read completely: comment count mismatch.',
          comments_after_cutoff: 0,
        }),
      ],
    },
    observedEntries: [observation()],
    manifestPosts: manifest(),
  });

  assert.equal(comparison.passed, false);
  assert.equal(comparison.rows[0].row_match, false);
  assert.match(comparison.rows[0].notes, /Reader status is Needs review/);
});

test('a no-comments row requires observed_no_comments true and a blank last commenter', () => {
  const noCommentsRow = baseRow({
    latest_commenter: '',
    comment_time: '',
    status: STATUS_NO_COMMENTS,
    comments_before_cutoff: 0,
    comments_after_cutoff: 0,
  });

  const pass = compareTestResults({
    testResult: { rows: [noCommentsRow] },
    observedEntries: [
      observation({
        observed_last_commenter: '',
        observed_no_comments: true,
      }),
    ],
    manifestPosts: manifest({ test_role: '' }),
  });
  assert.equal(pass.rows[0].last_commenter_match, true);
  assert.equal(pass.rows[0].row_match, true);

  const fail = compareTestResults({
    testResult: { rows: [noCommentsRow] },
    observedEntries: [observation({ observed_last_commenter: 'Maya C.', observed_no_comments: false })],
    manifestPosts: manifest({ test_role: '' }),
  });
  assert.equal(fail.rows[0].last_commenter_match, false);
  assert.equal(fail.rows[0].row_match, false);
});

test('missing or unknown observations fail coverage checks', () => {
  const comparison = compareTestResults({
    testResult: { rows: [baseRow()] },
    observedEntries: [
      observation({ post_url: 'https://example.invalid/posts/unknown' }),
    ],
    manifestPosts: manifest(),
  });

  assert.equal(comparison.passed, false);
  assert.ok(comparison.failures.some((failure) => /missing post_url/.test(failure)));
  assert.ok(comparison.failures.some((failure) => /unknown post_url/.test(failure)));
});

test('the nightly gate only accepts a complete 10-post busy-thread pass marker', () => {
  assert.equal(
    isPassMarkerValid({
      passed: true,
      postCount: 10,
      busyThreadVerified: true,
    }),
    true,
  );
  assert.equal(
    isPassMarkerValid({
      passed: true,
      postCount: 20,
      busyThreadVerified: true,
    }),
    true,
  );
  assert.equal(isPassMarkerValid(null), false);
  assert.equal(isPassMarkerValid({ passed: true, postCount: 9, busyThreadVerified: true }), false);
  assert.equal(isPassMarkerValid({ passed: true, postCount: 10, busyThreadVerified: false }), false);
  assert.equal(isPassMarkerValid({ passed: false, postCount: 10, busyThreadVerified: true }), false);
  assert.equal(isPassMarkerValid({ invalid: true, passed: true, postCount: 10, busyThreadVerified: true }), false);
});
