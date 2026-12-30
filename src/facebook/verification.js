import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
  normalizeLotKey,
  toCsv,
} from '../auction.js';

export const TEST_REPORT_COLUMNS = [
  'post_url',
  'test_role',
  'title',
  'lot_number',
  'latest_commenter',
  'comment_time',
  'status',
  'comments_before_cutoff',
  'comments_after_cutoff',
  'thread_complete',
  'observed_comment_count',
  'declared_comment_count',
  'review_reason',
  'closing_time',
  'item_description',
  'bid',
  'description',
];

export const COMPARISON_COLUMNS = [
  'post_url',
  'extracted_title',
  'extracted_lot_number',
  'extracted_last_commenter',
  'extracted_status',
  'comments_before_cutoff',
  'comments_after_cutoff',
  'facebook_title',
  'facebook_lot_number',
  'facebook_last_commenter',
  'facebook_no_comments',
  'title_match',
  'lot_match',
  'last_commenter_match',
  'row_match',
  'notes',
];

export function normalizeCompareText(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toTestReportCsv(rows) {
  return toCsv(
    rows.map((row) => ({
      ...row,
      thread_complete: row.thread_complete ? 'yes' : 'no',
      description: row.short_description || '',
    })),
    TEST_REPORT_COLUMNS,
  );
}

export function toComparisonCsv(rows) {
  return toCsv(
    rows.map((row) => ({
      post_url: row.post_url,
      extracted_title: row.extracted_title,
      extracted_lot_number: row.extracted_lot_number,
      extracted_last_commenter: row.extracted_last_commenter,
      extracted_status: row.extracted_status,
      comments_before_cutoff: row.comments_before_cutoff,
      comments_after_cutoff: row.comments_after_cutoff,
      facebook_title: row.facebook_title,
      facebook_lot_number: row.facebook_lot_number,
      facebook_last_commenter: row.facebook_last_commenter,
      facebook_no_comments:
        row.facebook_no_comments === null ? '' : row.facebook_no_comments ? 'yes' : 'no',
      title_match: row.title_match ? 'yes' : 'no',
      lot_match: row.lot_match ? 'yes' : 'no',
      last_commenter_match: row.last_commenter_match ? 'yes' : 'no',
      row_match: row.row_match ? 'yes' : 'no',
      notes: row.notes,
    })),
    COMPARISON_COLUMNS,
  );
}

export function compareTestResults({ testResult, observedEntries, manifestPosts }) {
  const failures = [];
  const rowsByUrl = new Map((testResult.rows ?? []).map((row) => [row.post_url, row]));
  const observedByUrl = new Map();
  const manifestUrls = new Set(manifestPosts.map((post) => post.post_url));

  for (const entry of observedEntries) {
    if (observedByUrl.has(entry.post_url)) {
      failures.push(`Observed file has duplicate entry for ${entry.post_url}.`);
      continue;
    }
    observedByUrl.set(entry.post_url, entry);
    if (!manifestUrls.has(entry.post_url)) {
      failures.push(`Observed file contains an unknown post_url: ${entry.post_url}.`);
    }
  }

  for (const post of manifestPosts) {
    if (!observedByUrl.has(post.post_url)) {
      failures.push(`Observed file is missing post_url: ${post.post_url}.`);
    }
  }

  const comparisonRows = [];

  for (const post of manifestPosts) {
    const row = rowsByUrl.get(post.post_url) ?? null;
    const observed = observedByUrl.get(post.post_url) ?? null;
    const extractedTitle = row ? normalizeCompareText(row.observed_title || '') : '';
    const extractedLot = row ? normalizeCompareText(row.observed_lot_number || '') : '';
    const extractedLast = row ? normalizeCompareText(row.latest_commenter || '') : '';
    const extractedStatus = row ? row.status : 'Missing from test result';
    const resolved = Boolean(
      row &&
        (row.status === STATUS_OK || row.status === STATUS_NO_COMMENTS) &&
        extractedTitle &&
        extractedLot,
    );

    let titleMatch = false;
    let lotMatch = false;
    let lastCommenterMatch = false;
    const notes = [];

    if (!row) {
      notes.push('No reader row exists for this post URL.');
    } else if (!resolved) {
      notes.push(
        `Reader status is ${row.status}${row.reviewReason ? `: ${row.reviewReason}` : '.'}`,
      );
    }

    if (!observed) {
      notes.push('No Facebook observation was provided.');
    } else if (row) {
      titleMatch =
        extractedTitle.length > 0 &&
        extractedTitle === normalizeCompareText(observed.observed_title);
      lotMatch =
        normalizeLotKey(extractedLot).length > 0 &&
        normalizeLotKey(extractedLot) === normalizeLotKey(observed.observed_lot_number);

      if (!titleMatch) {
        notes.push(
          `Title mismatch: reader "${extractedTitle}" vs Facebook "${observed.observed_title}".`,
        );
      }
      if (!lotMatch) {
        notes.push(
          `Lot mismatch: reader "${extractedLot}" vs Facebook "${observed.observed_lot_number}".`,
        );
      }

      if (resolved) {
        if (row.status === STATUS_OK) {
          lastCommenterMatch =
            observed.observed_no_comments === false &&
            extractedLast.length > 0 &&
            extractedLast === normalizeCompareText(observed.observed_last_commenter);
          if (!lastCommenterMatch) {
            notes.push(
              `Last commenter mismatch: reader "${extractedLast}" vs Facebook "${observed.observed_last_commenter}"${observed.observed_no_comments ? ' (Facebook marked no comments)' : ''}.`,
            );
          }
        } else if (row.status === STATUS_NO_COMMENTS) {
          lastCommenterMatch =
            observed.observed_no_comments === true &&
            normalizeCompareText(observed.observed_last_commenter) === '';
          if (!lastCommenterMatch) {
            notes.push(
              `Reader found no pre-cutoff comments, but Facebook observation was no_comments=${observed.observed_no_comments} with last commenter "${observed.observed_last_commenter}".`,
            );
          }
        }
      }
    }

    const rowMatch = Boolean(observed && resolved && titleMatch && lotMatch && lastCommenterMatch);

    comparisonRows.push({
      post_url: post.post_url,
      test_role: post.test_role,
      extracted_title: extractedTitle,
      extracted_lot_number: extractedLot,
      extracted_last_commenter: extractedLast,
      extracted_status: extractedStatus,
      comments_before_cutoff: row?.comments_before_cutoff ?? 0,
      comments_after_cutoff: row?.comments_after_cutoff ?? 0,
      facebook_title: observed?.observed_title ?? '',
      facebook_lot_number: observed?.observed_lot_number ?? '',
      facebook_last_commenter: observed?.observed_last_commenter ?? '',
      facebook_no_comments: observed ? observed.observed_no_comments : null,
      title_match: titleMatch,
      lot_match: lotMatch,
      last_commenter_match: lastCommenterMatch,
      row_match: rowMatch,
      notes: notes.join(' '),
    });
  }

  const flaggedBusyPosts = manifestPosts.filter((post) => post.test_role === 'busy_both_sides');
  const busyPosts = flaggedBusyPosts.length > 0 ? flaggedBusyPosts : manifestPosts;
  const busyChecks = busyPosts.map((post) => {
    const row = rowsByUrl.get(post.post_url) ?? null;
    const comparison = comparisonRows.find((candidate) => candidate.post_url === post.post_url);
    const verified = Boolean(
      comparison &&
        comparison.row_match &&
        row &&
        row.status === STATUS_OK &&
        row.comments_before_cutoff > 0 &&
        row.comments_after_cutoff > 0,
    );
    return {
      lot_number: post.lot_number,
      post_url: post.post_url,
      verified,
      status: row?.status ?? 'missing',
      comments_before_cutoff: row?.comments_before_cutoff ?? 0,
      comments_after_cutoff: row?.comments_after_cutoff ?? 0,
    };
  });

  const busyThreadVerified = busyChecks.some((check) => check.verified);
  if (!busyThreadVerified) {
    failures.push(
      busyChecks.length === 0
        ? 'No post was available to verify as a busy thread.'
        : `Busy thread with comments on both sides of the cutoff was not verified: ${busyChecks
            .map(
              (check) =>
                `lot ${check.lot_number} status=${check.status} before=${check.comments_before_cutoff} after=${check.comments_after_cutoff}`,
            )
            .join('; ')}.`,
    );
  }

  for (const comparison of comparisonRows) {
    if (!comparison.row_match) {
      const brief = comparison.notes || 'Row did not match.';
      failures.push(`Lot ${comparison.extracted_lot_number || 'unknown'}: ${brief}`);
    }
  }

  const matchedRows = comparisonRows.filter((row) => row.row_match).length;
  const passed =
    failures.length === 0 &&
    comparisonRows.length === manifestPosts.length &&
    matchedRows === manifestPosts.length &&
    busyThreadVerified;

  return {
    passed,
    matchedRows,
    totalRows: manifestPosts.length,
    failures,
    rows: comparisonRows,
    busyThread: {
      verified: busyThreadVerified,
      checks: busyChecks,
    },
  };
}

export async function writePassMarker(markerPath, marker) {
  await mkdir(path.dirname(markerPath), { recursive: true, mode: 0o700 });
  await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await chmod(markerPath, 0o600).catch(() => {});
}

export async function readPassMarker(markerPath) {
  try {
    const text = await readFile(markerPath, 'utf8');
    return JSON.parse(text);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null;
    }
    return { invalid: true, error: error.message };
  }
}

