import { boiseWallTimeToDate, getBoiseParts, parseTimestamp } from '../time.js';

const MONTHS = new Map([
  ['january', 1],
  ['jan', 1],
  ['february', 2],
  ['feb', 2],
  ['march', 3],
  ['mar', 3],
  ['april', 4],
  ['apr', 4],
  ['may', 5],
  ['june', 6],
  ['jun', 6],
  ['july', 7],
  ['jul', 7],
  ['august', 8],
  ['aug', 8],
  ['september', 9],
  ['sept', 9],
  ['sep', 9],
  ['october', 10],
  ['oct', 10],
  ['november', 11],
  ['nov', 11],
  ['december', 12],
  ['dec', 12],
]);

const WEEKDAY_PREFIX =
  /^(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat),?\s+/i;

function normalize(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function monthNumber(name) {
  return MONTHS.get(name.replace(/\.$/, '').toLowerCase()) ?? null;
}

function parseClock(value) {
  const match =
    /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|A\.M\.|P\.M\.)?\s*(?:MST|MDT|GMT[+-]\d{1,2}(?::\d{2})?)?$/i.exec(
      value.trim(),
    );
  if (!match) {
    return null;
  }

  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] === undefined ? 0 : Number(match[3]);
  const marker = match[4] ? match[4].replace(/\./g, '').toUpperCase() : null;

  if (minute > 59 || second > 59) {
    return null;
  }

  if (marker) {
    if (hour < 1 || hour > 12) {
      return null;
    }
    hour = (hour % 12) + (marker === 'PM' ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }

  return { hour, minute, second };
}

function buildBoiseDate({ year, month, day, clock }) {
  try {
    return boiseWallTimeToDate({
      year,
      month,
      day,
      hour: clock.hour,
      minute: clock.minute,
      second: clock.second,
    });
  } catch {
    return null;
  }
}

function inferYear(month, day, clock, now) {
  const nowYear = getBoiseParts(now).year;
  const candidate = buildBoiseDate({ year: nowYear, month, day, clock });
  if (!candidate) {
    return null;
  }
  if (candidate.getTime() - now.getTime() > 36 * 3_600_000) {
    return buildBoiseDate({ year: nowYear - 1, month, day, clock });
  }
  return candidate;
}

export function extractAuctionClosingText(raw) {
  const line = String(raw ?? '')
    .split(/\r?\n/)
    .map((value) => normalize(value))
    .find((value) => /^Auction\s*Ends?\b/i.test(value));
  return line ?? '';
}

export function parseAuctionClosing(raw, { now = new Date() } = {}) {
  const text = normalize(raw);
  if (!text) {
    return null;
  }

  const match =
    /\bAuction\s*Ends?\b(?:\s+(Today|Tomorrow))?(?:\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?)?\s*(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i.exec(
      text,
    );
  if (!match) {
    return null;
  }

  const relativeDay = match[1] ?? null;
  const explicitMonth = match[2] ? Number(match[2]) : null;
  const explicitDay = match[3] ? Number(match[3]) : null;
  const explicitYearRaw = match[4] ?? null;
  let hour = Number(match[5]);
  const minute = match[6] === undefined ? 0 : Number(match[6]);
  const marker = match[7].toUpperCase();

  if (hour < 1 || hour > 12 || minute > 59) {
    return null;
  }
  hour = (hour % 12) + (marker === 'PM' ? 12 : 0);
  const clock = { hour, minute, second: 0 };

  if (!explicitMonth && !relativeDay) {
    return null;
  }

  if (explicitMonth) {
    if (explicitMonth < 1 || explicitMonth > 12 || !explicitDay || explicitDay < 1 || explicitDay > 31) {
      return null;
    }
    const explicitYear = explicitYearRaw
      ? explicitYearRaw.length === 2
        ? 2000 + Number(explicitYearRaw)
        : Number(explicitYearRaw)
      : null;
    let year = explicitYear ?? getBoiseParts(now).year;
    let candidate = buildBoiseDate({
      year,
      month: explicitMonth,
      day: explicitDay,
      clock,
    });
    if (!candidate) {
      return null;
    }
    if (!explicitYear) {
      const halfYear = 183 * 24 * 60 * 60 * 1000;
      const difference = candidate.getTime() - now.getTime();
      if (difference > halfYear) {
        candidate =
          buildBoiseDate({ year: year - 1, month: explicitMonth, day: explicitDay, clock }) ?? candidate;
      } else if (difference < -halfYear) {
        candidate =
          buildBoiseDate({ year: year + 1, month: explicitMonth, day: explicitDay, clock }) ?? candidate;
      }
    }
    return candidate;
  }

  const parts = getBoiseParts(now);
  const todayNoon = boiseWallTimeToDate({
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: 12,
    minute: 0,
    second: 0,
  });
  const reference =
    relativeDay.toLowerCase() === 'tomorrow'
      ? new Date(todayNoon.getTime() + 24 * 60 * 60 * 1000)
      : new Date(todayNoon.getTime());
  const referenceParts = getBoiseParts(reference);
  return buildBoiseDate({
    year: referenceParts.year,
    month: referenceParts.month,
    day: referenceParts.day,
    clock,
  });
}

export function parseFacebookTimestamp(raw, { now = new Date() } = {}) {
  if (typeof raw !== 'string') {
    return null;
  }

  const normalized = normalize(raw);
  if (!normalized) {
    return null;
  }

  const iso = parseTimestamp(normalized);
  if (iso) {
    return iso;
  }

  const withoutWeekday = normalized
    .replace(WEEKDAY_PREFIX, '')
    .replace(/\s*(?:[·•]\s*)?Edited$/i, '')
    .trim();

  const relativeDay = /^(Today|Yesterday)\s+at\s+(.+)$/i.exec(withoutWeekday);
  if (relativeDay) {
    const clock = parseClock(relativeDay[2]);
    if (!clock) {
      return null;
    }
    const parts = getBoiseParts(now);
    const todayNoon = boiseWallTimeToDate({
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour: 12,
      minute: 0,
      second: 0,
    });
    const reference =
      relativeDay[1].toLowerCase() === 'yesterday'
        ? new Date(todayNoon.getTime() - 24 * 60 * 60 * 1000)
        : new Date(todayNoon.getTime());
    const referenceParts = getBoiseParts(reference);
    return buildBoiseDate({
      year: referenceParts.year,
      month: referenceParts.month,
      day: referenceParts.day,
      clock,
    });
  }

  const monthFirst =
    /^([A-Za-z]+)\.?\s+(\d{1,2})(?:,\s*(\d{4}))?(?:\s+at\s+|\s*[,·•]\s*|\s+)(.+)$/.exec(
      withoutWeekday,
    );
  if (monthFirst) {
    const month = monthNumber(monthFirst[1]);
    const day = Number(monthFirst[2]);
    const clock = parseClock(monthFirst[4]);
    if (!month || !clock || day < 1 || day > 31) {
      return null;
    }
    if (monthFirst[3]) {
      return buildBoiseDate({ year: Number(monthFirst[3]), month, day, clock });
    }
    return inferYear(month, day, clock, now);
  }

  const dayFirst =
    /^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})(?:\s+at\s+|\s*[,·•]\s*|\s+)(.+)$/.exec(
      withoutWeekday,
    );
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = monthNumber(dayFirst[2]);
    const clock = parseClock(dayFirst[4]);
    if (!month || !clock || day < 1 || day > 31) {
      return null;
    }
    return buildBoiseDate({ year: Number(dayFirst[3]), month, day, clock });
  }

  return null;
}
