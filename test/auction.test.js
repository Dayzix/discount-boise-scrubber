import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_STATUSES,
  CSV_COLUMNS,
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
  createCouldNotReadRow,
  csvCell,
  dedupeRowsByLot,
  extractLotNumber,
  getTitleFromPostText,
  resolveAuctionPost,
  toCsv,
  verifyDailyRows,
} from '../src/auction.js';
import { parseClosingTime } from '../src/time.js';

const closingAt = parseClosingTime('2026-12-26 18:00');
const basePost = {
  postUrl: 'https://example.test/posts/lot-14',
  title: 'Lot 14 — Vintage Schwinn Bicycle',
  lotNumber: '14',
  closingAt,
};

function comment(author, iso, rawTime = '') {
  return { author, timestamp: iso === null ? null : new Date(iso), rawTime };
}

test('title is the first non-empty line of the post', () => {
  assert.equal(
    getTitleFromPostText('\n  Lot 14 — Vintage Schwinn Bicycle  \n1987 Schwinn Sierra.'),
    'Lot 14 — Vintage Schwinn Bicycle',
  );
  assert.equal(getTitleFromPostText('Single line only'), 'Single line only');
  assert.equal(getTitleFromPostText('   \n\n'), '');
  assert.equal(getTitleFromPostText(undefined), '');
});

test('lot number is extracted from common formats, preferring the title line', () => {
  assert.equal(extractLotNumber('Lot 14 — Vintage Schwinn Bicycle'), '14');
  assert.equal(extractLotNumber('Lot #27: Cutting Board'), '27');
  assert.equal(extractLotNumber('Lot No. 33 — Brass Lantern'), '33');
  assert.equal(extractLotNumber('Lot Number 8'), '8');
  assert.equal(extractLotNumber('Lot 14A — Chair Pair'), '14A');
  assert.equal(extractLotNumber('Lot #14-15 — Chair Pair'), '14-15');
  assert.equal(extractLotNumber('Lot 14 — Title\nSee lot 5 for pickup details.'), '14');
  assert.equal(extractLotNumber('Vintage Chair\nSee lot 5 for pickup details.'), '5');
  assert.equal(extractLotNumber('A lot of 5 items'), '');
  assert.equal(extractLotNumber('No number here'), '');
});

test('case 1: two people comment before closing, pick the later commenter', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('Maya Chen', '2026-12-27T00:48:00Z'),
      comment('Jordan Lee', '2026-12-27T00:57:00Z'),
    ],
  });

  assert.equal(row.latest_commenter, 'Jordan Lee');
  assert.equal(row.comment_time, '2026-12-26 17:57:00 MST');
  assert.equal(row.status, STATUS_OK);
  assert.equal(row.title, basePost.title);
  assert.equal(row.lot_number, '14');
  assert.equal(row.reviewReason, undefined);
});

test('latest commenter is chosen by timestamp even when comments are out of order', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('Latest First In DOM', '2026-12-27T00:57:00Z'),
      comment('Earliest', '2026-12-27T00:40:00Z'),
      comment('Middle', '2026-12-27T00:50:00Z'),
    ],
  });

  assert.equal(row.latest_commenter, 'Latest First In DOM');
});

test('tied timestamps keep the later comment in page order', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('First Tie', '2026-12-27T00:57:00Z'),
      comment('Second Tie', '2026-12-27T00:57:00Z'),
    ],
  });

  assert.equal(row.latest_commenter, 'Second Tie');
});

test('case 2: a comment after closing is ignored in favor of the last comment before closing', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('Before One', '2026-12-27T00:45:00Z'),
      comment('Before Two', '2026-12-27T00:58:00Z'),
      comment('After Close', '2026-12-27T01:04:00Z'),
    ],
  });

  assert.equal(row.latest_commenter, 'Before Two');
  assert.equal(row.comment_time, '2026-12-26 17:58:00 MST');
  assert.equal(row.status, STATUS_OK);
});

test('a comment exactly at closing time is eligible', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('Just Before', '2026-12-27T00:59:59Z'),
      comment('At Closing', '2026-12-27T01:00:00Z'),
      comment('Just After', '2026-12-27T01:00:01Z'),
    ],
  });

  assert.equal(row.latest_commenter, 'At Closing');
  assert.equal(row.comment_time, '2026-12-26 18:00:00 MST');
});

