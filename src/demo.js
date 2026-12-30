#!/usr/bin/env node
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
  dedupeRowsByLot,
  toCsv,
  verifyDailyRows,
} from './auction.js';
import { startFixtureServer } from './fixture-server.js';
import { collectAuctionRows } from './scraper.js';
import {
  defaultDailyCutoff,
  formatBoiseDateKey,
  formatBoiseDateTime,
  parseCloseIn,
  parseClosingTime,
} from './time.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT_DIR = path.join(PROJECT_ROOT, 'output');
const SAMPLE_ROW_LIMIT = 12;
const REVIEW_NOTE_LIMIT = 5;

function usage() {
  return `Usage: npm run demo -- [options]

Options:
  --close-in <duration>   Cutoff relative to now. Examples: 90s, 5m, 1h
  --closing <datetime>    Explicit cutoff: Boise local "YYYY-MM-DD HH:mm" or ISO 8601
  --out-dir <dir>         Directory for the daily CSV (default: output/)
  --out <file>            Explicit CSV path (skips daily date-stamped naming)
  --print-all             Print all rows instead of the sample report
  -h, --help              Show this help

Default cutoff: 10:00 p.m. Boise time today.
Daily CSV naming: output/auction-close-YYYY-MM-DD.csv (Boise date of the cutoff).

Examples:
  npm run demo
  npm run demo -- --close-in 5m
  npm run demo -- --closing "2026-12-26 22:00"
  npm run demo -- --closing "2026-12-27T05:00:00Z" --out-dir output
`;
}

