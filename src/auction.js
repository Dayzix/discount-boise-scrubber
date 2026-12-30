import { formatBoiseDateTime } from './time.js';

export const CSV_COLUMNS = [
  'post_url',
  'title',
  'lot_number',
  'latest_commenter',
  'comment_time',
  'status',
];

export const STATUS_OK = 'OK';
export const STATUS_NO_COMMENTS = 'No comments.';
export const STATUS_COULD_NOT_READ = 'Couldn’t read.';
export const STATUS_NEEDS_REVIEW = 'Needs review.';
export const ALL_STATUSES = [
  STATUS_OK,
  STATUS_NO_COMMENTS,
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
];

export function getTitleFromPostText(text) {
  const firstLine = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);

  return firstLine ?? '';
}

const LOT_PATTERN = /\blot\s*(?:(?:no\.?|number|#)\s*)?[:#-]?\s*(\d+(?:-\d+)?[a-z]?)\b/i;

function matchLotInText(text) {
  const match = LOT_PATTERN.exec(text);
  return match ? match[1] : '';
}

export function extractLotNumber(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const titleIndex = lines.findIndex((line) => line.trim().length > 0);
  if (titleIndex === -1) {
    return '';
  }

  const titleLot = matchLotInText(lines[titleIndex]);
  if (titleLot) {
    return titleLot;
  }

  return matchLotInText(lines.slice(titleIndex + 1).join('\n'));
}

function emptyRow(postUrl, title = '', lotNumber = '') {
  return {
    post_url: postUrl,
    title: String(title ?? '').trim(),
    lot_number: String(lotNumber ?? '').trim(),
    latest_commenter: '',
    comment_time: '',
    status: STATUS_NEEDS_REVIEW,
  };
}

export function createCouldNotReadRow(postUrl, reason, details = {}) {
  return {
    ...emptyRow(postUrl, details.title, details.lotNumber),
    status: STATUS_COULD_NOT_READ,
    reviewReason: reason,
  };
}

export function createNeedsReviewRow(postUrl, reason, details = {}) {
  return {
    ...emptyRow(postUrl, details.title, details.lotNumber),
    status: STATUS_NEEDS_REVIEW,
    reviewReason: reason,
  };
}

export function resolveAuctionPost({
  postUrl,
  title = '',
  lotNumber = '',
  comments = [],
  closingAt,
}) {
  if (!(closingAt instanceof Date) || Number.isNaN(closingAt.getTime())) {
    throw new TypeError('closingAt must be a valid Date.');
  }

  const row = emptyRow(postUrl, title, lotNumber);

  if (!row.title) {
    return {
      ...row,
      status: STATUS_COULD_NOT_READ,
      reviewReason: 'The post title could not be read.',
    };
  }

  if (!row.lot_number) {
    return { ...row, reviewReason: 'The lot number could not be read.' };
  }

  if (!Array.isArray(comments) || comments.length === 0) {
    return { ...row, status: STATUS_NO_COMMENTS };
  }

  const validComments = [];

  for (const comment of comments) {
    const author = String(comment?.author ?? '').trim();
    const timestamp = comment?.timestamp;
    const hasValidTime = timestamp instanceof Date && !Number.isNaN(timestamp.getTime());

    if (!hasValidTime) {
      const rawTime = String(comment?.rawTime ?? '').trim();
      const who = author || 'an unnamed commenter';
      return {
        ...row,
        reviewReason: `Comment by ${who} has an unclear time${rawTime ? ` ("${rawTime}")` : ''}.`,
      };
    }

    validComments.push({ author, timestamp });
  }

  const eligible = validComments.filter(
    (comment) => comment.timestamp.getTime() <= closingAt.getTime(),
  );

  if (eligible.length === 0) {
    return { ...row, status: STATUS_NO_COMMENTS };
  }

  const missingAuthor = eligible.find((comment) => !comment.author);
  if (missingAuthor) {
    return {
      ...row,
      reviewReason: `A comment before closing (${formatBoiseDateTime(missingAuthor.timestamp)}) has no readable author.`,
    };
  }

  let latest = eligible[0];
  for (const comment of eligible.slice(1)) {
    if (comment.timestamp.getTime() >= latest.timestamp.getTime()) {
      latest = comment;
    }
  }

  return {
    ...row,
    latest_commenter: latest.author,
    comment_time: formatBoiseDateTime(latest.timestamp),
    status: STATUS_OK,
  };
}

const SPREADSHEET_FORMULA_START = /^\s*[=+@\t\r-]/;

export function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const safeText = SPREADSHEET_FORMULA_START.test(text) ? `'${text}` : text;

  if (/[",\r\n]|^\s|\s$/.test(text) || /[",\r\n]|^\s|\s$/.test(safeText)) {
    return `"${safeText.replaceAll('"', '""')}"`;
  }
  return safeText;
}

export function toCsv(rows, columns = CSV_COLUMNS) {
  const lines = [columns.join(',')];
  for (const row of rows) {
    lines.push(columns.map((column) => csvCell(row[column])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function normalizeLotKey(lotNumber) {
  return String(lotNumber ?? '').trim().toUpperCase();
}

export function dedupeRowsByLot(rows) {
  const seen = new Map();
  const uniqueRows = [];
  const duplicates = [];

  for (const row of rows) {
    const lotKey = normalizeLotKey(row.lot_number);
    if (!lotKey) {
      uniqueRows.push(row);
      continue;
    }

    if (seen.has(lotKey)) {
      const kept = seen.get(lotKey);
      duplicates.push({
        lotKey,
        keptPostUrl: kept.post_url,
        skippedPostUrl: row.post_url,
        skippedStatus: row.status,
      });
      continue;
    }

    seen.set(lotKey, row);
    uniqueRows.push(row);
  }

  return { rows: uniqueRows, duplicates };
}

export function verifyDailyRows(rows, { expectedLotKeys = null } = {}) {
  const lotCounts = new Map();
  const statusCounts = Object.fromEntries(ALL_STATUSES.map((status) => [status, 0]));
  const invalidStatuses = [];
  const statusShapeErrors = [];
  let blankLots = 0;

  for (const row of rows) {
    const lotKey = normalizeLotKey(row.lot_number);
    if (!lotKey) {
      blankLots += 1;
    } else {
      lotCounts.set(lotKey, (lotCounts.get(lotKey) ?? 0) + 1);
    }

    if (Object.hasOwn(statusCounts, row.status)) {
      statusCounts[row.status] += 1;
    } else {
      invalidStatuses.push(row.lot_number || row.post_url);
    }

    const hasCommenter = String(row.latest_commenter ?? '').trim().length > 0;
    const hasTime = String(row.comment_time ?? '').trim().length > 0;

    if (row.status === STATUS_OK) {
      if (!hasCommenter || !hasTime) {
        statusShapeErrors.push(`${row.lot_number || row.post_url}: OK row needs commenter and time.`);
      }
    } else if (hasCommenter || hasTime) {
      statusShapeErrors.push(
        `${row.lot_number || row.post_url}: ${row.status} row must have blank commenter and time.`,
      );
    }
  }

  const duplicateLots = [...lotCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([lotKey]) => lotKey);

  let missingLots = [];
  let unexpectedLots = [];
  let expectedLotCount = null;

  if (expectedLotKeys) {
    const expected = new Set(
      [...expectedLotKeys].map((lotNumber) => normalizeLotKey(lotNumber)).filter(Boolean),
    );
    expectedLotCount = expected.size;
    missingLots = [...expected].filter((lotKey) => !lotCounts.has(lotKey));
    unexpectedLots = [...lotCounts.keys()].filter((lotKey) => !expected.has(lotKey));
  }

  const distinctStatuses = new Set(ALL_STATUSES).size === ALL_STATUSES.length;
  const ok =
    blankLots === 0 &&
    duplicateLots.length === 0 &&
    missingLots.length === 0 &&
    unexpectedLots.length === 0 &&
    invalidStatuses.length === 0 &&
    statusShapeErrors.length === 0 &&
    distinctStatuses;

  return {
    ok,
    rowCount: rows.length,
    uniqueLotCount: lotCounts.size,
    expectedLotCount,
    blankLots,
    duplicateLots,
    missingLots,
    unexpectedLots,
    statusCounts,
    invalidStatuses,
    statusShapeErrors,
  };
}