test('case 3: no comments writes "No comments." and leaves commenter and time blank', () => {
  const row = resolveAuctionPost({ ...basePost, comments: [] });

  assert.equal(row.status, STATUS_NO_COMMENTS);
  assert.equal(row.latest_commenter, '');
  assert.equal(row.comment_time, '');
  assert.equal(row.title, basePost.title);
  assert.equal(row.lot_number, '14');
});

test('comments that all arrive after closing also produce "No comments."', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [comment('Too Late', '2026-12-27T01:04:00Z')],
  });

  assert.equal(row.status, STATUS_NO_COMMENTS);
  assert.equal(row.latest_commenter, '');
  assert.equal(row.comment_time, '');
});

test('case 4: an unclear comment time writes "Needs review."', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('Maya Chen', '2026-12-27T00:48:00Z'),
      comment('Priya Shah', null, 'a little while ago'),
    ],
  });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.latest_commenter, '');
  assert.equal(row.comment_time, '');
  assert.equal(row.title, basePost.title);
  assert.equal(row.lot_number, '14');
  assert.match(row.reviewReason, /Priya Shah/);
  assert.match(row.reviewReason, /unclear time/);
  assert.match(row.reviewReason, /a little while ago/);
});

test('a comment before closing with no readable author writes "Needs review."', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [comment('   ', '2026-12-27T00:57:00Z')],
  });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.match(row.reviewReason, /before closing/);
  assert.match(row.reviewReason, /no readable author/);
});

test('a missing author on an after-close comment is ignored', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('Maya Chen', '2026-12-27T00:48:00Z'),
      comment('Jordan Lee', '2026-12-27T00:57:00Z'),
      comment('   ', '2026-12-27T01:04:00Z'),
    ],
  });

  assert.equal(row.latest_commenter, 'Jordan Lee');
  assert.equal(row.comment_time, '2026-12-26 17:57:00 MST');
  assert.equal(row.status, STATUS_OK);
});

test('an unclear time on any comment, even a late one, still writes "Needs review."', () => {
  const row = resolveAuctionPost({
    ...basePost,
    comments: [
      comment('Jordan Lee', '2026-12-27T00:57:00Z'),
      comment('Late Commenter', null, 'just now'),
    ],
  });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.match(row.reviewReason, /Late Commenter/);
});

test('an unreadable post writes "Couldn’t read.", separate from Needs review.', () => {
  const missingTitle = resolveAuctionPost({ ...basePost, title: '', comments: [] });
  const unreadable = createCouldNotReadRow(basePost.postUrl, 'The post returned HTTP 404.');

  assert.equal(missingTitle.status, STATUS_COULD_NOT_READ);
  assert.match(missingTitle.reviewReason, /title could not be read/);
  assert.equal(unreadable.status, STATUS_COULD_NOT_READ);
  assert.equal(unreadable.status === STATUS_NEEDS_REVIEW, false);
  assert.equal(unreadable.post_url, basePost.postUrl);
  assert.equal(unreadable.title, '');
  assert.equal(unreadable.lot_number, '');
  assert.equal(unreadable.latest_commenter, '');
  assert.equal(unreadable.comment_time, '');
  assert.equal(unreadable.reviewReason, 'The post returned HTTP 404.');

  const partial = createCouldNotReadRow(
    basePost.postUrl,
    'The comments section was not found.',
    { title: 'Lot 5 — Missing Comments', lotNumber: '5' },
  );
  assert.equal(partial.title, 'Lot 5 — Missing Comments');
  assert.equal(partial.lot_number, '5');
  assert.equal(partial.status, STATUS_COULD_NOT_READ);
  assert.equal(partial.latest_commenter, '');
  assert.equal(partial.comment_time, '');
});

test('a readable post with no lot number writes "Needs review."', () => {
  const row = resolveAuctionPost({
    ...basePost,
    lotNumber: '',
    comments: [comment('Jordan Lee', '2026-12-27T00:57:00Z')],
  });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.lot_number, '');
  assert.match(row.reviewReason, /lot number could not be read/);
});

