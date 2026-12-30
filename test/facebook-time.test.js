import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAuctionClosingText,
  parseAuctionClosing,
  parseFacebookTimestamp,
} from '../src/facebook/time.js';
import { formatBoiseDateTime } from '../src/time.js';

const now = new Date('2026-12-27T15:00:00Z');

test('parseFacebookTimestamp accepts ISO timestamps with offsets', () => {
  const parsed = parseFacebookTimestamp('2026-12-26T21:58:12-07:00', { now });
  assert.equal(parsed.toISOString(), '2026-12-27T04:58:12.000Z');
  assert.equal(formatBoiseDateTime(parsed), '2026-12-26 21:58:12 MST');
});

test('parseFacebookTimestamp parses common Facebook absolute date labels in Boise time', () => {
  const cases = [
    ['December 26, 2026 at 9:58 PM', '2026-12-26 21:58:00 MST'],
    ['Sat, Dec 26, 2026 at 9:58 PM', '2026-12-26 21:58:00 MST'],
    ['Saturday, December 26, 2026 at 9:58 PM', '2026-12-26 21:58:00 MST'],
    ['Dec 26, 2026, 9:58 PM', '2026-12-26 21:58:00 MST'],
    ['December 26, 2026 at 12:05 AM', '2026-12-26 00:05:00 MST'],
    ['December 26, 2026 at 12:05 PM', '2026-12-26 12:05:00 MST'],
    ['26 December 2026 at 21:58', '2026-12-26 21:58:00 MST'],
    ['December 26, 2026 at 9:58 PM · Edited', '2026-12-26 21:58:00 MST'],
  ];

  for (const [input, expected] of cases) {
    const parsed = parseFacebookTimestamp(input, { now });
    assert.ok(parsed, `expected ${input} to parse`);
    assert.equal(formatBoiseDateTime(parsed), expected);
  }
});

test('parseFacebookTimestamp infers a missing year from the reference time', () => {
  const sameYear = parseFacebookTimestamp('December 26 at 9:58 PM', { now });
  assert.equal(formatBoiseDateTime(sameYear), '2026-12-26 21:58:00 MST');

  const newYear = new Date('2027-01-01T16:00:00Z');
  const previousYear = parseFacebookTimestamp('December 31 at 9:58 PM', { now: newYear });
  assert.equal(formatBoiseDateTime(previousYear), '2026-12-31 21:58:00 MST');
});

test('parseFacebookTimestamp resolves Today and Yesterday against the Boise date', () => {
  const reference = new Date('2026-12-27T16:00:00Z');
  const yesterday = parseFacebookTimestamp('Yesterday at 9:58 PM', { now: reference });
  const today = parseFacebookTimestamp('Today at 7:15 AM', { now: reference });

  assert.equal(formatBoiseDateTime(yesterday), '2026-12-26 21:58:00 MST');
  assert.equal(formatBoiseDateTime(today), '2026-12-27 07:15:00 MST');
});

test('parseFacebookTimestamp uses MDT in summer', () => {
  const parsed = parseFacebookTimestamp('July 4, 2026 at 9:58 PM', { now });
  assert.equal(formatBoiseDateTime(parsed), '2026-07-04 21:58:00 MDT');
  assert.equal(parsed.toISOString(), '2026-07-05T03:58:00.000Z');
});

test('parseAuctionClosing reads per-post closing lines in Boise time', () => {
  const cases = [
    ['Auction Ends Today 12/27 at 10:10pm (MST)', '2026-12-27 22:10:00 MST'],
    [
      'Auction Number - Sun250\nAuction Ends Today 12/27 at 10:30pm (MST)… See more',
      '2026-12-27 22:30:00 MST',
    ],
    ['Auction Ends 12/26 at 10:10pm (MST)', '2026-12-26 22:10:00 MST'],
    ['Auction Ends Tomorrow 12/28 at 10:30 PM (MST)', '2026-12-28 22:30:00 MST'],
    ['Auction Ends Today at 10:30pm', '2026-12-27 22:30:00 MST'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(formatBoiseDateTime(parseAuctionClosing(input, { now })), expected);
  }
});

test('parseAuctionClosing infers the year for a date across New Year', () => {
  const newYear = new Date('2027-01-01T16:00:00Z');
  const parsed = parseAuctionClosing('Auction Ends 12/31 at 10:30pm (MST)', { now: newYear });
  assert.equal(formatBoiseDateTime(parsed), '2026-12-31 22:30:00 MST');
});

test('parseAuctionClosing rejects unclear or impossible closing labels', () => {
  for (const input of [
    'Auction Ends soon',
    'Auction Ends Today at 13:00pm',
    'Auction Ends 2/30 at 10:00pm (MST)',
    'Auction Ends at 10:30pm',
    '',
  ]) {
    assert.equal(parseAuctionClosing(input, { now }), null, `expected ${input} to be rejected`);
  }
});

test('extractAuctionClosingText returns the closing line for reports', () => {
  assert.equal(
    extractAuctionClosingText(
      'Item title\nAuction Number - Sun250\nAuction Ends Today 12/27 at 10:30pm (MST)\nAll auctions ...',
    ),
    'Auction Ends Today 12/27 at 10:30pm (MST)',
  );
  assert.equal(extractAuctionClosingText('No closing line here'), '');
});

test('parseFacebookTimestamp rejects relative, incomplete, and impossible labels', () => {
  for (const input of [
    '2h',
    '5 hrs',
    'Just now',
    'a little while ago',
    '9:58 PM',
    'December 26, 2026',
    'February 30, 2026 at 9:58 PM',
    'November 1, 2026 at 1:30 AM',
    '',
    null,
  ]) {
    assert.equal(parseFacebookTimestamp(input, { now }), null, `expected ${String(input)} to be rejected`);
  }
});
