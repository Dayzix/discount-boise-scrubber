import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeLotKey } from '../auction.js';
import { parseClosingTime } from '../time.js';

export async function readJsonLines(filePath) {
  let text;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`File not found: ${filePath}.`);
    }
    throw new Error(`Could not read ${filePath}: ${error.message}`);
  }
  const entries = [];
  const errors = [];
  const lines = text.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    try {
      const value = JSON.parse(trimmed);
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('expected a JSON object');
      }
      entries.push(value);
    } catch (error) {
      errors.push(`line ${index + 1}: ${error.message}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid JSONL in ${filePath}: ${errors.join('; ')}`);
  }

  return entries;
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function readPostManifest(
  filePath,
  { expectedCount, label = 'Post manifest', requireBusyThread = false } = {},
) {
  const entries = await readJsonLines(filePath);
  const issues = [];

  if (Number.isInteger(expectedCount) && entries.length !== expectedCount) {
    issues.push(`expected exactly ${expectedCount} posts, found ${entries.length}`);
  }

  const posts = [];
  const seenUrls = new Set();
  const seenLots = new Set();

  entries.forEach((entry, index) => {
    const postUrl = typeof entry.post_url === 'string' ? entry.post_url.trim() : '';
    const lotNumber =
      entry.lot_number === undefined || entry.lot_number === null
        ? ''
        : String(entry.lot_number).trim();

    if (!postUrl || !isHttpUrl(postUrl)) {
      issues.push(`entry ${index + 1}: post_url must be an http(s) URL`);
    }
    if (!lotNumber) {
      issues.push(`entry ${index + 1}: lot_number is required`);
    }

    if (postUrl && seenUrls.has(postUrl)) {
      issues.push(`entry ${index + 1}: duplicate post_url ${postUrl}`);
    }
    seenUrls.add(postUrl);

    const lotKey = normalizeLotKey(lotNumber);
    if (lotKey && seenLots.has(lotKey)) {
      issues.push(`entry ${index + 1}: duplicate lot_number ${lotNumber}`);
    }
    seenLots.add(lotKey);

    let closesAt = '';
    if (
      entry.closes_at !== undefined &&
      entry.closes_at !== null &&
      String(entry.closes_at).trim() !== ''
    ) {
      try {
        closesAt = parseClosingTime(String(entry.closes_at).trim()).toISOString();
      } catch {
        issues.push(`entry ${index + 1}: closes_at is not a valid Boise/ISO timestamp`);
      }
    }

    posts.push({
      post_url: postUrl,
      lot_number: lotNumber,
      title_hint:
        entry.title_hint === undefined || entry.title_hint === null
          ? ''
          : String(entry.title_hint).trim(),
      test_role:
        entry.test_role === undefined || entry.test_role === null ? '' : String(entry.test_role),
      closes_at: closesAt,
      closing_text:
        entry.closing_text === undefined || entry.closing_text === null
          ? ''
          : String(entry.closing_text).trim(),
    });
  });

  if (requireBusyThread && !posts.some((post) => post.test_role === 'busy_both_sides')) {
    issues.push('at least one entry must have "test_role": "busy_both_sides"');
  }

  if (issues.length > 0) {
    throw new Error(`${label} validation failed for ${filePath}: ${issues.join('; ')}.`);
  }

  return posts;
}

export async function readObservedFile(filePath) {
  const entries = await readJsonLines(filePath);
  const issues = [];
  const observed = [];

  entries.forEach((entry, index) => {
    const postUrl = typeof entry.post_url === 'string' ? entry.post_url.trim() : '';
    if (!postUrl) {
      issues.push(`entry ${index + 1}: post_url is required`);
    }
    const noComments = entry.observed_no_comments === true;
    observed.push({
      post_url: postUrl,
      observed_title:
        entry.observed_title === undefined || entry.observed_title === null
          ? ''
          : String(entry.observed_title).trim(),
      observed_lot_number:
        entry.observed_lot_number === undefined || entry.observed_lot_number === null
          ? ''
          : String(entry.observed_lot_number).trim(),
      observed_last_commenter:
        entry.observed_last_commenter === undefined || entry.observed_last_commenter === null
          ? ''
          : String(entry.observed_last_commenter).trim(),
      observed_no_comments: noComments,
    });
  });

  if (issues.length > 0) {
    throw new Error(`Observed-file validation failed for ${filePath}: ${issues.join('; ')}.`);
  }

  return observed;
}

export async function writeObservedTemplate(filePath, posts) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const lines = posts.map((post) =>
    JSON.stringify({
      post_url: post.post_url,
      observed_title: '',
      observed_lot_number: '',
      observed_last_commenter: '',
      observed_no_comments: false,
    }),
  );
  await writeFile(filePath, `${lines.join('\n')}\n`, 'utf8');
}