test('CSV uses the required columns, escaping, and leaves review reasons out', () => {
  const okRow = resolveAuctionPost({
    ...basePost,
    title: 'Lot 14 — Chair, "Rare" Edition',
    comments: [comment('Jordan Lee', '2026-12-27T00:57:00Z')],
  });
  const noCommentsRow = resolveAuctionPost({
    ...basePost,
    postUrl: 'https://example.test/posts/lot-27',
    title: 'Lot 27 — Board',
    lotNumber: '27',
    comments: [],
  });
  const reviewRow = resolveAuctionPost({
    ...basePost,
    postUrl: 'https://example.test/posts/lot-33',
    title: 'Lot 33 — Lantern',
    lotNumber: '33',
    comments: [comment('Priya Shah', null, 'a little while ago')],
  });
  const couldNotReadRow = createCouldNotReadRow(
    'https://example.test/posts/lot-40',
    'The post returned HTTP 500.',
    { title: 'Lot 40 — Broken Post', lotNumber: '40' },
  );

  const csv = toCsv([okRow, noCommentsRow, reviewRow, couldNotReadRow]);
  const lines = csv.trimEnd().split('\n');

  assert.deepEqual(CSV_COLUMNS, [
    'post_url',
    'title',
    'lot_number',
    'latest_commenter',
    'comment_time',
    'status',
  ]);
  assert.equal(lines[0], 'post_url,title,lot_number,latest_commenter,comment_time,status');
  assert.equal(
    lines[1],
    'https://example.test/posts/lot-14,"Lot 14 — Chair, ""Rare"" Edition",14,Jordan Lee,2026-12-26 17:57:00 MST,OK',
  );
  assert.equal(lines[2], 'https://example.test/posts/lot-27,Lot 27 — Board,27,,,No comments.');
  assert.equal(lines[3], 'https://example.test/posts/lot-33,Lot 33 — Lantern,33,,,Needs review.');
  assert.equal(
    lines[4],
    'https://example.test/posts/lot-40,Lot 40 — Broken Post,40,,,Couldn’t read.',
  );
  assert.equal(new Set(ALL_STATUSES).size, 4);
  assert.equal(csv.includes('reviewReason'), false);
  assert.equal(csv.endsWith('\n'), true);
});

test('dedupeRowsByLot keeps the first post per normalized lot and reports later duplicates', () => {
  const rows = [
    {
      post_url: 'https://example.test/posts/1',
      lot_number: '14',
      status: STATUS_OK,
      latest_commenter: 'First Winner',
      comment_time: '2026-12-26 21:57:00 MST',
    },
    {
      post_url: 'https://example.test/posts/2',
      lot_number: '27',
      status: STATUS_NO_COMMENTS,
      latest_commenter: '',
      comment_time: '',
    },
    {
      post_url: 'https://example.test/posts/3',
      lot_number: ' 14 ',
      status: STATUS_NO_COMMENTS,
      latest_commenter: '',
      comment_time: '',
    },
    {
      post_url: 'https://example.test/posts/4',
      lot_number: '14a',
      status: STATUS_NEEDS_REVIEW,
      latest_commenter: '',
      comment_time: '',
    },
    {
      post_url: 'https://example.test/posts/5',
      lot_number: '14A',
      status: STATUS_COULD_NOT_READ,
      latest_commenter: '',
      comment_time: '',
    },
  ];

  const result = dedupeRowsByLot(rows);

  assert.deepEqual(
    result.rows.map((row) => row.post_url),
    [
      'https://example.test/posts/1',
      'https://example.test/posts/2',
      'https://example.test/posts/4',
    ],
  );
  assert.equal(result.rows[0].latest_commenter, 'First Winner');
  assert.equal(result.duplicates.length, 2);
  assert.deepEqual(result.duplicates[0], {
    lotKey: '14',
    keptPostUrl: 'https://example.test/posts/1',
    skippedPostUrl: 'https://example.test/posts/3',
    skippedStatus: STATUS_NO_COMMENTS,
  });
  assert.equal(result.duplicates[1].lotKey, '14A');
  assert.equal(result.duplicates[1].skippedPostUrl, 'https://example.test/posts/5');
});