export async function clearPassMarker(markerPath) {
  await rm(markerPath, { force: true });
}

export function isPassMarkerValid(marker) {
  return Boolean(
    marker &&
      marker.invalid !== true &&
      marker.passed === true &&
      Number.isInteger(marker.postCount) &&
      marker.postCount >= 10 &&
      marker.busyThreadVerified === true,
  );
}

export function summarizeFacebookRows(rows) {
  const counts = {
    [STATUS_OK]: 0,
    [STATUS_NO_COMMENTS]: 0,
    [STATUS_COULD_NOT_READ]: 0,
    [STATUS_NEEDS_REVIEW]: 0,
  };
  const unreadable = [];
  const needsReview = [];
  let okWithBothSides = 0;

  for (const row of rows) {
    if (Object.hasOwn(counts, row.status)) {
      counts[row.status] += 1;
    }
    if (row.status === STATUS_COULD_NOT_READ) {
      unreadable.push({ lot_number: row.lot_number, post_url: row.post_url, reason: row.reviewReason });
    }
    if (row.status === STATUS_NEEDS_REVIEW) {
      needsReview.push({ lot_number: row.lot_number, post_url: row.post_url, reason: row.reviewReason });
    }
    if (
      row.status === STATUS_OK &&
      row.comments_before_cutoff > 0 &&
      row.comments_after_cutoff > 0
    ) {
      okWithBothSides += 1;
    }
  }

  return { counts, unreadable, needsReview, okWithBothSides };
}