function parseArgs(argv) {
  const options = {
    closeIn: null,
    closing: null,
    outDir: null,
    out: null,
    printAll: false,
    help: false,
  };

  const valueOptions = new Set(['--close-in', '--closing', '--out-dir', '--out']);

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    if (arg === '--print-all') {
      options.printAll = true;
      continue;
    }

    if (valueOptions.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}.`);
      }
      index += 1;

      if (arg === '--close-in') {
        options.closeIn = value;
      } else if (arg === '--closing') {
        options.closing = value;
      } else if (arg === '--out-dir') {
        options.outDir = path.resolve(process.cwd(), value);
      } else {
        options.out = path.resolve(process.cwd(), value);
      }
      continue;
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  if (options.closeIn !== null && options.closing !== null) {
    throw new Error('Use either --close-in or --closing, not both.');
  }

  if (options.outDir !== null && options.out !== null) {
    throw new Error('Use either --out-dir or --out, not both.');
  }

  return options;
}

async function writeCsvFile(filePath, csv) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;

  try {
    await writeFile(tempPath, csv, 'utf8');
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

function describeVerificationFailure(verification) {
  const problems = [];

  if (verification.blankLots > 0) {
    problems.push(`${verification.blankLots} row(s) have a blank lot number`);
  }
  if (verification.duplicateLots.length > 0) {
    problems.push(`duplicate lots: ${verification.duplicateLots.join(', ')}`);
  }
  if (verification.missingLots.length > 0) {
    problems.push(`missing lots: ${verification.missingLots.join(', ')}`);
  }
  if (verification.unexpectedLots.length > 0) {
    problems.push(`unexpected lots: ${verification.unexpectedLots.join(', ')}`);
  }
  if (verification.invalidStatuses.length > 0) {
    problems.push(`invalid statuses: ${verification.invalidStatuses.join(', ')}`);
  }
  if (verification.statusShapeErrors.length > 0) {
    problems.push(...verification.statusShapeErrors);
  }

  return problems.join('; ') || 'unknown verification failure';
}

function selectSampleRows(rows, limit = SAMPLE_ROW_LIMIT) {
  const selected = [];
  const selectedUrls = new Set();

  const add = (row) => {
    if (!row || selected.length >= limit || selectedUrls.has(row.post_url)) {
      return;
    }
    selected.push(row);
    selectedUrls.add(row.post_url);
  };

  const scenarioOrder = [
    'standard',
    'out-of-order',
    'at-closing',
    'after-closing',
    'no-comments',
    'late-only',
    'missing-timestamp',
    'failed-load',
  ];

  for (const scenario of scenarioOrder) {
    add(rows.find((row) => row.demoScenario === scenario));
  }

  for (const status of [STATUS_OK, STATUS_NO_COMMENTS, STATUS_COULD_NOT_READ, STATUS_NEEDS_REVIEW]) {
    add(rows.find((row) => row.status === status));
  }

  for (const row of rows) {
    if (selected.length >= limit) {
      break;
    }
    add(row);
  }

  selected.sort((left, right) => {
    const numeric = Number(left.lot_number) - Number(right.lot_number);
    return numeric !== 0 && Number.isFinite(numeric)
      ? numeric
      : String(left.lot_number).localeCompare(String(right.lot_number));
  });

  return selected;
}

function selectReviewNotes(reviewRows, limit = REVIEW_NOTE_LIMIT) {
  const selected = [];

  for (const status of [STATUS_COULD_NOT_READ, STATUS_NEEDS_REVIEW]) {
    const row = reviewRows.find((candidate) => candidate.status === status);
    if (row) {
      selected.push(row);
    }
  }

  for (const row of reviewRows) {
    if (selected.length >= limit) {
      break;
    }
    if (!selected.includes(row)) {
      selected.push(row);
    }
  }

  selected.sort((left, right) => Number(left.lot_number) - Number(right.lot_number));
  return selected;
}

function formatScenarioCoverage(counts, duplicateCount) {
  const empty = counts['no-comments'] ?? 0;
  const lateOnly = counts['late-only'] ?? 0;

  return [
    `${counts.standard ?? 0} standard`,
    `${counts['out-of-order'] ?? 0} out-of-order comments`,
    `${counts['at-closing'] ?? 0} at-closing comments`,
    `${counts['after-closing'] ?? 0} after-closing comments`,
    `${empty + lateOnly} no-comment lots (${empty} empty, ${lateOnly} late-only)`,
    `${counts['missing-timestamp'] ?? 0} missing timestamps`,
    `${counts['failed-load'] ?? 0} failed loads`,
    `${duplicateCount} duplicate posts`,
  ].join(', ');
}

async function main() {
  const runStarted = performance.now();

  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}\n`);
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    process.stdout.write(usage());
    return;
  }

  let closingAt;
  try {
    const now = new Date();
    closingAt =
      options.closing !== null
        ? parseClosingTime(options.closing)
        : options.closeIn !== null
          ? parseCloseIn(options.closeIn, now)
          : defaultDailyCutoff(now);
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  const reportDate = formatBoiseDateKey(closingAt);
  const outputPath =
    options.out ??
    path.join(options.outDir ?? DEFAULT_OUT_DIR, `auction-close-${reportDate}.csv`);

  const fixture = await startFixtureServer({ closingAt });
  const targets = fixture.posts.map((post) => ({
    url: `${fixture.baseUrl}/posts/${encodeURIComponent(post.slug)}`,
    lotNumber: post.lotNumber,
    title: post.title,
  }));
  const scenarioByUrl = new Map(
    targets.map((target, index) => [target.url, fixture.posts[index].scenario]),
  );

  let rawRows;
  let dailyRows;
  let duplicates;
  let verification;
  let scenarioCounts;
  let csv;
  let browser;

  try {
    browser = await chromium.launch({ headless: true });
    rawRows = await collectAuctionRows({ browser, urls: targets, closingAt });

    for (const row of rawRows) {
      row.demoScenario = scenarioByUrl.get(row.post_url);
    }

    const deduped = dedupeRowsByLot(rawRows);
    dailyRows = deduped.rows;
    duplicates = deduped.duplicates;

    scenarioCounts = {};
    for (const post of fixture.posts) {
      if (!post.isDuplicate) {
        scenarioCounts[post.scenario] = (scenarioCounts[post.scenario] ?? 0) + 1;
      }
    }

    const expectedLotKeys = fixture.posts
      .filter((post) => !post.isDuplicate)
      .map((post) => post.lotNumber);

    verification = verifyDailyRows(dailyRows, { expectedLotKeys });
    const demoStatusesPresent = [STATUS_NO_COMMENTS, STATUS_COULD_NOT_READ, STATUS_NEEDS_REVIEW].every(
      (status) => verification.statusCounts[status] > 0,
    );

    if (!verification.ok) {
      throw new Error(`Daily CSV verification failed: ${describeVerificationFailure(verification)}`);
    }
    if (!demoStatusesPresent) {
      throw new Error('Daily CSV verification failed: demo status categories are not all represented.');
    }

    csv = toCsv(dailyRows);
    await writeCsvFile(outputPath, csv);
  } finally {
    try {
      if (browser) {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  }

  const elapsedSeconds = ((performance.now() - runStarted) / 1000).toFixed(2);
  const sampleRows = selectSampleRows(dailyRows);
  const reviewRows = dailyRows.filter((row) => row.reviewReason);
  const shownReviewRows = selectReviewNotes(reviewRows);

  console.log(`Closing time (Boise): ${formatBoiseDateTime(closingAt)}`);
  console.log(`Report date (Boise): ${reportDate}`);
  console.log(
    `Demo posts: ${fixture.posts.length} fake auction posts (${verification.expectedLotCount} unique lots, ${duplicates.length} duplicate posts skipped) at ${fixture.baseUrl}`,
  );
  console.log(`Scenario coverage: ${formatScenarioCoverage(scenarioCounts, duplicates.length)}`);
  console.log(
    `Verification: PASS - ${verification.uniqueLotCount}/${verification.expectedLotCount} unique lots appear exactly once`,
  );
  console.log(
    `Status counts (kept separate): ${STATUS_OK} ${verification.statusCounts[STATUS_OK]} | ${STATUS_NO_COMMENTS} ${verification.statusCounts[STATUS_NO_COMMENTS]} | ${STATUS_COULD_NOT_READ} ${verification.statusCounts[STATUS_COULD_NOT_READ]} | ${STATUS_NEEDS_REVIEW} ${verification.statusCounts[STATUS_NEEDS_REVIEW]}`,
  );
  console.log('');

  if (options.printAll) {
    console.log(`Daily CSV (${dailyRows.length} rows):`);
    process.stdout.write(csv);
  } else {
    console.log(`Sample report (${sampleRows.length} of ${dailyRows.length} rows from the daily CSV):`);
    process.stdout.write(toCsv(sampleRows));
  }

  if (reviewRows.length > 0) {
    console.log(
      reviewRows.length > shownReviewRows.length
        ? `\nReview notes (${shownReviewRows.length} of ${reviewRows.length}):`
        : '\nReview notes:',
    );
    for (const row of shownReviewRows) {
      console.log(`- ${row.title || row.post_url}: ${row.reviewReason}`);
    }
  }

  console.log('');
  console.log(`Daily CSV saved to: ${outputPath}`);
  console.log(`Run time: ${elapsedSeconds}s`);
}

main().catch((error) => {
  console.error(`Error: ${error?.stack || error?.message || error}`);
  process.exitCode = 1;
});
