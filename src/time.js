export const BOISE_TIME_ZONE = 'America/Boise';

const BOISE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: BOISE_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short',
});

const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/i;

function pad(value, length = 2) {
  return String(value).padStart(length, '0');
}

function assertValidDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('Expected a valid Date.');
  }
}

function utcMsFromParts({
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
}) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    return null;
  }

  return date.getTime();
}

function wallTimeLabel({ year, month, day, hour, minute, second = 0 }) {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
}

export function getBoiseParts(date) {
  assertValidDate(date);
  const values = {};

  for (const part of BOISE_FORMATTER.formatToParts(date)) {
    if (part.type !== 'literal') {
      values[part.type] = part.value;
    }
  }

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
    timeZoneName: values.timeZoneName,
  };
}

function boiseOffsetMs(date) {
  const parts = getBoiseParts(date);
  const localAsUtc = utcMsFromParts(parts);
  const utcSecondMs = Math.floor(date.getTime() / 1000) * 1000;
  return localAsUtc - utcSecondMs;
}

export function formatBoiseDateTime(date) {
  const parts = getBoiseParts(date);
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)} ${parts.timeZoneName}`;
}

export function formatBoiseDateKey(date) {
  const parts = getBoiseParts(date);
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function defaultDailyCutoff(now = new Date()) {
  assertValidDate(now);
  const parts = getBoiseParts(now);
  return boiseWallTimeToDate({
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: 22,
    minute: 0,
    second: 0,
  });
}

export function boiseWallTimeToDate({
  year,
  month,
  day,
  hour,
  minute,
  second = 0,
  millisecond = 0,
}) {
  const wallMs = utcMsFromParts({ year, month, day, hour, minute, second, millisecond });
  const label = wallTimeLabel({ year, month, day, hour, minute, second });

  if (wallMs === null) {
    throw new RangeError(`The date or time ${label} is not valid.`);
  }

  const offsets = new Set();
  for (const hours of [-30, -18, -6, 6, 18, 30]) {
    offsets.add(boiseOffsetMs(new Date(wallMs + hours * 3_600_000)));
  }

  const matches = [];
  for (const offset of offsets) {
    const candidateMs = wallMs - offset;
    const check = getBoiseParts(new Date(candidateMs));

    if (
      check.year === year &&
      check.month === month &&
      check.day === day &&
      check.hour === hour &&
      check.minute === minute &&
      check.second === second
    ) {
      matches.push(candidateMs);
    }
  }

  matches.sort((left, right) => left - right);

  if (matches.length === 1) {
    return new Date(matches[0]);
  }

  if (matches.length === 0) {
    throw new RangeError(`${label} does not exist in Boise local time.`);
  }

  throw new RangeError(
    `${label} is ambiguous in Boise local time because it occurs twice during the fall DST change; use an explicit UTC offset.`,
  );
}

function parseTimestampDetails(value) {
  if (typeof value !== 'string') {
    return { date: null, error: null };
  }

  const match = ISO_DATE_TIME.exec(value.trim());
  if (!match) {
    return { date: null, error: null };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const millisecond = Number((match[7] ?? '').padEnd(3, '0').slice(0, 3));
  const zone = match[8] ?? null;

  if (hour > 23 || minute > 59 || second > 59) {
    return { date: null, error: null };
  }

  if (!zone) {
    try {
      return {
        date: boiseWallTimeToDate({ year, month, day, hour, minute, second, millisecond }),
        error: null,
      };
    } catch (error) {
      return { date: null, error: error.message };
    }
  }

  const wallMs = utcMsFromParts({ year, month, day, hour, minute, second, millisecond });
  if (wallMs === null) {
    return { date: null, error: null };
  }

  let offsetMinutes = 0;
  if (zone.toUpperCase() !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const offsetHours = Number(zone.slice(1, 3));
    const offsetRemainder = Number(zone.slice(-2));
    if (offsetHours > 14 || offsetRemainder > 59 || (offsetHours === 14 && offsetRemainder !== 0)) {
      return { date: null, error: null };
    }
    offsetMinutes = sign * (offsetHours * 60 + offsetRemainder);
  }

  return { date: new Date(wallMs - offsetMinutes * 60_000), error: null };
}

export function parseTimestamp(value) {
  return parseTimestampDetails(value).date;
}

export function parseClosingTime(value) {
  if (typeof value === 'boolean' || value === null || value === undefined) {
    throw new Error(
      'Missing closing time. Use Boise local time like "2026-12-26 18:05" or an ISO timestamp like "2026-12-27T01:05:00Z".',
    );
  }

  const { date, error } = parseTimestampDetails(String(value));
  if (!date) {
    const detail = error ? ` ${error}` : '';
    throw new Error(
      `Invalid closing time "${value}".${detail} Use Boise local time like "2026-12-26 18:05" (YYYY-MM-DD HH:mm) or an ISO timestamp with an offset.`,
    );
  }

  return date;
}

export function parseCloseIn(value, now = new Date()) {
  assertValidDate(now);
  const match =
    /^\s*(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?\s*$/i.exec(
      String(value ?? ''),
    );

  if (!match) {
    throw new Error(
      `Invalid duration "${value}". Use a duration like "30s", "3m", or "1h" (a bare number means minutes).`,
    );
  }

  const amount = Number(match[1]);
  const unit = (match[2] ?? 'm').toLowerCase();
  const multiplier = unit.startsWith('s') ? 1_000 : unit.startsWith('h') ? 3_600_000 : 60_000;
  const durationMs = amount * multiplier;
  const result = new Date(now.getTime() + durationMs);

  if (!Number.isFinite(durationMs) || durationMs < 0 || Number.isNaN(result.getTime())) {
    throw new Error(`Invalid duration "${value}".`);
  }

  return result;
}
