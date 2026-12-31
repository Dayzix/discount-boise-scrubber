import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { shortenItemDescription } from './auction-sheet.js';

export const DEEPSEEK_KEYCHAIN_SERVICE = 'DiscountBoiseDeepSeek';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
const PROMPT_VERSION = 'v1';
const DEFAULT_BATCH_SIZE = 20;
const MAX_DESCRIPTION_LENGTH = 60;
const DEFAULT_MAX_TOKENS = 8_000;
const DEFAULT_TIMEOUT_MS = 120_000;
const SYSTEM_PROMPT =
  'You are a precise catalog editor for an auction spreadsheet. Output valid JSON only.';

export function getDeepSeekApiKey() {
  if (process.env.DEEPSEEK_API_KEY && process.env.DEEPSEEK_API_KEY.trim()) {
    return process.env.DEEPSEEK_API_KEY.trim();
  }
  try {
    const username = process.env.USER || os.userInfo().username;
    const value = execFileSync(
      'security',
      ['find-generic-password', '-a', username, '-s', DEEPSEEK_KEYCHAIN_SERVICE, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000 },
    );
    return value.trim();
  } catch {
    return '';
  }
}

function descriptionCacheKey(title) {
  return createHash('sha256').update(`${PROMPT_VERSION}|${title}`).digest('hex');
}

async function loadCache(cachePath) {
  if (!cachePath) {
    return {};
  }
  try {
    const parsed = JSON.parse(await readFile(cachePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function saveCache(cachePath, cache) {
  if (!cachePath) {
    return;
  }
  await mkdir(path.dirname(cachePath), { recursive: true, mode: 0o700 });
  const temporaryPath = `${cachePath}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(cache, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await chmod(temporaryPath, 0o600).catch(() => {});
    await rename(temporaryPath, cachePath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

function cleanAiDescription(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const text = value
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  if (!text) {
    return '';
  }
  return shortenItemDescription(text, MAX_DESCRIPTION_LENGTH);
}

export async function deepseekJson({
  apiKey,
  model = DEFAULT_DEEPSEEK_MODEL,
  system = SYSTEM_PROMPT,
  user,
  maxTokens = DEFAULT_MAX_TOKENS,
  temperature = 0.2,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
}) {
  if (!apiKey) {
    throw new Error('No DeepSeek API key configured.');
  }

  const response = await fetchImpl(DEEPSEEK_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`DeepSeek returned HTTP ${response.status} with a non-JSON body.`);
  }

  if (!response.ok) {
    const message = data?.error?.message || data?.message || `HTTP ${response.status}`;
    throw new Error(`DeepSeek API error: ${message}`);
  }

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    const finish = data?.choices?.[0]?.finish_reason || 'unknown';
    throw new Error(`DeepSeek returned no content (finish_reason: ${finish}).`);
  }

  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new Error('DeepSeek returned content that was not valid JSON.');
  }
}

function buildDescriptionPrompt(items) {
  return [
    'Clean these auction product titles for a spreadsheet.',
    `For each item return a short, clear product description of at most ${MAX_DESCRIPTION_LENGTH} characters.`,
    'Keep the brand, item type, and defining variant/color/size when useful. Remove marketing fluff and long specification lists.',
    'Do not invent features or change what the product is.',
    'Return JSON only in this shape: {"items":[{"id":"1","description":"..."}]}.',
    `Items JSON: ${JSON.stringify(items)}`,
  ].join('\n');
}

export async function polishRowsWithDeepSeek(
  rows,
  {
    apiKey,
    model = DEFAULT_DEEPSEEK_MODEL,
    cachePath = null,
    batchSize = DEFAULT_BATCH_SIZE,
    maxTokens = DEFAULT_MAX_TOKENS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = fetch,
    logger = null,
  } = {},
) {
  if (!apiKey) {
    return { rows, applied: 0, cached: 0, attempted: 0, error: 'No DeepSeek API key configured.' };
  }

  const cache = await loadCache(cachePath);
  const initiallyCachedKeys = new Set(
    Object.keys(cache).filter((key) => typeof cache[key] === 'string' && cache[key].trim()),
  );
  let cacheDirty = false;
  const needed = new Map();
  for (const row of rows) {
    const fullTitle = String(row.item_description || row.title || '').replace(/\s+/g, ' ').trim();
    if (!fullTitle || fullTitle.length <= MAX_DESCRIPTION_LENGTH) {
      continue;
    }
    const key = descriptionCacheKey(fullTitle);
    if (typeof cache[key] === 'string' && cache[key].trim()) {
      continue;
    }
    if (!needed.has(key)) {
      needed.set(key, fullTitle);
    }
  }

  const entries = [...needed.entries()];
  let attempted = 0;
  let errorMessage = '';

  for (let start = 0; start < entries.length; start += batchSize) {
    const batch = entries.slice(start, start + batchSize);
    const items = batch.map(([key, title], index) => ({ id: `i${index}`, title }));
    const idToKey = new Map(batch.map(([key], index) => [`i${index}`, key]));
    attempted += batch.length;

    try {
      if (logger) {
        logger(`DeepSeek batch ${Math.floor(start / batchSize) + 1}: polishing ${batch.length} item(s)...`);
      }
      const parsed = await deepseekJson({
        apiKey,
        model,
        user: buildDescriptionPrompt(items),
        maxTokens,
        timeoutMs,
        fetchImpl,
      });
      const returned = Array.isArray(parsed?.items) ? parsed.items : [];
      for (const item of returned) {
        const key = idToKey.get(String(item?.id ?? ''));
        const description = cleanAiDescription(item?.description);
        if (key && description) {
          cache[key] = description;
          cacheDirty = true;
        }
      }
    } catch (error) {
      errorMessage = error?.message || String(error);
      if (logger) {
        logger(`DeepSeek batch failed (${errorMessage}); keeping heuristic descriptions.`);
      }
      break;
    }
  }

  if (cacheDirty) {
    await saveCache(cachePath, cache);
  }

  let applied = 0;
  let cached = 0;
  const polishedRows = rows.map((row) => {
    const fullTitle = String(row.item_description || row.title || '').replace(/\s+/g, ' ').trim();
    if (!fullTitle || fullTitle.length <= MAX_DESCRIPTION_LENGTH) {
      return row;
    }
    const key = descriptionCacheKey(fullTitle);
    const aiDescription = cleanAiDescription(cache[key]);
    if (!aiDescription) {
      return row;
    }
    applied += 1;
    if (initiallyCachedKeys.has(key)) {
      cached += 1;
    }
    return {
      ...row,
      short_description: aiDescription,
      description_source: 'deepseek',
    };
  });

  return {
    rows: polishedRows,
    applied,
    cached,
    attempted,
    error: errorMessage,
  };
}
