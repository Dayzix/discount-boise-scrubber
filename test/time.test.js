import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultDailyCutoff,
  formatBoiseDateKey,
  formatBoiseDateTime,
  parseCloseIn,
  parseClosingTime,
  parseTimestamp,
} from '../src/time.js';

test('Boise local closing time uses MST in winter', () => {
  const closing = parseClosingTime('2026-12-26 18:00');

  assert.equal(closing.toISOString(), '2026-12-27T01:00:00.000Z');
  assert.equal(formatBoiseDateTime(closing), '2026-12-26 18:00:00 MST');
});

test('Boise local closing time uses MDT in summer', () => {
  const closing = parseClosingTime('2026-07-04 18:00');

  assert.equal(closing.toISOString(), '2026-07-05T00:00:00.000Z');
  assert.equal(formatBoiseDateTime(closing), '2026-07-04 18:00:00 MDT');
});

test('closing time accepts ISO timestamps with Z or an explicit offset', () => {
  const utc = parseClosingTime('2026-12-27T01:00:00Z');
  const offset = parseClosingTime('2026-12-26T18:00:00-07:00');

  assert.equal(utc.toISOString(), '2026-12-27T01:00:00.000Z');
  assert.equal(offset.toISOString(), utc.toISOString());
  assert.equal(formatBoiseDateTime(utc), '2026-12-26 18:00:00 MST');
});

test('closing time rejects missing, date-only, relative, and nonexistent DST values', () => {
  assert.throws(() => parseClosingTime(''), /Invalid closing time/);
  assert.throws(() => parseClosingTime('2026-12-26'), /Invalid closing time/);
  assert.throws(() => parseClosingTime('in a few minutes'), /Invalid closing time/);
  assert.throws(
    () => parseClosingTime('2026-03-08 02:30'),
    /does not exist in Boise local time/,
  );
  assert.throws(
    () => parseClosingTime('2026-11-01 01:30'),
    /ambiguous in Boise local time/,
  );
  assert.throws(() => parseClosingTime('2026-02-30 10:00'), /is not valid/);
});

test('explicit offsets disambiguate the repeated fall-back hour', () => {
  const firstOccurrence = parseClosingTime('2026-11-01 01:30-06:00');
  const secondOccurrence = parseClosingTime('2026-11-01 01:30-07:00');

  assert.equal(firstOccurrence.toISOString(), '2026-11-01T07:30:00.000Z');
  assert.equal(formatBoiseDateTime(firstOccurrence), '2026-11-01 01:30:00 MDT');
  assert.equal(secondOccurrence.toISOString(), '2026-11-01T08:30:00.000Z');
  assert.equal(formatBoiseDateTime(secondOccurrence), '2026-11-01 01:30:00 MST');
});

test('unambiguous Boise local times on DST transition days resolve correctly', () => {
  assert.equal(
    parseClosingTime('2026-03-08 12:00').toISOString(),
    '2026-03-08T18:00:00.000Z',
  );
  assert.equal(
    parseClosingTime('2026-11-01 12:00').toISOString(),
    '2026-11-01T19:00:00.000Z',
  );
});

test('close-in durations are relative to the supplied time', () => {
  const now = new Date('2026-12-26T12:00:00.000Z');

  assert.equal(parseCloseIn('3m', now).toISOString(), '2026-12-26T12:03:00.000Z');
  assert.equal(parseCloseIn('90s', now).toISOString(), '2026-12-26T12:01:30.000Z');
  assert.equal(parseCloseIn('1.5h', now).toISOString(), '2026-12-26T13:30:00.000Z');
  assert.equal(parseCloseIn('5', now).toISOString(), '2026-12-26T12:05:00.000Z');
  assert.equal(parseCloseIn('0m', now).toISOString(), now.toISOString());
  assert.throws(() => parseCloseIn('soon', now), /Invalid duration/);
  assert.throws(() => parseCloseIn('-3m', now), /Invalid duration/);
  assert.throws(() => parseCloseIn('999999999999999999999h', now), /Invalid duration/);
});

test('parseTimestamp understands zones, Boise-local values, and milliseconds', () => {
  assert.equal(parseTimestamp('2026-12-27T01:57:00Z').toISOString(), '2026-12-27T01:57:00.000Z');
  assert.equal(
    parseTimestamp('2026-12-26T18:57:00-07:00').toISOString(),
    '2026-12-27T01:57:00.000Z',
  );
  assert.equal(
    parseTimestamp('2026-12-26 18:57').toISOString(),
    '2026-12-27T01:57:00.000Z',
  );
  assert.equal(
    parseTimestamp('2026-12-27T01:57:00.123Z').toISOString(),
    '2026-12-27T01:57:00.123Z',
  );
});

test('parseTimestamp rejects unclear or impossible times', () => {
  assert.equal(parseTimestamp('just now'), null);
  assert.equal(parseTimestamp('a little while ago'), null);
  assert.equal(parseTimestamp('2h'), null);
  assert.equal(parseTimestamp('2026-12-26'), null);
  assert.equal(parseTimestamp('2026-12-26T25:00:00Z'), null);
  assert.equal(parseTimestamp('2026-02-30T10:00:00Z'), null);
  assert.equal(parseTimestamp('2026-03-08 02:30'), null);
  assert.equal(parseTimestamp('2026-11-01 01:30'), null);
  assert.equal(parseTimestamp(null), null);
  assert.equal(parseTimestamp(''), null);
});

test('Boise formatting pads midnight and date parts', () => {
  assert.equal(
    formatBoiseDateTime(new Date('2026-12-27T07:05:09Z')),
    '2026-12-27 00:05:09 MST',
  );
});

test('default daily cutoff is 10:00 p.m. Boise time on the current Boise date', () => {
  const winterMorning = defaultDailyCutoff(new Date('2026-12-27T14:15:00Z'));
  assert.equal(winterMorning.toISOString(), '2026-12-28T05:00:00.000Z');
  assert.equal(formatBoiseDateTime(winterMorning), '2026-12-27 22:00:00 MST');
  assert.equal(formatBoiseDateKey(winterMorning), '2026-12-27');

  const winterLateEvening = defaultDailyCutoff(new Date('2026-12-28T05:30:00Z'));
  assert.equal(formatBoiseDateTime(winterLateEvening), '2026-12-27 22:00:00 MST');

  const summerEvening = defaultDailyCutoff(new Date('2026-07-05T03:30:00Z'));
  assert.equal(summerEvening.toISOString(), '2026-07-05T04:00:00.000Z');
  assert.equal(formatBoiseDateTime(summerEvening), '2026-07-04 22:00:00 MDT');
  assert.equal(formatBoiseDateKey(summerEvening), '2026-07-04');
});

test('daily report date uses the Boise calendar date of the cutoff', () => {
  assert.equal(formatBoiseDateKey(parseClosingTime('2026-12-27 22:00')), '2026-12-27');
  assert.equal(formatBoiseDateKey(parseClosingTime('2026-12-27T05:00:00Z')), '2026-12-26');
  assert.equal(formatBoiseDateKey(parseClosingTime('2026-07-05T04:00:00Z')), '2026-07-04');
});