test('verifyDailyRows requires every expected lot once and keeps status categories separate', () => {
  const rows = [
    {
      post_url: 'https://example.test/posts/1',
      title: 'Lot 1 — Chair',
      lot_number: '1',
      latest_commenter: 'Maya Chen',
      comment_time: '2026-12-26 21:57:00 MST',
      status: STATUS_OK,
    },
    {
      post_url: 'https://example.test/posts/2',
      title: 'Lot 2 — Board',
      lot_number: '2',
      latest_commenter: '',
      comment_time: '',
      status: STATUS_NO_COMMENTS,
    },
    {
      post_url: 'https://example.test/posts/3',
      title: 'Lot 3 — Lantern',
      lot_number: '3',
      latest_commenter: '',
      comment_time: '',
      status: STATUS_COULD_NOT_READ,
    },
    {
      post_url: 'https://example.test/posts/4',
      title: 'Lot 4 — Vase',
      lot_number: '4',
      latest_commenter: '',
      comment_time: '',
      status: STATUS_NEEDS_REVIEW,
    },
  ];

  const pass = verifyDailyRows(rows, { expectedLotKeys: ['1', '2', '3', '4'] });
  assert.equal(pass.ok, true);
  assert.equal(pass.rowCount, 4);
  assert.equal(pass.uniqueLotCount, 4);
  assert.equal(pass.expectedLotCount, 4);
  assert.deepEqual(pass.statusCounts, {
    [STATUS_OK]: 1,
    [STATUS_NO_COMMENTS]: 1,
    [STATUS_COULD_NOT_READ]: 1,
    [STATUS_NEEDS_REVIEW]: 1,
  });

  const duplicate = verifyDailyRows([...rows, { ...rows[1], post_url: 'https://example.test/posts/5' }], {
    expectedLotKeys: ['1', '2', '3', '4'],
  });
  assert.equal(duplicate.ok, false);
  assert.deepEqual(duplicate.duplicateLots, ['2']);

  const missing = verifyDailyRows(rows.slice(0, 3), { expectedLotKeys: ['1', '2', '3', '4'] });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.missingLots, ['4']);

  const unexpected = verifyDailyRows(
    [...rows, { ...rows[1], lot_number: '99', post_url: 'https://example.test/posts/99' }],
    { expectedLotKeys: ['1', '2', '3', '4'] },
  );
  assert.equal(unexpected.ok, false);
  assert.deepEqual(unexpected.unexpectedLots, ['99']);

  const blankLot = verifyDailyRows([{ ...rows[1], lot_number: '' }], { expectedLotKeys: ['2'] });
  assert.equal(blankLot.ok, false);
  assert.equal(blankLot.blankLots, 1);
  assert.deepEqual(blankLot.missingLots, ['2']);

  const nonOkWithCommenter = verifyDailyRows(
    [{ ...rows[2], latest_commenter: 'Should Not Be Here' }],
    { expectedLotKeys: ['3'] },
  );
  assert.equal(nonOkWithCommenter.ok, false);
  assert.equal(nonOkWithCommenter.statusShapeErrors.length, 1);

  const okWithoutTime = verifyDailyRows([{ ...rows[0], comment_time: '' }], {
    expectedLotKeys: ['1'],
  });
  assert.equal(okWithoutTime.ok, false);
  assert.equal(okWithoutTime.statusShapeErrors.length, 1);

  const badStatus = verifyDailyRows([{ ...rows[1], status: 'Maybe later' }], {
    expectedLotKeys: ['2'],
  });
  assert.equal(badStatus.ok, false);
  assert.deepEqual(badStatus.invalidStatuses, ['2']);
});

test('csvCell quotes commas, quotes, newlines, and surrounding whitespace', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell(''), '');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvCell('line 1\nline 2'), '"line 1\nline 2"');
  assert.equal(csvCell(' padded '), '" padded "');
});

test('csvCell neutralizes spreadsheet formula starts and then quotes normally', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('+SUM(A1)'), "'+SUM(A1)");
  assert.equal(csvCell('-cmd'), "'-cmd");
  assert.equal(csvCell('@SUM'), "'@SUM");
  assert.equal(csvCell(' =1+1'), "\"' =1+1\"");
  assert.equal(
    csvCell('=HYPERLINK("https://example.test","click")'),
    '"\'=HYPERLINK(""https://example.test"",""click"")"',
  );
  assert.equal(csvCell('Hello =1+1'), 'Hello =1+1');
});
