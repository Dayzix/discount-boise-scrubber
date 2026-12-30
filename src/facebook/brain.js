import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getBoiseParts } from '../time.js';
import { DEFAULT_DEEPSEEK_MODEL, deepseekJson } from '../deepseek.js';
import { PRIVATE_DIR, resolveDefaultOutputDir } from './paths.js';

const BRAIN_PROMPT_VERSION = 'v1';
const BRAIN_MAX_TOKENS = 6_000;
const BRAIN_TIMEOUT_MS = 120_000;
const SYSTEM_PROMPT =
  'You are the brain of Discount Boise Scrubber, a local assistant for a Facebook auction-close workflow. ' +
  'Use only the JSON facts provided. Never invent lots, winners, bids, times, or missing data. ' +
  'Be concise, practical, and honest about uncertainty. Output valid JSON only.';

export function defaultAuctionDateKey(now = new Date()) {
  const parts = getBoiseParts(now);
  let year = parts.year;
  let month = parts.month;
  let day = parts.day;
  if (parts.hour < 5) {
    const previous = new Date(Date.UTC(year, month - 1, day) - 24 * 60 * 60 * 1000);
    year = previous.getUTCFullYear();
    month = previous.getUTCMonth() + 1;
    day = previous.getUTCDate();
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const source = String(text ?? '');
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseAuctionSheetCsv(text) {
  const rows = parseCsv(text);
  const dataRows = [];
  for (const row of rows.slice(2)) {
    const lot = (row[0] || '').trim();
    if (!lot) {
      break;
    }
    if (/^\d+\s+(no bids|needs review|sold)$/i.test(lot) || /total bids$/i.test(lot)) {
      continue;
    }
    if (row.length < 4) {
      continue;
    }
    dataRows.push({
      lot,
      bid: (row[1] || '').trim(),
      winner: (row[2] || '').trim(),
      description: (row[3] || '').trim(),
    });
  }
  return dataRows;
}

function bidNumber(bid) {
  const value = Number(String(bid || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(value) ? value : 0;
}

export function summarizeSheetRows(sheetRows) {
  let sold = 0;
  let noBids = 0;
  let needsReview = 0;
  let couldntRead = 0;
  let totalBids = 0;
  const sales = [];
  const reviewItems = [];
  const noBidLots = [];

  for (const row of sheetRows) {
    if (row.winner === '') {
      noBids += 1;
      noBidLots.push({ lot: row.lot, description: row.description });
    } else if (row.winner === 'Needs review.') {
      needsReview += 1;
      reviewItems.push({ lot: row.lot, description: row.description, kind: 'Needs review.' });
    } else if (row.winner === 'Couldn’t read.') {
      couldntRead += 1;
      reviewItems.push({ lot: row.lot, description: row.description, kind: 'Couldn’t read.' });
    } else {
      sold += 1;
      const value = bidNumber(row.bid);
      totalBids += value;
      sales.push({ lot: row.lot, description: row.description, bid: value, winner: row.winner });
    }
  }

  sales.sort((left, right) => right.bid - left.bid);
  totalBids = Math.round(totalBids * 100) / 100;

  return {
    totalLots: sheetRows.length,
    sold,
    noBids,
    needsReview,
    couldntRead,
    totalBids,
    averageBid: sold > 0 ? Math.round((totalBids / sold) * 100) / 100 : 0,
    topSales: sales.slice(0, 5),
    reviewItems,
    noBidLots: noBidLots.slice(0, 12),
  };
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export async function loadBrainContext({
  date,
  reportsDir = null,
  stateDir = PRIVATE_DIR,
} = {}) {
  const day = date || defaultAuctionDateKey();
  const folder = reportsDir ?? path.join(resolveDefaultOutputDir(), day);
  const reportPath = path.join(folder, `facebook-nightly-${day}-run-report.json`);
  const sheetPath = path.join(folder, `facebook-auction-sheet-${day}.csv`);
  const testResult = await readJsonIfExists(path.join(stateDir, 'facebook-test-latest.json'));
  const passMarker = await readJsonIfExists(path.join(stateDir, 'facebook-test-pass.json'));

  const runReport = await readJsonIfExists(reportPath);
  let sheetRows = [];
  let sheetError = '';
  try {
    sheetRows = parseAuctionSheetCsv(await readFile(sheetPath, 'utf8'));
  } catch {
    sheetError = 'sheet CSV not found';
  }
  const stats = summarizeSheetRows(sheetRows);
  const reasonsByLot = new Map();
  for (const item of [...(runReport?.needsReviewPosts || []), ...(runReport?.unreadablePosts || [])]) {
    if (item?.lot_number) {
      reasonsByLot.set(String(item.lot_number), item.reason || '');
    }
  }
  const reviewItems = stats.reviewItems.map((item) => ({
    ...item,
    reason: reasonsByLot.get(item.lot) || '',
  }));

  return {
    date: day,
    reportsFolder: folder,
    hasData: Boolean(runReport) && sheetRows.length > 0,
    hasReport: Boolean(runReport),
    hasSheet: sheetRows.length > 0,
    sheetError,
    report: runReport
      ? {
          ok: runReport.ok,
          mode: runReport.mode,
          validationGate: runReport.validationGate,
          expectedPosts: runReport.expectedPosts,
          requestedPosts: runReport.requestedPosts,
          discoveryShortfall: runReport.discoveryShortfall,
          missingLots: runReport.missingLots || [],
          unexpectedLots: runReport.unexpectedLots || [],
          loginProblem: runReport.loginProblem,
          discovery: runReport.discovery,
          runTimeSeconds: runReport.runTimeSeconds,
          generatedAt: runReport.generatedAt,
        }
      : null,
    stats: {
      totalLots: stats.totalLots,
      sold: stats.sold,
      noBids: stats.noBids,
      needsReview: stats.needsReview,
      couldntRead: stats.couldntRead,
      totalBids: stats.totalBids,
      averageBid: stats.averageBid,
      topSales: stats.topSales,
      reviewItems,
      noBidLots: stats.noBidLots,
    },
    verification: {
      passMarkerValid: Boolean(passMarker?.passed === true && passMarker?.busyThreadVerified === true),
      testPostCount: testResult?.post_count ?? null,
    },
  };
}

function money(value) {
  const rounded = Math.round(Number(value || 0) * 100) / 100;
  return `$${Number.isInteger(rounded) ? rounded.toLocaleString('en-US') : rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function buildLocalBriefing(context) {
  const date = context.date;
  const stats = context.stats;
  if (!context.hasData) {
    return {
      headline: `No full report yet for ${date}`,
      mood: 'warning',
      summary: context.hasReport
        ? `A run report exists for ${date}, but the auction sheet could not be read (${context.sheetError || 'sheet missing'}).`
        : `There is no full auction-night report for ${date} yet. Run "Test 20 Posts" first, then "Run Full Auction Night" when ready.`,
      insights: [
        'The dashboard and DeepSeek briefing update automatically after a full run.',
        'Reports are saved in date folders under Documents (or Downloads if that folder exists).',
      ],
      reviewActions: [],
      nextSteps: [
        'Confirm the auction date and sign in if needed.',
        'Run "Test 20 Posts" to check the reader.',
        'Run "Full Auction Night" after the auctions close.',
      ],
      source: 'local-fallback',
    };
  }

  const missing = context.report?.missingLots || [];
  const reviewCount = stats.needsReview + stats.couldntRead;
  const mood = reviewCount > 0 || missing.length > 0 || context.report?.ok === false ? 'warning' : 'good';
  const top = stats.topSales.slice(0, 3).map((sale) => `${sale.lot} (${money(sale.bid)})`).join(', ');

  return {
    headline: `${stats.sold} sold · ${money(stats.totalBids)} in winning bids`,
    mood,
    summary:
      `${date}: ${stats.totalLots} lots in the sheet — ${stats.sold} sold, ${stats.noBids} with no bids, ` +
      `${stats.needsReview} needing review and ${stats.couldntRead} unreadable. ` +
      `Winning bids total ${money(stats.totalBids)} with an average of ${money(stats.averageBid)} per sold lot.`,
    insights: [
      top ? `Top sales: ${top}.` : 'No sold lots with readable bids were recorded.',
      missing.length > 0 ? `Missing lots: ${missing.join(', ')}.` : 'No lots are missing from the report.',
      context.report?.validationGate === 'overridden'
        ? 'This run bypassed the validation gate (--allow-unvalidated).'
        : 'This run passed through the normal validation gate.',
      context.report?.runTimeSeconds
        ? `Run time was ${Math.round(context.report.runTimeSeconds)} seconds.`
        : 'No run-time value was recorded.',
    ],
    reviewActions: stats.reviewItems.map((item) => ({
      lot: item.lot,
      action: `Open ${item.lot} on Facebook and verify the closing time, comment loading, and bid text.`,
      why: item.reason || `Marked ${item.kind}`,
    })),
    nextSteps:
      reviewCount > 0
        ? [
            'Review the flagged lots listed in the report.',
            'Open the sheet folder and check the highlighted rows.',
            'Rerun the affected post if the issue was transient.',
          ]
        : ['Open the sheet folder for the final spreadsheet.', 'Keep the dated report for your records.'],
    source: 'local-fallback',
  };
}

function contextForPrompt(context) {
  return {
    date: context.date,
    hasData: context.hasData,
    report: context.report,
    stats: context.stats,
    verification: context.verification,
  };
}

function signatureFor(context, model) {
  return createHash('sha256')
    .update(`${BRAIN_PROMPT_VERSION}|${model}|${JSON.stringify(contextForPrompt(context))}`)
    .digest('hex');
}

function cleanString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function cleanStringList(value, max = 6) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => cleanString(item))
    .filter(Boolean)
    .slice(0, max);
}

function cleanReviewActions(value, fallbackActions) {
  if (!Array.isArray(value) || value.length === 0) {
    return fallbackActions;
  }
  const cleaned = value
    .map((item) => ({
      lot: cleanString(item?.lot),
      action: cleanString(item?.action),
      why: cleanString(item?.why),
    }))
    .filter((item) => item.lot && item.action)
    .slice(0, 15);
  return cleaned.length > 0 ? cleaned : fallbackActions;
}

function briefingPrompt(context) {
  return [
    'Create a concise daily briefing for the auction-close sheet described by the JSON facts below.',
    'Rules: use only these facts; do not invent winners, bids, closing times, or lots; mention missing data plainly.',
    'Return JSON only in this exact shape:',
    '{"headline":"short title","mood":"good|warning|critical","summary":"2-3 sentences","insights":["..."],"reviewActions":[{"lot":"...","action":"...","why":"..."}],"nextSteps":["..."]}',
    `Facts JSON: ${JSON.stringify(contextForPrompt(context))}`,
  ].join('\n');
}

function answerPrompt(context, question) {
  return [
    'Answer the user question using only the auction-close facts below.',
    'If the facts do not contain the answer, say so plainly and suggest what data or run is needed.',
    'Return JSON only in this exact shape:',
    '{"answer":"clear direct answer","keyPoints":["..."],"suggestedActions":["..."]}',
    `Facts JSON: ${JSON.stringify(contextForPrompt(context))}`,
    `Question: ${question}`,
  ].join('\n');
}

async function writeBrainCache(cachePath, payload) {
  await mkdir(path.dirname(cachePath), { recursive: true, mode: 0o700 });
  const temporaryPath = `${cachePath}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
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

export async function generateBriefing({
  date,
  apiKey,
  model = DEFAULT_DEEPSEEK_MODEL,
  refresh = false,
  reportsDir = null,
  stateDir = PRIVATE_DIR,
  fetchImpl = fetch,
} = {}) {
  const context = await loadBrainContext({ date, reportsDir, stateDir });
  const local = buildLocalBriefing(context);
  const signature = signatureFor(context, model);
  const cachePath = path.join(stateDir, `deepseek-brain-${context.date}.json`);

  if (!refresh && existsSync(cachePath)) {
    const cached = await readJsonIfExists(cachePath);
    if (cached?.signature === signature && cached?.result) {
      return { ...cached.result, cached: true };
    }
  }

  const base = {
    date: context.date,
    model,
    stats: context.stats,
    report: context.report,
    verification: context.verification,
    generatedAt: new Date().toISOString(),
    cached: false,
  };

  let result = { ...local, ...base };

  if (apiKey && context.hasData) {
    try {
      const parsed = await deepseekJson({
        apiKey,
        model,
        system: SYSTEM_PROMPT,
        user: briefingPrompt(context),
        maxTokens: BRAIN_MAX_TOKENS,
        timeoutMs: BRAIN_TIMEOUT_MS,
        fetchImpl,
      });
      result = {
        ...base,
        headline: cleanString(parsed?.headline, local.headline),
        mood: ['good', 'warning', 'critical'].includes(parsed?.mood) ? parsed.mood : local.mood,
        summary: cleanString(parsed?.summary, local.summary),
        insights: cleanStringList(parsed?.insights).length > 0 ? cleanStringList(parsed.insights) : local.insights,
        reviewActions: cleanReviewActions(parsed?.reviewActions, local.reviewActions),
        nextSteps: cleanStringList(parsed?.nextSteps).length > 0 ? cleanStringList(parsed.nextSteps) : local.nextSteps,
        source: 'deepseek',
        error: null,
      };
      await writeBrainCache(cachePath, { signature, result }).catch(() => {});
    } catch (error) {
      result = {
        ...result,
        source: 'local-fallback',
        error: error?.message || String(error),
      };
    }
  }

  return result;
}

function localAnswer(context, question) {
  const stats = context.stats;
  if (!context.hasData) {
    return {
      answer: `There is no full auction-night report for ${context.date} yet, so I can't answer "${question}" from the sheet.`,
      keyPoints: [
        `Reports are expected in ${context.reportsFolder}.`,
        'Run "Test 20 Posts" or "Run Full Auction Night" first.',
      ],
      suggestedActions: ['Run a full auction-night pass for this date.'],
    };
  }
  return {
    answer:
      `DeepSeek is not available right now, so here is the local summary for ${context.date}: ` +
      `${stats.sold} sold, ${stats.noBids} no bids, ${stats.needsReview} needs review, ${stats.couldntRead} unreadable, ` +
      `winning bids total ${money(stats.totalBids)} across ${stats.totalLots} lots.`,
    keyPoints: [
      ...stats.topSales.slice(0, 3).map((sale) => `${sale.lot}: ${sale.winner} at ${money(sale.bid)} — ${sale.description}`),
      ...((context.report?.missingLots || []).length > 0
        ? [`Missing lots: ${context.report.missingLots.join(', ')}`]
        : []),
      ...stats.reviewItems.slice(0, 5).map((item) => `${item.lot}: ${item.reason || item.kind}`),
    ],
    suggestedActions: ['Open the full briefing or sheet for details.'],
  };
}

export async function answerQuestion({
  date,
  question,
  apiKey,
  model = DEFAULT_DEEPSEEK_MODEL,
  reportsDir = null,
  stateDir = PRIVATE_DIR,
  fetchImpl = fetch,
} = {}) {
  const cleanedQuestion = cleanString(question);
  const context = await loadBrainContext({ date, reportsDir, stateDir });
  const fallback = localAnswer(context, cleanedQuestion);
  const base = {
    date: context.date,
    model,
    generatedAt: new Date().toISOString(),
    cached: false,
  };

  if (!cleanedQuestion) {
    return {
      ...base,
      ...fallback,
      source: 'local-fallback',
      error: 'Question is empty.',
    };
  }

  if (!apiKey || !context.hasData) {
    return { ...base, ...fallback, source: 'local-fallback', error: null };
  }

  try {
    const parsed = await deepseekJson({
      apiKey,
      model,
      system: SYSTEM_PROMPT,
      user: answerPrompt(context, cleanedQuestion),
      maxTokens: BRAIN_MAX_TOKENS,
      timeoutMs: BRAIN_TIMEOUT_MS,
      fetchImpl,
    });
    return {
      ...base,
      answer: cleanString(parsed?.answer, fallback.answer),
      keyPoints: cleanStringList(parsed?.keyPoints).length > 0 ? cleanStringList(parsed.keyPoints) : fallback.keyPoints,
      suggestedActions:
        cleanStringList(parsed?.suggestedActions).length > 0
          ? cleanStringList(parsed.suggestedActions)
          : fallback.suggestedActions,
      source: 'deepseek',
      error: null,
    };
  } catch (error) {
    return {
      ...base,
      ...fallback,
      source: 'local-fallback',
      error: error?.message || String(error),
    };
  }
}
