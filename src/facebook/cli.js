#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
  dedupeRowsByLot,
  toCsv,
  verifyDailyRows,
} from '../auction.js';
import {
  defaultDailyCutoff,
  formatBoiseDateKey,
  formatBoiseDateTime,
  parseCloseIn,
  parseClosingTime,
} from '../time.js';
import { answerQuestion, defaultAuctionDateKey, generateBriefing } from './brain.js';
import { discoverAllAuctionPostsForDate } from './discover.js';
import { buildAuctionSheetXlsx, toAuctionSheetCsv } from '../auction-sheet.js';
import {
  DEFAULT_DEEPSEEK_MODEL,
  getDeepSeekApiKey,
  polishRowsWithDeepSeek,
} from '../deepseek.js';
import { readObservedFile, readPostManifest, writeObservedTemplate } from './manifest.js';
import {
  DATA_ROOT,
  DEFAULT_DISCOVERED_MANIFEST_PATH,
  DEFAULT_FACEBOOK_GROUP_URL,
  DEFAULT_NIGHTLY_MANIFEST_PATH,
  DEFAULT_TEST_MANIFEST_PATH,
  DEFAULT_TEST_OBSERVED_PATH,
  DEFAULT_TEST_OBSERVED_TEMPLATE_PATH,
  PRIVATE_DIR,
  PROJECT_ROOT,
  resolveDefaultOutputDir,
} from './paths.js';
import {
  FACEBOOK_HOME,
  FacebookLoginProblemError,
  detectFacebookLoginProblem,
  launchFacebookContext,
  launchLoginBrowser,
  resolveFacebookProfileDir,
} from './profile.js';
import {
  disableNightMode,
  enableNightMode,
  readNightModeStatus,
  repairNightModeIfNeeded,
} from './night-mode.js';
import {
  buildFacebookAuctionPreviewDocument,
  clearPendingPublishMarker,
  connectFacebookCloud,
  findLatestReportDate,
  getFacebookCloudStatus,
  publishFacebookAuctionWithRetry,
  publishScraperAlert,
  resolveReportOutDir,
  retryPendingFacebookUploads,
  SCRAPER_ALERT_KINDS,
  writePendingPublishMarker,
} from './cloud.js';
import { generateBotThoughts } from './bot-thoughts.js';
import { runFacebookBatch } from './reader.js';
import {
  clearPassMarker,
  compareTestResults,
  isPassMarkerValid,
  readPassMarker,
  summarizeFacebookRows,
  toComparisonCsv,
  toTestReportCsv,
  writePassMarker,
} from './verification.js';

const MAIN_USAGE = `Usage: node src/facebook/cli.js <command> [options]

Commands:
  login     Open the dedicated local Chromium profile for you to sign in manually
  logout    Clear the local dedicated profile and validation state to switch accounts
  discover  Scroll the group feed and build an auction-post manifest automatically
  test      Read-only test on 10 real auction posts (manual manifest or --auto)
  check     Compare the test run with your Facebook observations and gate nightly
  nightly   Read all auction lots and write the nightly CSV + missing-post/login report
           (manual manifest or --auto; manual run takes ~30 minutes). When connected,
           it also uploads the sheet to the iPhone app after the run.
  connect   Connect this Mac to the iPhone app (register/approve a Scrubber device once)
  publish   Upload an existing nightly report + sheet to the iPhone app
  preview   Write a local Firestore-shaped JSON file for the iPhone QA Bids preview
  nightmode Enable/disable/status the optional daily 11:05 PM LaunchAgent (JSON)
  brain     Ask DeepSeek for a daily briefing or a question about a dated report (JSON)
  auth      Check whether the local Facebook profile is signed in (JSON)

Run "npm run fb:<command> -- --help" for command options.
`;

const DISCOVER_USAGE = `Usage: npm run fb:discover -- [options]

Options:
  --group <url>             Facebook group URL (default: the configured Discount Boise Auctions group)
  --search <query>          Group search query override (default for past dates:
                            per-closing-wave searches; live feed is used for today)
  --feed                    Scan the main group feed even for a past date (slower;
                            overrides search-based discovery)
  --closing <datetime>      Auction-date filter (Boise local "YYYY-MM-DD 22:00" or ISO 8601)
  --close-in <duration>     Auction-date filter relative to now
  --max-posts <n>           Stop after this many auction posts (default: 300)
  --max-scrolls <n>         Maximum feed scrolls (default: 320)
  --scroll-step-px <px>     Pixels per scroll (default: 1400; keep <= 1900)
  --scroll-pause-ms <ms>    Wait after each scroll, with jitter (default: 1800)
  --profile-dir <dir>       Dedicated profile directory (default: .private/facebook-profile)
  --out <file>              Manifest output (default: imports/facebook-posts-discovered.jsonl)
  --headed                  Show the browser window (default: headless)
  -h, --help                Show this help

Read-only: opens the group feed, scrolls, expands truncated "See more" captions, and
collects auction posts whose stated closing date matches the Boise auction date. Each
entry records the photo-viewer URL, lot number, and closing time when available.
`;

const LOGIN_USAGE = `Usage: npm run fb:login -- [options]

Options:
  --url <url>             Page to open after launching (default: https://www.facebook.com/)
  --profile-dir <dir>     Dedicated profile directory (default: .private/facebook-profile)
  -h, --help              Show this help

Opens the bundled Chromium directly (not through Playwright automation/CDP) using the
same dedicated profile, so captcha mouse input works normally. Sign in yourself, resolve
any checkpoint yourself, then quit Chromium (Cmd+Q) or close all windows. The profile stays
on this Mac and is gitignored. No password is read or logged.
`;

const LOGOUT_USAGE = `Usage: npm run fb:logout -- [options]

Options:
  --profile-dir <dir>     Dedicated profile directory (default: .private/facebook-profile)
  --state-dir <dir>       Local state folder (default: .private)
  -h, --help              Show this help

Clears the local dedicated Facebook profile plus the local test result/pass gate so you
can sign in with a different account. It does not change anything on Facebook itself.
Close any Chromium window using the profile first. Existing CSVs in output/ and manifests
in imports/ are kept.
`;

const BRAIN_USAGE = `Usage: npm run fb:brain -- [options]

Options:
  --date <YYYY-MM-DD>       Auction date to analyze (default: today, or yesterday before 5am Boise)
  --question <text>         Ask a specific question instead of generating the daily briefing
  --ai-model <name>         DeepSeek model (default: deepseek-flash)
  --refresh                 Ignore the cached briefing and ask DeepSeek again
  -h, --help                Show this help

Reads the dated nightly report + auction sheet locally, sends only compact facts to
DeepSeek, and prints JSON for the Mac app. Falls back to a local briefing if the API or
key is unavailable. Never changes winners, bids, cutoffs, or statuses.
`;

const TEST_USAGE = `Usage: npm run fb:test -- [options]

Options:
  --auto                    Discover auction posts from the group feed automatically
  --posts <n>               Number of posts to test (default: 20 with --auto, 10 for a manual manifest)
  --group <url>             Group URL for --auto (default: the configured Discount Boise Auctions group)
  --search <query>          Group search query override for --auto (past dates default to
                            per-closing-wave searches; today uses the live feed)
  --feed                    Force a full group-feed scan for --auto (recommended for
                            post-midnight catch-up; more complete than search waves)
  --manifest <file>         Manifest (JSONL); default: imports/facebook-test-10.jsonl
  --closing <datetime>      Run cutoff / auction-date filter (Boise local "YYYY-MM-DD 22:00" or ISO 8601)
  --close-in <duration>     Cutoff relative to now (e.g. 5m)
  --profile-dir <dir>       Dedicated profile directory (default: .private/facebook-profile)
  --state-dir <dir>         Local state folder (default: .private)
  --out-dir <dir>           Output folder (default: ~/Downloads/Discount Boise Scrubbed/<YYYY-MM-DD>)
  --observed-template <f>   Observed template path (default: imports/observed-10.template.jsonl)
  --delay-ms <ms>           Base delay between posts, jittered +/-25% (default: 3000)
  --no-ai                   Disable DeepSeek description polishing (enabled by default when
                            Keychain "DiscountBoiseDeepSeek" or DEEPSEEK_API_KEY exists)
  --ai                      Explicitly enable DeepSeek polishing (default; kept for compatibility)
  --ai-model <name>         DeepSeek model (default: deepseek-flash; e.g. deepseek-v4-pro)
  --max-expansions <n>      Maximum "view more comments/replies" clicks per post (default: 80)
  --scroll-pause-ms <ms>    Wait after each discovery scroll, jittered (default: 1800)
  --scroll-step-px <px>     Pixels per discovery scroll (default: 1400; keep <= 1900)
  --max-scrolls <n>         Maximum discovery scrolls (default: 320)
  --headed                  Show the browser window (default: headless)
  -h, --help                Show this help

With --auto, the group feed is scanned for auction posts closing on the Boise date of
--closing (default: today), the first N (default 20) are saved to --manifest, then read
one at a time with a gentle jittered delay. Per-post closing times stated in each post
override the run cutoff. The reader is read-only and prints auction number, item
description, last commenter, comment time, cutoff, and status for every post.
`;

const CHECK_USAGE = `Usage: npm run fb:check -- [options]

Options:
  --observed <file>         Filled observations JSONL; default: imports/observed-10.jsonl
  --manifest <file>         The same test manifest; default: imports/facebook-test-10.jsonl
  --state-dir <dir>         Local state folder (default: .private)
  --out-dir <dir>           Output folder (default: ~/Downloads/Discount Boise Scrubbed/<YYYY-MM-DD>)
  -h, --help                Show this help

Every post from the test run must match title, lot number, and last pre-cutoff commenter
(or an observed "no comments" result). At least one matched post must contain comments on
both sides of its cutoff (flagged busy_both_sides entries are preferred when present).
The number of posts comes from the latest fb:test result (auto defaults to 20).
A pass writes the local gate file used by fb:nightly.
`;

const NIGHTLY_USAGE = `Usage: npm run fb:nightly -- [options]

Options:
  --auto                    Discover auction posts from the group feed (no manifest needed)
  --allow-unvalidated       Manual override: run without a passed validation-test marker
  --group <url>             Group URL for --auto (default: the configured Discount Boise Auctions group)
  --search <query>          Group search query override for --auto (past dates default to
                            per-closing-wave searches; today uses the live feed)
  --feed                    Force a full group-feed scan for --auto (recommended for
                            post-midnight catch-up; more complete than search waves)
  --manifest <file>         Manifest JSONL; default: imports/facebook-posts-300.jsonl
                            (rewritten with discovered posts when --auto is used)
  --expected-posts <n>      Expected lots for --auto reporting (default: 300; use 0 to
                            accept all discovered lots without a shortfall, e.g. for a past day)
  --max-posts <n>           Discovery cap for --auto (default: --expected-posts; 1000 when 0)
  --closing <datetime>      Run cutoff / auction-date filter (Boise local "YYYY-MM-DD 22:00" or ISO 8601)
  --close-in <duration>     Cutoff relative to now (e.g. 5m)
  --profile-dir <dir>       Dedicated profile directory (default: .private/facebook-profile)
  --state-dir <dir>         Local state folder (default: .private)
  --out-dir <dir>           Output folder (default: ~/Downloads/Discount Boise Scrubbed/<YYYY-MM-DD>)
  --delay-ms <ms>           Base delay between posts, jittered +/-25% (default: 3000)
  --no-ai                   Disable DeepSeek description polishing (enabled by default when
                            Keychain "DiscountBoiseDeepSeek" or DEEPSEEK_API_KEY exists)
  --ai                      Explicitly enable DeepSeek polishing (default; kept for compatibility)
  --ai-model <name>         DeepSeek model (default: deepseek-flash; e.g. deepseek-v4-pro)
  --max-expansions <n>      Maximum "view more comments/replies" clicks per post (default: 80)
  --scroll-pause-ms <ms>    Wait after each discovery scroll, jittered (default: 1800)
  --scroll-step-px <px>     Pixels per discovery scroll (default: 1400; keep <= 1900)
  --max-scrolls <n>         Maximum discovery scrolls (default: 320)
  --recheck-passes <n>      Automatic recheck passes for Needs review / Couldn't read rows
                            at the end of the run (default: 2; 0 disables)
  --no-publish              Skip uploading the finished sheet to the iPhone app
  --headed                  Show the browser window (default: headless)
  -h, --help                Show this help

Refuses to run until the Facebook validation test (10+ posts, auto defaults to 20) has
passed fb:check. With --auto, scrolls
the group feed, discovers auction posts closing on the Boise date of --closing, saves the
manifest, then reads every discovered post using its stated closing time. Writes
output/facebook-auction-close-YYYY-MM-DD.csv and a run report listing missing lots,
discovery shortfall, unreadable posts, review rows, and any login problem. This command does not install a schedule. Use the Mac app's Night Mode toggle
(or "fb:nightmode --enable") to install the optional daily 11:05 PM LaunchAgent.
`;

const NIGHT_MODE_USAGE = `Usage: npm run fb:nightmode -- [options]

Options:
  --enable                  Install and load the daily 11:05 PM LaunchAgent
  --disable                 Unload and remove the LaunchAgent
  --status                  Print current status JSON (default)
  --repair                  Reinstall the agent if it points at a different app path
  --project-mode            Folder-only mode: LaunchAgent runs src/facebook/nightly-daemon.js
                            with this Node runtime (no Mac app build needed); --enable also
                            registers this Mac for the iPhone app automatically
  --executable-path <path>  App binary (or Node runtime in --project-mode) the agent launches
  --data-dir <dir>          App data directory
  --browsers-path <dir>     Bundled Playwright Chromium directory
  --home <dir>              Home directory override (for testing)
  --launch-agents-dir <dir> LaunchAgents directory override (for testing)
  --logs-dir <dir>          Night-mode logs directory override (for testing)
  -h, --help                Show this help

Prints JSON. The LaunchAgent runs the app's headless nightly mode daily at 11:05 PM
local time using --auto --expected-posts 0 --allow-unvalidated.
`;

const CONNECT_USAGE = `Usage: npm run fb:connect -- [options]

Connects this Mac to the Discount Boise Companion iPhone app as a dedicated,
revocable Scrubber device. On first use it registers a pending device and prints
an approval code; approve "Discount Boise Scrubber" as a Mac in Admin -> Devices
(the iPhone Admin tab or the Mac Admin app), then this command finishes.

Options:
  --status                  Print connection status JSON and exit
  --no-wait                 Register and print the approval code, then exit
  --reset                   Forget saved credentials and register a new device
  -h, --help                Show this help

The connection stores only a Firebase refresh token in the macOS Keychain
(service "DiscountBoiseScrubberFirebase"); no password is stored or printed.
The device can write the nightly Facebook auction sheet and is revocable in
Admin -> Devices like any other device.
`;

const PUBLISH_USAGE = `Usage: npm run fb:publish -- [options]

Uploads an existing nightly report + auction sheet (XLSX/CSV) to the iPhone app
collection facebookAuctions/<YYYY-MM-DD>. Nightly runs do this automatically
after writing the sheet when this Mac is connected (fb:connect).

Options:
  --date <YYYY-MM-DD>       Nightly report date (default: newest local report)
  --out-dir <dir>           Folder holding the night's files (default: auto-detect
                            App Support Reports, Documents or Downloads)
  -h, --help                Show this help

If the newest run is in App Support Reports and you want Documents, pass
--out-dir. Use --no-publish on fb:nightly to skip the automatic upload.
`;

const PREVIEW_USAGE = `Usage: npm run fb:preview -- [options]

Writes a local Firestore-shaped JSON document from a finished nightly report so
the iPhone simulator can show the Bids UI without Firebase, sign-in or a rules
deploy. Copy the file into the simulator app's Documents folder as
bids-preview.json and launch the app with -dayzixBidsPreview YES. This command
never talks to Firebase.

Options:
  --date <YYYY-MM-DD>       Nightly report date (default: newest local report)
  --out-dir <dir>           Folder holding the night's files (default: auto-detect)
  --out <file>              Output JSON path (default: bids-preview.json here)
  -h, --help                Show this help
`;

function parseArgs(argv, { values = [], flags = [] } = {}) {
  const parsed = { values: {}, flags: {} };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      parsed.flags.help = true;
      continue;
    }
    if (flags.includes(arg)) {
      parsed.flags[arg] = true;
      continue;
    }
    if (values.includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}.`);
      }
      parsed.values[arg] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  return parsed;
}

function resolvePath(value, fallback) {
  return value ? path.resolve(process.cwd(), value) : fallback;
}

function resolveCutoff(values) {
  if (values['--closing'] && values['--close-in']) {
    throw new Error('Use either --closing or --close-in, not both.');
  }
  const now = new Date();
  if (values['--closing']) {
    return parseClosingTime(values['--closing']);
  }
  if (values['--close-in']) {
    return parseCloseIn(values['--close-in'], now);
  }
  return defaultDailyCutoff(now);
}

function parseNonNegativeInteger(value, optionName, fallback) {
  if (value === undefined) {
    return fallback;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new Error(`${optionName} must be a non-negative integer.`);
  }
  return number;
}

function parsePositiveInteger(value, optionName, fallback) {
  const number = parseNonNegativeInteger(value, optionName, fallback);
  if (number !== undefined && number < 1) {
    throw new Error(`${optionName} must be a positive integer.`);
  }
  return number;
}

function createDiscoveryProgress(targetCount, { scanEvery = 25 } = {}) {
  let lastDiscovered = 0;
  let lastScrollLogged = 0;

  const printEvery = targetCount > 20 ? 10 : 1;

  return ({ discovered, scrolls, scannedCards, skipped, lots }) => {
    if (discovered > 0 && discovered !== lastDiscovered) {
      const milestone =
        discovered === targetCount ||
        discovered === 1 ||
        discovered % printEvery === 0 ||
        lastDiscovered === 0;
      lastDiscovered = discovered;
      if (milestone) {
        lastScrollLogged = scrolls;
        console.log(
          `  discovered ${discovered}/${targetCount} after ${scrolls} scrolls (latest: ${lots[lots.length - 1] || '-'})`,
        );
        return;
      }
    }
    if (scrolls >= lastScrollLogged + scanEvery) {
      lastScrollLogged = scrolls;
      const skippedTotal = skipped
        ? Object.values(skipped).reduce((total, count) => total + count, 0)
        : 0;
      console.log(
        `  scanning... ${scrolls} scrolls, ${discovered}/${targetCount} found, ${scannedCards} cards checked, ${skippedTotal} skipped cards`,
      );
    }
  };
}

function firstLine(message) {
  return String(message ?? 'Unknown error')
    .split('\n')[0]
    .trim();
}

async function writeFileAtomic(filePath, content, mode = 0o644) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  const isBinary = Buffer.isBuffer(content) || content instanceof Uint8Array;
  try {
    await writeFile(
      temporaryPath,
      content,
      isBinary ? { mode } : { encoding: 'utf8', mode },
    );
    await chmod(temporaryPath, mode).catch(() => {});
    await rename(temporaryPath, filePath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function writeAuctionSheetFiles({ rows, reportDate, outDir, prefix }) {
  const base = path.join(outDir, `${prefix}-${reportDate}`);
  const csvPath = `${base}.csv`;
  const xlsxPath = `${base}.xlsx`;
  await writeFileAtomic(csvPath, toAuctionSheetCsv(rows, reportDate), 0o644);
  await writeFileAtomic(xlsxPath, Buffer.from(buildAuctionSheetXlsx(rows, reportDate)), 0o644);
  return { csvPath, xlsxPath };
}

function readerOptionsFromValues(values) {
  const options = {};
  if (values['--max-expansions'] !== undefined) {
    options.maxExpansions = parseNonNegativeInteger(
      values['--max-expansions'],
      '--max-expansions',
      undefined,
    );
  }
  return options;
}

async function applyAiDescriptionsIfRequested(
  rows,
  { enabled, modelValue, stateDir, fallbackLogger = console.warn },
) {
  if (!enabled) {
    return { rows, summary: null };
  }

  const apiKey = getDeepSeekApiKey();
  if (!apiKey) {
    fallbackLogger(
      'DeepSeek: no API key found (Keychain "DiscountBoiseDeepSeek" or DEEPSEEK_API_KEY); using heuristic descriptions.',
    );
    return { rows, summary: { applied: 0, cached: 0, error: 'No API key configured' } };
  }

  const model = modelValue || DEFAULT_DEEPSEEK_MODEL;
  console.log(`DeepSeek: polishing long item descriptions with ${model} (cached results reused)...`);
  try {
    const result = await polishRowsWithDeepSeek(rows, {
      apiKey,
      model,
      cachePath: path.join(stateDir, 'deepseek-description-cache.json'),
      logger: (message) => console.log(`  ${message}`),
    });
    console.log(
      `DeepSeek: ${result.applied} description(s) applied (${result.cached} cached, ${result.attempted} uncached sent).`,
    );
    if (result.error) {
      console.warn(`DeepSeek fallback: ${result.error}; some descriptions kept heuristic.`);
    }
    return {
      rows: result.rows,
      summary: {
        model,
        applied: result.applied,
        cached: result.cached,
        attempted: result.attempted,
        error: result.error || null,
      },
    };
  } catch (error) {
    console.warn(`DeepSeek fallback: ${error.message}; keeping heuristic descriptions.`);
    return { rows, summary: { model, applied: 0, cached: 0, error: error.message } };
  }
}

async function writeJsonLinesFile(filePath, entries) {
  const body = entries.length > 0 ? `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n` : '';
  await writeFileAtomic(filePath, body, 0o600);
}

async function runLogin(argv) {
  const { values, flags } = parseArgs(argv, { values: ['--url', '--profile-dir'] });
  if (flags.help) {
    process.stdout.write(LOGIN_USAGE);
    return;
  }

  const target = values['--url'] ?? FACEBOOK_HOME;
  let parsedUrl;
  try {
    parsedUrl = new URL(target);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error('unsupported protocol');
    }
  } catch {
    throw new Error('--url must be an http(s) URL.');
  }

  const profileDir = resolveFacebookProfileDir(values['--profile-dir']);
  console.log(`Dedicated local Facebook profile: ${profileDir}`);
  console.log('Opening standalone Chromium (not automation-controlled) so captcha mouse input works normally.');
  console.log('Sign in yourself; this tool never reads, types, or logs your password.');

  const { child, profileDir: resolvedDir } = await launchLoginBrowser({
    profileDir,
    url: target,
  });

  let stopping = false;
  const stopBrowser = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    child.kill('SIGTERM');
  };
  process.once('SIGINT', stopBrowser);
  process.once('SIGTERM', stopBrowser);
  if (child.pid) {
    console.log(`Login browser PID: ${child.pid}`);
  }

  const exitResult = await new Promise((resolve) => {
    child.once('error', (error) => resolve({ error }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  if (exitResult.error) {
    throw exitResult.error;
  }
  const how = exitResult.code !== null && exitResult.code !== undefined
    ? `exit code ${exitResult.code}`
    : `signal ${exitResult.signal || 'unknown'}`;
  console.log(`Login browser closed (${how}).`);
  console.log(`Local profile saved at: ${resolvedDir}`);
  console.log('The login stays on this Mac. Next: return to the app and wait for "Facebook signed in".');
}

function printTestEntry(index, row) {
  const lot = row.lot_number || '?';
  const description =
    row.short_description || row.item_description || row.title || '(description unavailable)';
  console.log(`${index + 1}. ${lot} — ${description}`);

  if (row.status === STATUS_OK) {
    console.log(
      `   Bid: ${row.bid || 'n/a'} | Winner (last commenter): ${row.latest_commenter} | Comment time: ${row.comment_time} | Cutoff: ${row.closing_time} (${row.closing_source}) | Status: ${row.status}`,
    );
    return;
  }

  if (row.status === STATUS_NO_COMMENTS) {
    console.log(
      `   Bid: — | Winner: — | Cutoff: ${row.closing_time || 'unknown'} (${row.closing_source}) | Before: ${row.comments_before_cutoff} | After: ${row.comments_after_cutoff} | Status: ${row.status}`,
    );
    return;
  }

  console.log(
    `   Bid: — | Winner: — | Cutoff: ${row.closing_time || 'unknown'} | Status: ${row.status}`,
  );
  if (row.reviewReason) {
    console.log(`   Review: ${row.reviewReason}`);
  }
}

async function runBrain(argv) {
  const { values, flags } = parseArgs(argv, {
    values: ['--date', '--question', '--ai-model', '--out-dir'],
    flags: ['--help', '--refresh'],
  });
  if (flags.help) {
    process.stdout.write(BRAIN_USAGE);
    return;
  }

  const date = values['--date'] ?? defaultAuctionDateKey();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('--date must look like YYYY-MM-DD.');
  }
  const apiKey = getDeepSeekApiKey();
  const model = values['--ai-model'] || DEFAULT_DEEPSEEK_MODEL;
  const reportsDir = values['--out-dir']
    ? path.join(resolvePath(values['--out-dir']), date)
    : undefined;

  const result = values['--question']
    ? await answerQuestion({
        date,
        question: values['--question'],
        apiKey,
        model,
        reportsDir,
      })
    : await generateBriefing({
        date,
        apiKey,
        model,
        refresh: Boolean(flags['--refresh']),
        reportsDir,
      });

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function projectBrowsersPathDefault() {
  const candidates = [
    path.join(PROJECT_ROOT, 'playwright-browsers'),
    path.join(
      PROJECT_ROOT,
      'build',
      'mac',
      'Discount Boise Scrubber.app',
      'Contents',
      'Resources',
      'ms-playwright',
    ),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return '';
}

async function runNightMode(argv) {
  const { values, flags } = parseArgs(argv, {
    values: [
      '--executable-path',
      '--data-dir',
      '--browsers-path',
      '--home',
      '--launch-agents-dir',
      '--logs-dir',
    ],
    flags: ['--enable', '--disable', '--status', '--repair', '--project-mode'],
  });
  if (flags.help) {
    process.stdout.write(NIGHT_MODE_USAGE);
    return;
  }
  const modes = [flags['--enable'], flags['--disable'], flags['--repair']].filter(Boolean).length;
  if (modes > 1) {
    throw new Error('Use only one of --enable, --disable, or --repair.');
  }
  const homeDir = values['--home'] ? resolvePath(values['--home']) : os.homedir();
  const dataDir = values['--data-dir'] ? resolvePath(values['--data-dir']) : DATA_ROOT;
  const launchAgentsDir = values['--launch-agents-dir']
    ? resolvePath(values['--launch-agents-dir'])
    : null;
  const logsDir = values['--logs-dir'] ? resolvePath(values['--logs-dir']) : null;
  const projectMode = Boolean(flags['--project-mode']);
  const executablePath = values['--executable-path']
    ? resolvePath(values['--executable-path'])
    : projectMode
      ? process.execPath
      : '';
  if (!executablePath && (flags['--enable'] || flags['--repair'])) {
    throw new Error('--executable-path is required for --enable and --repair (the Mac app passes its bundle executable; use --project-mode for folder-only mode).');
  }
  const options = {
    executablePath,
    dataDir,
    browsersPath: values['--browsers-path']
      ? resolvePath(values['--browsers-path'])
      : projectMode
        ? process.env.PLAYWRIGHT_BROWSERS_PATH || projectBrowsersPathDefault()
        : process.env.PLAYWRIGHT_BROWSERS_PATH || '',
    projectRoot: projectMode ? PROJECT_ROOT : '',
    homeDir,
    launchAgentsDir,
    logsDir,
  };

  let status;
  if (flags['--enable']) {
    status = await enableNightMode(options);
  } else if (flags['--disable']) {
    status = await disableNightMode(options);
  } else if (flags['--repair']) {
    status = await repairNightModeIfNeeded(options);
  } else {
    status = readNightModeStatus(options);
  }
  process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);

  if (flags['--enable'] && projectMode && status.enabled) {
    // Folder-only mode has no app toggle to trigger cloud enrollment; do the
    // same automatic registration Night Mode's app toggle does. Logs go to
    // stderr so stdout stays valid JSON.
    try {
      const result = await connectFacebookCloud({
        wait: false,
        logger: (message) => console.error(message),
      });
      if (result.status === 'pending') {
        console.error(
          `iPhone app sync pending: approve "Discount Boise Scrubber" as a Mac in Admin → Devices (code ${result.registrationCode}). It activates automatically after approval.`,
        );
      } else if (result.status === 'active') {
        console.error('iPhone app sync: this Mac is connected automatically.');
      }
    } catch (error) {
      console.error(`iPhone app auto-connect skipped: ${error?.message || error}`);
    }
  }
}

async function runAuth(argv) {
  const { values, flags } = parseArgs(argv, {
    values: ['--profile-dir', '--group', '--url'],
  });
  if (flags.help) {
    process.stdout.write(
      'Usage: npm run fb:auth -- [options]\n\nChecks headlessly whether the dedicated Facebook profile can open the group without a login or checkpoint screen.\nOptions:\n  --group <url>         Group URL to check (default: configured Discount Boise Auctions group)\n  --profile-dir <dir>   Dedicated profile directory\n  -h, --help            Show this help\n',
    );
    return;
  }
  const profileDir = resolveFacebookProfileDir(values['--profile-dir']);
  const target = values['--url'] ?? values['--group'] ?? DEFAULT_FACEBOOK_GROUP_URL;
  let parsedUrl;
  try {
    parsedUrl = new URL(target);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error('unsupported protocol');
    }
  } catch {
    throw new Error('--group/--url must be an http(s) URL.');
  }

  const { context, profileDir: resolvedDir } = await launchFacebookContext({
    profileDir,
    headless: true,
  });
  let signedIn = false;
  let problem = null;
  let finalUrl = target;
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(2_000);
    finalUrl = page.url();
    const detected = await detectFacebookLoginProblem(page);
    if (detected) {
      problem = detected;
    } else {
      signedIn = true;
    }
  } catch (error) {
    problem = {
      kind: 'navigation',
      message: `Couldn't check Facebook login: ${firstLine(error?.message || String(error))}`,
    };
  } finally {
    await context.close().catch(() => {});
  }

  process.stdout.write(
    `${JSON.stringify({ signedIn, url: finalUrl, profileDir: resolvedDir, problem }, null, 2)}\n`,
  );
}

async function runLogout(argv) {
  const { values, flags } = parseArgs(argv, { values: ['--profile-dir', '--state-dir'] });
  if (flags.help) {
    process.stdout.write(LOGOUT_USAGE);
    return;
  }

  const profileDir = resolveFacebookProfileDir(values['--profile-dir']);
  const stateDir = resolvePath(values['--state-dir'], PRIVATE_DIR);

  await rm(profileDir, { recursive: true, force: true });
  await rm(path.join(stateDir, 'facebook-test-pass.json'), { force: true });
  await rm(path.join(stateDir, 'facebook-test-latest.json'), { force: true });

  console.log(`Cleared local Facebook profile: ${profileDir}`);
  console.log(`Cleared local validation gate/test result in: ${stateDir}`);
  console.log('Existing CSV reports in output/ and manifests in imports/ were kept.');
  console.log('Next: npm run fb:login and sign in with the other account (must be a member of the group).');
}

async function runTest(argv) {
  const { values, flags } = parseArgs(argv, {
    values: [
      '--posts',
      '--manifest',
      '--group',
      '--search',
      '--closing',
      '--close-in',
      '--profile-dir',
      '--state-dir',
      '--out-dir',
      '--observed-template',
      '--delay-ms',
      '--ai-model',
      '--max-expansions',
      '--scroll-pause-ms',
      '--scroll-step-px',
      '--max-scrolls',
    ],
    flags: ['--auto', '--headed', '--feed', '--ai', '--no-ai'],
  });
  if (flags.help) {
    process.stdout.write(TEST_USAGE);
    return;
  }

  const started = performance.now();
  const autoMode = Boolean(flags['--auto']);
  const requestedPosts = parsePositiveInteger(
    values['--posts'],
    '--posts',
    autoMode ? 20 : 10,
  );
  const cutoff = resolveCutoff(values);
  const reportDate = formatBoiseDateKey(cutoff);
  const manifestPath = resolvePath(values['--manifest'], DEFAULT_TEST_MANIFEST_PATH);
  const profileDir = resolveFacebookProfileDir(values['--profile-dir']);
  const stateDir = resolvePath(values['--state-dir'], PRIVATE_DIR);
  const outDir = values['--out-dir']
    ? resolvePath(values['--out-dir'])
    : path.join(resolveDefaultOutputDir(), reportDate);
  const templatePath = resolvePath(
    values['--observed-template'],
    DEFAULT_TEST_OBSERVED_TEMPLATE_PATH,
  );
  const delayMs = parseNonNegativeInteger(values['--delay-ms'], '--delay-ms', 3_000);
  const readerOptions = readerOptionsFromValues(values);
  const passMarkerPath = path.join(stateDir, 'facebook-test-pass.json');
  const resultPath = path.join(stateDir, 'facebook-test-latest.json');

  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  await clearPassMarker(passMarkerPath);

  const groupUrl = values['--group'] ?? DEFAULT_FACEBOOK_GROUP_URL;
  let discovery = null;

  if (autoMode) {
    console.log(
      `Auto-discovery: scanning ${groupUrl} for ${requestedPosts} auction posts closing on ${reportDate} (Boise)...`,
    );
    try {
      discovery = await discoverAllAuctionPostsForDate({
        groupUrl,
        searchQuery: values['--search'] ?? null,
        auctionDate: cutoff,
        maxPosts: requestedPosts,
        maxScrolls: parseNonNegativeInteger(values['--max-scrolls'], '--max-scrolls', 320),
        scrollStepPx: parseNonNegativeInteger(values['--scroll-step-px'], '--scroll-step-px', 1_400),
        scrollPauseMs: parseNonNegativeInteger(
          values['--scroll-pause-ms'],
          '--scroll-pause-ms',
          1_800,
        ),
        forceFeed: Boolean(flags['--feed']),
        profileDir,
        headless: !flags['--headed'],
        now: new Date(),
        onFallback: ({ targetDateKey }) => {
          console.log(
            `Group feed reached the end without matching ${targetDateKey} posts; trying historical search waves instead...`,
          );
        },
        onWave: ({ index, total, query }) => {
          if (total > 1) {
            console.log(`  wave ${index}/${total}: search "${query}"`);
          }
        },
        onProgress: createDiscoveryProgress(requestedPosts),
      });
    } catch (error) {
      if (error instanceof FacebookLoginProblemError) {
        console.error(`LOGIN PROBLEM: ${error.message}`);
        console.error('Auto-discovery stopped. Run "npm run fb:login", sign in yourself, then rerun.');
        process.exitCode = 2;
        return;
      }
      throw error;
    }

    if (discovery.posts.length < requestedPosts) {
      throw new Error(
        `Auto-discovery found only ${discovery.posts.length} auction post(s) closing on ${reportDate} in ${discovery.scrolls} scrolls (${discovery.stoppedReason}); need ${requestedPosts}. Check the group feed or pass --closing for the auction date.`,
      );
    }

    await writeJsonLinesFile(manifestPath, discovery.posts);
    console.log(
      `Auto-discovered ${discovery.posts.length} auction posts in ${discovery.scrolls} scrolls; manifest saved to ${manifestPath}`,
    );
    console.log('');
  }

  const posts = await readPostManifest(manifestPath, {
    expectedCount: requestedPosts,
    label: autoMode ? 'Auto-discovered test manifest' : 'Facebook test manifest',
  });

  console.log(`Run cutoff (Boise): ${formatBoiseDateTime(cutoff)} (per-post closing lines override it)`);
  console.log(`Report date (Boise): ${reportDate}`);
  console.log(`Test manifest: ${posts.length} posts from ${manifestPath}`);
  console.log(`Pacing: ${delayMs}ms base delay with +/-25% jitter between posts`);
  console.log(`Dedicated profile (local): ${profileDir}`);
  console.log('');

  let batch;
  try {
    batch = await runFacebookBatch({
      targets: posts,
      closingAt: cutoff,
      profileDir,
      headless: !flags['--headed'],
      now: new Date(),
      delayMs,
      ...readerOptions,
    });
  } catch (error) {
    if (error instanceof FacebookLoginProblemError) {
      console.error(`LOGIN PROBLEM: ${error.message}`);
      if (error.postUrl) {
        console.error(`Stopped at: ${error.postUrl}`);
      }
      console.error('No test result was written. Run "npm run fb:login", sign in yourself, then rerun.');
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  const aiOutcome = await applyAiDescriptionsIfRequested(batch.rows, {
    enabled: !flags['--no-ai'],
    modelValue: values['--ai-model'],
    stateDir,
  });
  const rows = aiOutcome.rows;
  const elapsedSeconds = ((performance.now() - started) / 1000).toFixed(2);

  const testResult = {
    version: 1,
    generated_at: new Date().toISOString(),
    mode: autoMode ? 'auto-discover' : 'manifest',
    cutoff_iso: cutoff.toISOString(),
    cutoff_boise: formatBoiseDateTime(cutoff),
    report_date: reportDate,
    manifest_path: manifestPath,
    post_count: rows.length,
    ai_descriptions: aiOutcome.summary,
    discovery: discovery
      ? {
          group_url: groupUrl,
          scrolls: discovery.scrolls,
          stopped_reason: discovery.stoppedReason,
          skipped: discovery.skipped,
        }
      : null,
    rows,
  };

  const reportCsvPath = path.join(outDir, `facebook-test-${reportDate}.csv`);
  const sheetFiles = await writeAuctionSheetFiles({
    rows,
    reportDate,
    outDir,
    prefix: 'facebook-test-sheet',
  });
  testResult.sheet_csv = sheetFiles.csvPath;
  testResult.sheet_xlsx = sheetFiles.xlsxPath;
  await writeFileAtomic(resultPath, `${JSON.stringify(testResult, null, 2)}\n`, 0o600);
  await writeFileAtomic(reportCsvPath, toTestReportCsv(rows), 0o644);
  await writeObservedTemplate(templatePath, posts);

  const summary = summarizeFacebookRows(rows);

  console.log(`Results (${rows.length} posts; auction number, bid, winner, description):`);
  console.log('');
  rows.forEach((row, index) => printTestEntry(index, row));
  console.log('');
  console.log(
    `Status counts: ${STATUS_OK} ${summary.counts[STATUS_OK]} | ${STATUS_NO_COMMENTS} ${summary.counts[STATUS_NO_COMMENTS]} | ${STATUS_COULD_NOT_READ} ${summary.counts[STATUS_COULD_NOT_READ]} | ${STATUS_NEEDS_REVIEW} ${summary.counts[STATUS_NEEDS_REVIEW]}`,
  );

  const flaggedBusyPosts = posts.filter((candidate) => candidate.test_role === 'busy_both_sides');
  if (flaggedBusyPosts.length > 0) {
    for (const post of flaggedBusyPosts) {
      const row = rows.find((candidate) => candidate.post_url === post.post_url);
      console.log(
        `Busy thread lot ${post.lot_number}: status ${row?.status ?? 'missing'}, comments before cutoff ${row?.comments_before_cutoff ?? 0}, after cutoff ${row?.comments_after_cutoff ?? 0}`,
      );
    }
  } else {
    const bothSides = rows.filter(
      (row) => row.comments_before_cutoff > 0 && row.comments_after_cutoff > 0,
    );
    if (bothSides.length > 0) {
      for (const row of bothSides) {
        console.log(
          `Busy-thread candidate lot ${row.lot_number}: status ${row.status}, comments before cutoff ${row.comments_before_cutoff}, after cutoff ${row.comments_after_cutoff}`,
        );
      }
    } else {
      console.log(
        'Busy-thread check: no post has comments on both sides of its cutoff yet; fb:check cannot pass until one does.',
      );
    }
  }

  console.log('');
  console.log(`Auction sheet (XLSX): ${sheetFiles.xlsxPath}`);
  console.log(`Auction sheet (CSV): ${sheetFiles.csvPath}`);
  console.log(`Detailed test report CSV: ${reportCsvPath}`);
  console.log(`Test result JSON (local): ${resultPath}`);
  console.log(`Observed template: ${templatePath}`);
  console.log('Next: copy the template to your own observed file, compare each post in Facebook, fill in');
  console.log('observed_title, observed_lot_number, observed_last_commenter, and observed_no_comments, then run:');
  console.log(`  npm run fb:check -- --observed ${DEFAULT_TEST_OBSERVED_PATH}`);
  console.log(`Run time: ${elapsedSeconds}s`);
}

async function runCheck(argv) {
  const { values, flags } = parseArgs(argv, {
    values: ['--observed', '--manifest', '--state-dir', '--out-dir'],
  });
  if (flags.help) {
    process.stdout.write(CHECK_USAGE);
    return;
  }

  const manifestPath = resolvePath(values['--manifest'], DEFAULT_TEST_MANIFEST_PATH);
  const observedPath = resolvePath(values['--observed'], DEFAULT_TEST_OBSERVED_PATH);
  const stateDir = resolvePath(values['--state-dir'], PRIVATE_DIR);
  const passMarkerPath = path.join(stateDir, 'facebook-test-pass.json');
  const resultPath = path.join(stateDir, 'facebook-test-latest.json');

  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  await clearPassMarker(passMarkerPath);

  let testResult;
  try {
    testResult = JSON.parse(await readFile(resultPath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`No test result found at ${resultPath}. Run "npm run fb:test" first.`);
    }
    throw new Error(`Could not read test result at ${resultPath}: ${error.message}`);
  }

  const expectedTestPosts =
    Number.isInteger(testResult.post_count) && testResult.post_count > 0
      ? testResult.post_count
      : 10;
  const posts = await readPostManifest(manifestPath, {
    expectedCount: expectedTestPosts,
    label: `${expectedTestPosts}-post Facebook test manifest`,
  });
  const observedEntries = await readObservedFile(observedPath);
  const comparison = compareTestResults({
    testResult,
    observedEntries,
    manifestPosts: posts,
  });

  const comparisonDate = testResult.report_date || formatBoiseDateKey(new Date());
  const outDir = values['--out-dir']
    ? resolvePath(values['--out-dir'])
    : path.join(resolveDefaultOutputDir(), comparisonDate);
  const comparisonPath = path.join(outDir, `facebook-test-comparison-${comparisonDate}.csv`);
  await writeFileAtomic(comparisonPath, toComparisonCsv(comparison.rows), 0o644);

  console.log(`Comparison: ${comparison.matchedRows}/${comparison.totalRows} rows matched.`);
  for (const row of comparison.rows) {
    console.log(
      `- Lot ${row.extracted_lot_number || '?'}: ${row.row_match ? 'MATCH' : 'NO MATCH'}${row.notes ? ` - ${row.notes}` : ''}`,
    );
  }
  const verifiedBusyChecks = comparison.busyThread.checks.filter((check) => check.verified);
  const busyChecksToShow =
    verifiedBusyChecks.length > 0 ? verifiedBusyChecks : comparison.busyThread.checks.slice(0, 5);
  for (const check of busyChecksToShow) {
    console.log(
      `Busy thread lot ${check.lot_number}: ${check.verified ? 'VERIFIED' : 'NOT VERIFIED'} (status ${check.status}, before ${check.comments_before_cutoff}, after ${check.comments_after_cutoff})`,
    );
  }
  console.log(`Comparison CSV: ${comparisonPath}`);

  if (!comparison.passed) {
    for (const failure of comparison.failures.slice(0, 20)) {
      console.log(`Failure: ${failure}`);
    }
    if (comparison.failures.length > 20) {
      console.log(`... and ${comparison.failures.length - 20} more failure(s).`);
    }
    console.log('TEST NOT MATCHED - nightly run remains locked.');
    process.exitCode = 1;
    return;
  }

  const marker = {
    passed: true,
    verifiedAt: new Date().toISOString(),
    postCount: posts.length,
    busyThreadVerified: true,
    matchedRows: comparison.matchedRows,
    cutoffBoise: testResult.cutoff_boise,
    reportDate: testResult.report_date,
    testManifest: manifestPath,
    observedFile: observedPath,
    comparisonCsv: comparisonPath,
    busyThreads: verifiedBusyChecks,
  };
  await writePassMarker(passMarkerPath, marker);

  console.log(
    `TEST MATCHED - all ${posts.length} posts match and at least one verified thread has comments on both sides of its cutoff.`,
  );
  console.log(`Pass marker (local): ${passMarkerPath}`);
  console.log('Nightly gate unlocked. Run "npm run fb:nightly" manually when ready; nothing has been scheduled.');
}

async function runDiscover(argv) {
  const { values, flags } = parseArgs(argv, {
    values: [
      '--group',
      '--search',
      '--closing',
      '--close-in',
      '--max-posts',
      '--max-scrolls',
      '--scroll-step-px',
      '--scroll-pause-ms',
      '--profile-dir',
      '--out',
    ],
    flags: ['--headed', '--feed'],
  });
  if (flags.help) {
    process.stdout.write(DISCOVER_USAGE);
    return;
  }

  const started = performance.now();
  const cutoff = resolveCutoff(values);
  const targetDateKey = formatBoiseDateKey(cutoff);
  const groupUrl = values['--group'] ?? DEFAULT_FACEBOOK_GROUP_URL;
  const searchQuery = values['--search'] ?? null;
  const outPath = resolvePath(values['--out'], DEFAULT_DISCOVERED_MANIFEST_PATH);
  const profileDir = resolveFacebookProfileDir(values['--profile-dir']);
  const maxPosts = Math.max(1, parseNonNegativeInteger(values['--max-posts'], '--max-posts', 300));
  const maxScrolls = parseNonNegativeInteger(values['--max-scrolls'], '--max-scrolls', 320);
  const scrollStepPx = Math.max(
    400,
    parseNonNegativeInteger(values['--scroll-step-px'], '--scroll-step-px', 1_400),
  );
  const scrollPauseMs = parseNonNegativeInteger(
    values['--scroll-pause-ms'],
    '--scroll-pause-ms',
    1_800,
  );
  const logProgress = createDiscoveryProgress(maxPosts);
  let lastSavedCount = 0;

  console.log(`Group: ${groupUrl}`);
  console.log(`Auction date filter (Boise): ${targetDateKey}`);
  console.log(`Dedicated profile (local): ${profileDir}`);
  console.log('Discovering auction posts (read-only feed scan)...');

  let discovery;
  try {
    discovery = await discoverAllAuctionPostsForDate({
      groupUrl,
      searchQuery,
      forceFeed: Boolean(flags['--feed']),
      auctionDate: cutoff,
      maxPosts,
      maxScrolls,
      scrollStepPx,
      scrollPauseMs,
      profileDir,
      headless: !flags['--headed'],
      now: new Date(),
      onFallback: ({ targetDateKey }) => {
        console.log(
          `Group feed reached the end without matching ${targetDateKey} posts; trying historical search waves instead...`,
        );
      },
      onWave: ({ index, total, query, discovered }) => {
        console.log(
          `  wave ${index}/${total} (${discovered} merged): search "${query}"`,
        );
      },
      onProgress: async (progress) => {
        logProgress(progress);
        if (progress.discovered > lastSavedCount) {
          lastSavedCount = progress.discovered;
          await writeJsonLinesFile(outPath, progress.posts);
        }
      },
    });
  } catch (error) {
    if (error instanceof FacebookLoginProblemError) {
      console.error(`LOGIN PROBLEM: ${error.message}`);
      if (error.postUrl) {
        console.error(`Stopped at: ${error.postUrl}`);
      }
      console.error('Discovery stopped. Run "npm run fb:login", sign in yourself, then rerun.');
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  if (discovery.posts.length === 0) {
    throw new Error(
      `No auction posts closing on ${targetDateKey} were found in ${discovery.scrolls} scrolls (${discovery.stoppedReason}).`,
    );
  }

  await writeJsonLinesFile(outPath, discovery.posts);
  const elapsedSeconds = ((performance.now() - started) / 1000).toFixed(2);
  const lots = discovery.posts.map((post) => post.lot_number);

  console.log('');
  console.log(`Discovered ${discovery.posts.length} auction posts in ${discovery.scrolls} scrolls (stopped: ${discovery.stoppedReason}).`);
  console.log(`Unresolved closing times from feed: ${discovery.unresolvedClosing}`);
  console.log(`Skipped cards: ${JSON.stringify(discovery.skipped)}`);
  console.log(
    `Lots: ${lots.length > 40 ? `${lots.slice(0, 40).join(', ')}, ... (${lots.length} total)` : lots.join(', ')}`,
  );
  console.log(`Manifest saved to: ${outPath}`);
  console.log(`Run time: ${elapsedSeconds}s`);
}

async function runConnect(argv) {
  const { flags } = parseArgs(argv, {
    flags: ['--status', '--no-wait', '--reset'],
  });
  if (flags.help) {
    process.stdout.write(CONNECT_USAGE);
    return;
  }
  if (flags['--status']) {
    try {
      const status = await getFacebookCloudStatus();
      process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    } catch (error) {
      process.stdout.write(
        `${JSON.stringify(
          {
            connected: false,
            status: 'unavailable',
            error: error?.message || String(error),
          },
          null,
          2,
        )}\n`,
      );
    }
    return;
  }

  const result = await connectFacebookCloud({
    wait: !flags['--no-wait'],
    reset: Boolean(flags['--reset']),
    logger: (message) => console.log(message),
  });
  if (result.status === 'active') {
    console.log(`Connected to ${result.projectId}. Nightly runs will upload the auction sheet to the iPhone app.`);
    return;
  }
  if (result.status === 'revoked') {
    console.error(
      'This Discount Boise Scrubber device was revoked in Admin -> Devices. Restore it there or rerun with --reset to register a new device.',
    );
    process.exitCode = 1;
    return;
  }
  if (result.status === 'pending') {
    console.log(`Approval code: ${result.registrationCode}`);
    console.log('Approve "Discount Boise Scrubber" as a Mac in Admin -> Devices, then run "npm run fb:connect" again to finish.');
    return;
  }
  console.log(`Scrubber connection status: ${result.status}`);
  if (!result.connected) {
    process.exitCode = 1;
  }
}

async function runPublish(argv) {
  const { values, flags } = parseArgs(argv, {
    values: ['--date', '--out-dir'],
    flags: ['--help'],
  });
  if (flags.help) {
    process.stdout.write(PUBLISH_USAGE);
    return;
  }
  const reportDate = values['--date'] || findLatestReportDate();
  if (!reportDate) {
    throw new Error('No local nightly report was found. Pass --date YYYY-MM-DD and --out-dir <dir>.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    throw new Error('--date must look like YYYY-MM-DD.');
  }
  const outDir = values['--out-dir']
    ? resolvePath(values['--out-dir'])
    : resolveReportOutDir(reportDate);
  console.log(`Publishing ${reportDate} from ${outDir}...`);
  const result = await publishFacebookAuctionWithRetry({
    reportDate,
    outDir,
    logger: (message) => console.log(`  ${message}`),
  });
  if (result.status === 'skipped') {
    console.error('Not connected to the iPhone app yet. Run "npm run fb:connect" once, then publish again.');
    process.exitCode = 1;
    return;
  }
  console.log(
    `Uploaded ${reportDate} to the iPhone app: ${result.totalLots} lots, ${result.totalBidsLabel} total bids.`,
  );
}

async function runPreview(argv) {
  const { values, flags } = parseArgs(argv, {
    values: ['--date', '--out-dir', '--out'],
    flags: ['--help'],
  });
  if (flags.help) {
    process.stdout.write(PREVIEW_USAGE);
    return;
  }
  const reportDate = values['--date'] || findLatestReportDate();
  if (!reportDate) {
    throw new Error('No local nightly report was found. Pass --date YYYY-MM-DD and --out-dir <dir>.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    throw new Error('--date must look like YYYY-MM-DD.');
  }
  const outDir = values['--out-dir']
    ? resolvePath(values['--out-dir'])
    : resolveReportOutDir(reportDate);
  const outputPath = values['--out']
    ? resolvePath(values['--out'])
    : path.resolve(process.cwd(), 'bids-preview.json');
  const document = buildFacebookAuctionPreviewDocument({ reportDate, outDir });
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify([document], null, 2)}\n`, 'utf8');
  const summary = document.fields.summary.mapValue.fields;
  console.log(`Wrote local iPhone preview document for ${reportDate} to ${outputPath}`);
  console.log(
    `  ${summary.totalLots.integerValue} lots · ${summary.totalBidsLabel.stringValue} total bids · ${summary.sold.integerValue} sold · ${summary.noBids.integerValue} no bids`,
  );
  console.log('Copy it into the simulator app Documents folder as bids-preview.json, then launch with -dayzixBidsPreview YES.');
}

async function runThoughts(argv) {
  const { values, flags } = parseArgs(argv, {
    values: ['--count', '--ai-model'],
    flags: ['--help'],
  });
  if (flags.help) {
    console.log('Usage: node src/facebook/cli.js thoughts [--count 6] [--ai-model deepseek-flash]');
    return;
  }
  const count = Math.min(12, Math.max(1, Number.parseInt(values['--count'] || '6', 10) || 6));
  const result = await generateBotThoughts({
    model: values['--ai-model'] || DEFAULT_DEEPSEEK_MODEL,
    count,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

async function runAlert(argv) {
  const { values, flags } = parseArgs(argv, {
    values: ['--date', '--kind', '--message', '--stage', '--post-url', '--detail'],
    flags: ['--help'],
  });
  if (flags.help) {
    console.log('Usage: node src/facebook/cli.js alert --date YYYY-MM-DD --kind login-problem|timeout|no-posts|runtime-error|nightly-failed --message "..."');
    return;
  }
  const reportDate = values['--date'];
  const kind = values['--kind'];
  if (!reportDate || !kind) {
    throw new Error('alert requires --date YYYY-MM-DD and --kind <kind>.');
  }
  if (!SCRAPER_ALERT_KINDS.includes(kind)) {
    throw new Error(`--kind must be one of: ${SCRAPER_ALERT_KINDS.join(', ')}`);
  }
  const result = await publishScraperAlert({
    reportDate,
    kind,
    message: values['--message'] ?? '',
    stage: values['--stage'] ?? '',
    postUrl: values['--post-url'] ?? '',
    detail: values['--detail'] ?? '',
    logger: (message) => console.log(message),
  });
  if (result.status === 'skipped') {
    console.log('Scrubber alert not sent: this Mac is not connected to the iPhone app.');
    return;
  }
  console.log(`Scrubber alert sent (${result.kind}) for ${result.date}.`);
}

async function publishNightlyFacebookReport({ reportDate, outDir, stateDir, enabled }) {
  if (!enabled) {
    return { status: 'disabled' };
  }
  try {
    const result = await publishFacebookAuctionWithRetry({
      reportDate,
      outDir,
      logger: (message) => console.log(`  ${message}`),
    });
    if (result.status === 'skipped') {
      console.log('iPhone app upload skipped: this Mac is not connected yet (run "npm run fb:connect" once).');
      return { status: 'skipped', reason: 'not-connected' };
    }
    await clearPendingPublishMarker({ stateDir, reportDate });
    console.log(
      `iPhone app: uploaded ${reportDate} (${result.totalLots} lots, ${result.totalBidsLabel} total bids).`,
    );
    return {
      status: 'uploaded',
      date: reportDate,
      totalLots: result.totalLots,
      sold: result.sold,
      noBids: result.noBids,
      totalBidValue: result.totalBidValue,
      totalBidsLabel: result.totalBidsLabel,
    };
  } catch (error) {
    const message = error?.message || String(error);
    await writePendingPublishMarker({ stateDir, reportDate, outDir, error: message }).catch(() => {});
    console.warn(`iPhone app upload failed: ${message}`);
    console.warn(
      `Saved a pending upload marker; it retries on the next nightly run or with "npm run fb:publish -- --date ${reportDate}".`,
    );
    return { status: 'failed', error: message };
  }
}

async function runNightly(argv) {
  const { values, flags } = parseArgs(argv, {
    values: [
      '--manifest',
      '--group',
      '--search',
      '--expected-posts',
      '--max-posts',
      '--closing',
      '--close-in',
      '--profile-dir',
      '--state-dir',
      '--out-dir',
      '--delay-ms',
      '--ai-model',
      '--max-expansions',
      '--scroll-pause-ms',
      '--scroll-step-px',
      '--max-scrolls',
      '--recheck-passes',
    ],
    flags: [
      '--auto',
      '--headed',
      '--feed',
      '--allow-unvalidated',
      '--ai',
      '--no-ai',
      '--no-publish',
    ],
  });
  if (flags.help) {
    process.stdout.write(NIGHTLY_USAGE);
    return;
  }

  const started = performance.now();
  const autoMode = Boolean(flags['--auto']);
  const cutoff = resolveCutoff(values);
  const reportDate = formatBoiseDateKey(cutoff);
  const manifestPath = resolvePath(values['--manifest'], DEFAULT_NIGHTLY_MANIFEST_PATH);
  const profileDir = resolveFacebookProfileDir(values['--profile-dir']);
  const stateDir = resolvePath(values['--state-dir'], PRIVATE_DIR);
  const outDir = values['--out-dir']
    ? resolvePath(values['--out-dir'])
    : path.join(resolveDefaultOutputDir(), reportDate);
  const delayMs = parseNonNegativeInteger(values['--delay-ms'], '--delay-ms', 3_000);
  const expectedPosts = parseNonNegativeInteger(values['--expected-posts'], '--expected-posts', 300);
  const dynamicExpected = expectedPosts === 0;
  const maxPosts = parseNonNegativeInteger(
    values['--max-posts'],
    '--max-posts',
    autoMode ? (dynamicExpected ? 1_000 : expectedPosts) : 300,
  );
  const maxScrolls = parseNonNegativeInteger(values['--max-scrolls'], '--max-scrolls', 320);
  const scrollPauseMs = parseNonNegativeInteger(
    values['--scroll-pause-ms'],
    '--scroll-pause-ms',
    1_800,
  );
  const recheckReviewPasses = parseNonNegativeInteger(
    values['--recheck-passes'],
    '--recheck-passes',
    2,
  );
  const readerOptions = readerOptionsFromValues(values);
  const passMarkerPath = path.join(stateDir, 'facebook-test-pass.json');
  const passMarker = await readPassMarker(passMarkerPath);
  const passMarkerValid = isPassMarkerValid(passMarker);

  if (!passMarkerValid && !flags['--allow-unvalidated']) {
    throw new Error(
      `The Facebook validation test has not passed yet (no valid pass marker at ${passMarkerPath}). Run "npm run fb:test" and "npm run fb:check" first, or pass --allow-unvalidated for a manual full-day run; no nightly report was generated.`,
    );
  }

  const testPassInfo = passMarkerValid
    ? {
        verifiedAt: passMarker.verifiedAt,
        busyThreadVerified: passMarker.busyThreadVerified,
      }
    : { overridden: true };

  if (!flags['--no-publish']) {
    const retried = await retryPendingFacebookUploads({
      stateDir,
      logger: (message) => console.log(message),
    });
    if (retried.length > 0) {
      console.log('');
    }
  }

  const groupUrl = values['--group'] ?? DEFAULT_FACEBOOK_GROUP_URL;
  let discovery = null;
  let posts = [];
  let batch = null;
  let loginStage = 'auto-discovery';
  let expectedReportCount = expectedPosts;

  try {
    if (autoMode) {
      console.log(
        `Auto-discovery: scanning ${groupUrl} for auction posts closing on ${reportDate} (Boise), up to ${maxPosts} lots...`,
      );
      discovery = await discoverAllAuctionPostsForDate({
        groupUrl,
        searchQuery: values['--search'] ?? null,
        auctionDate: cutoff,
        maxPosts,
        maxScrolls,
        scrollStepPx: parseNonNegativeInteger(values['--scroll-step-px'], '--scroll-step-px', 1_400),
        scrollPauseMs,
        forceFeed: Boolean(flags['--feed']),
        profileDir,
        headless: !flags['--headed'],
        now: new Date(),
        onFallback: ({ targetDateKey }) => {
          console.log(
            `Group feed reached the end without matching ${targetDateKey} posts; trying historical search waves instead...`,
          );
        },
        onWave: ({ index, total, query }) => {
          if (total > 1) {
            console.log(`  wave ${index}/${total}: search "${query}"`);
          }
        },
        onProgress: createDiscoveryProgress(maxPosts),
      });

      if (discovery.posts.length === 0) {
        const emptyError = new Error(
          `Auto-discovery found no auction posts closing on ${reportDate} in ${discovery.scrolls} scrolls (${discovery.stoppedReason}).`,
        );
        emptyError.exitCode = 4;
        emptyError.code = 'NO_AUCTION_POSTS';
        throw emptyError;
      }

      await writeJsonLinesFile(manifestPath, discovery.posts);
      if (dynamicExpected) {
        expectedReportCount = discovery.posts.length;
      }
      console.log(
        `Auto-discovered ${discovery.posts.length} auction posts in ${discovery.scrolls} scrolls (stopped: ${discovery.stoppedReason}); manifest saved to ${manifestPath}`,
      );
      console.log('');
    }

    posts = await readPostManifest(
      manifestPath,
      autoMode
        ? { label: 'Auto-discovered nightly manifest' }
        : dynamicExpected
          ? { label: 'Nightly Facebook manifest (all entries)' }
          : { expectedCount: expectedPosts, label: 'Nightly Facebook manifest' },
    );
    if (dynamicExpected) {
      expectedReportCount = posts.length;
    }

    console.log(`Nightly cutoff (Boise): ${formatBoiseDateTime(cutoff)}`);
    console.log(`Report date (Boise): ${reportDate}`);
    console.log(
      autoMode
        ? `Manifest: ${posts.length} auto-discovered lots from ${manifestPath}`
        : `Manifest: ${posts.length} lots from ${manifestPath}`,
    );
    console.log(
      passMarkerValid
        ? `Test gate: passed at ${passMarker.verifiedAt} (${passMarker.matchedRows} rows matched)`
        : 'Test gate: OVERRIDDEN (--allow-unvalidated); this run is not backed by a passed comparison test',
    );
    console.log(`Dedicated profile (local): ${profileDir}`);
    console.log('');

    loginStage = 'reading';
    batch = await runFacebookBatch({
      targets: posts,
      closingAt: cutoff,
      profileDir,
      headless: !flags['--headed'],
      now: new Date(),
      delayMs,
      recheckReviewPasses,
      onProgress: ({ index, total, row }) => {
        if (index === 1 || index % 10 === 0 || index === total) {
          console.log(
            `  read ${index}/${total}: ${row.lot_number || '?'} — ${row.short_description || row.title || '(no description)'} — ${row.status}${row.latest_commenter ? ` — ${row.latest_commenter}${row.bid ? ` (${row.bid})` : ''}` : ''}`,
          );
        }
      },
      onRecheck: (event) => {
        if (event.type === 'pass-start') {
          console.log(
            `Recheck pass ${event.pass}/${event.totalPasses}: re-reading ${event.total} unresolved post(s) with longer waits...`,
          );
        } else if (event.type === 'row') {
          if (event.resolved || event.total <= 10 || event.index % 10 === 0 || event.index === event.total) {
            console.log(
              `  recheck ${event.index}/${event.total} (pass ${event.pass}): ${event.lotNumber} — ${event.afterStatus}${event.resolved ? ' (resolved)' : ' (still unresolved)'}`,
            );
          }
        } else if (event.type === 'pass-end') {
          console.log(
            `Recheck pass ${event.pass}: resolved ${event.resolved}/${event.attempted}; remaining ${event.remaining}`,
          );
        }
      },
      ...readerOptions,
    });
  } catch (error) {
    if (error instanceof FacebookLoginProblemError) {
      const elapsedSeconds = ((performance.now() - started) / 1000).toFixed(2);
      const reportPath = path.join(outDir, `facebook-nightly-${reportDate}-run-report.json`);
      const report = {
        ok: false,
        generatedAt: new Date().toISOString(),
        mode: autoMode ? 'auto-discover' : 'manifest',
        stage: loginStage,
        cutoffBoise: formatBoiseDateTime(cutoff),
        reportDate,
        manifestPath,
        groupUrl: autoMode ? groupUrl : null,
        expectedPosts: expectedReportCount,
        partialPostsRead: error.partialRows?.length ?? 0,
        loginProblem: {
          kind: error.kind,
          message: error.message,
          postUrl: error.postUrl || '',
        },
        dailyCsv: null,
        runTimeSeconds: Number(elapsedSeconds),
        testPass: testPassInfo,
      };
      console.error(`LOGIN PROBLEM: ${error.message}`);
      if (error.postUrl) {
        console.error(`Stopped at: ${error.postUrl}`);
      }
      const progressLabel =
        report.expectedPosts > 0
          ? `${report.partialPostsRead}/${report.expectedPosts}`
          : `${report.partialPostsRead} (expected count unknown before discovery finishes)`;
      console.error(`Stage: ${loginStage}; posts read before stopping: ${progressLabel}`);
      console.error('No nightly daily CSV was written.');
      let reportSaved = false;
      try {
        await writeFileAtomic(reportPath, `${JSON.stringify(report, null, 2)}\n`, 0o600);
        reportSaved = true;
      } catch (writeError) {
        console.error(`Couldn't write the login-problem report to ${reportPath}: ${writeError?.message || writeError}`);
      }
      if (reportSaved) {
        console.error(`Run report: ${reportPath}`);
      }
      console.error('Click "Sign In" in the Mac app (or run "npm run fb:login"), sign in yourself, and rerun.');
      try {
        const alertResult = await publishScraperAlert({
          reportDate,
          kind: 'login-problem',
          message: error.message,
          stage: loginStage,
          postUrl: error.postUrl || '',
          detail: `login problem kind: ${error.kind || 'unknown'}`,
          logger: (message) => console.log(`  ${message}`),
        });
        if (alertResult.status === 'uploaded') {
          console.log('Remembered the login problem for the iPhone alert (the Scrubber will keep retrying).');
        } else {
          console.log('Login-problem alert skipped: this Mac is not connected to the iPhone app yet.');
        }
      } catch (alertError) {
        console.warn(`Couldn't send the login-problem alert to the iPhone app: ${alertError?.message || alertError}`);
      }
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  const rows = batch.rows;
  const deduped = dedupeRowsByLot(rows);
  const verification = verifyDailyRows(deduped.rows, {
    expectedLotKeys: posts.map((post) => post.lot_number),
  });
  const aiOutcome = await applyAiDescriptionsIfRequested(deduped.rows, {
    enabled: !flags['--no-ai'],
    modelValue: values['--ai-model'],
    stateDir,
  });
  const summary = summarizeFacebookRows(deduped.rows);
  const elapsedSeconds = ((performance.now() - started) / 1000).toFixed(2);
  const discoveredShortfall =
    autoMode && discovery ? Math.max(0, expectedReportCount - posts.length) : 0;
  const hasIssues =
    !verification.ok ||
    summary.unreadable.length > 0 ||
    summary.needsReview.length > 0 ||
    deduped.duplicates.length > 0 ||
    discoveredShortfall > 0;

  const dailyCsvPath = path.join(outDir, `facebook-auction-close-${reportDate}.csv`);
  const runReportPath = path.join(outDir, `facebook-nightly-${reportDate}-run-report.json`);
  await writeFileAtomic(dailyCsvPath, toCsv(deduped.rows), 0o644);
  const sheetFiles = await writeAuctionSheetFiles({
    rows: aiOutcome.rows,
    reportDate,
    outDir,
    prefix: 'facebook-auction-sheet',
  });

  const runReport = {
    ok: !hasIssues,
    generatedAt: new Date().toISOString(),
    mode: autoMode ? 'auto-discover' : 'manifest',
    stage: 'completed',
    validationGate: passMarkerValid ? 'passed' : 'overridden',
    cutoffBoise: formatBoiseDateTime(cutoff),
    reportDate,
    manifestPath,
    groupUrl: autoMode ? groupUrl : null,
    expectedPosts: expectedReportCount,
    discoveredPosts: autoMode ? posts.length : null,
    discoveryShortfall: discoveredShortfall,
    discovery: discovery
      ? {
          groupUrl,
          targetDateKey: discovery.targetDateKey,
          historical: discovery.historical,
          found: discovery.posts.length,
          expectedPosts: autoMode ? expectedReportCount : discovery.posts.length,
          shortfall: discoveredShortfall,
          unresolvedClosingFromFeed: discovery.unresolvedClosing,
          scrolls: discovery.scrolls,
          stoppedReason: discovery.stoppedReason,
          skipped: discovery.skipped,
        }
      : null,
    requestedPosts: posts.length,
    dailyRows: deduped.rows.length,
    statusCounts: verification.statusCounts,
    verificationOk: verification.ok,
    missingLots: verification.missingLots,
    unexpectedLots: verification.unexpectedLots,
    duplicateLots: verification.duplicateLots,
    duplicatePosts: deduped.duplicates,
    blankLots: verification.blankLots,
    statusShapeErrors: verification.statusShapeErrors,
    unreadablePosts: summary.unreadable,
    needsReviewPosts: summary.needsReview,
    okWithCommentsBothSides: summary.okWithBothSides,
    loginProblem: null,
    dailyCsv: dailyCsvPath,
    sheetCsv: sheetFiles.csvPath,
    sheetXlsx: sheetFiles.xlsxPath,
    aiDescriptions: aiOutcome.summary,
    recheck: batch.recheck ?? null,
    runTimeSeconds: Number(elapsedSeconds),
    testPass: testPassInfo,
  };
  await writeFileAtomic(runReportPath, `${JSON.stringify(runReport, null, 2)}\n`, 0o600);

  const cloudPublish = await publishNightlyFacebookReport({
    reportDate,
    outDir,
    stateDir,
    enabled: !flags['--no-publish'],
  });
  runReport.cloudPublish = cloudPublish;
  await writeFileAtomic(runReportPath, `${JSON.stringify(runReport, null, 2)}\n`, 0o600);

  if (autoMode && discovery) {
    console.log(
      `Discovered posts: ${posts.length} of ${expectedReportCount} expected; discovery shortfall: ${discoveredShortfall}; unresolved closing from feed: ${discovery.unresolvedClosing}`,
    );
  }
  console.log(
    `Posts requested: ${posts.length}; daily rows: ${deduped.rows.length}; duplicate rows skipped: ${deduped.duplicates.length}`,
  );
  console.log(
    `Status counts: ${STATUS_OK} ${verification.statusCounts[STATUS_OK]} | ${STATUS_NO_COMMENTS} ${verification.statusCounts[STATUS_NO_COMMENTS]} | ${STATUS_COULD_NOT_READ} ${verification.statusCounts[STATUS_COULD_NOT_READ]} | ${STATUS_NEEDS_REVIEW} ${verification.statusCounts[STATUS_NEEDS_REVIEW]}`,
  );
  console.log(
    `Missing posts/lots: ${verification.missingLots.length > 0 ? verification.missingLots.join(', ') : 'none'}`,
  );
  console.log(
    `Unexpected lots: ${verification.unexpectedLots.length > 0 ? verification.unexpectedLots.join(', ') : 'none'}`,
  );
  console.log(
    `Couldn’t read posts: ${summary.unreadable.length > 0 ? summary.unreadable.map((entry) => entry.lot_number || entry.post_url).join(', ') : 'none'}`,
  );
  console.log(
    `Needs review posts: ${summary.needsReview.length > 0 ? summary.needsReview.map((entry) => entry.lot_number || entry.post_url).join(', ') : 'none'}`,
  );
  if (batch.recheck) {
    console.log(
      `Recheck: ${batch.recheck.resolved}/${batch.recheck.attempted} resolved after ${batch.recheck.passesRequested} pass(es); still unresolved: ${batch.recheck.unresolved}`,
    );
  }
  console.log('Login problems: none');
  console.log(`Auction sheet (XLSX): ${sheetFiles.xlsxPath}`);
  console.log(`Auction sheet (CSV): ${sheetFiles.csvPath}`);
  console.log(`Detailed daily CSV: ${dailyCsvPath}`);
  console.log(`Run report saved to: ${runReportPath}`);
  console.log(`Run time: ${elapsedSeconds}s`);
  console.log(hasIssues ? 'Nightly status: ISSUES FOUND (see run report)' : 'Nightly status: CLEAN');
  if (hasIssues) {
    process.exitCode = 3;
  }
}

async function main() {
  const [command, ...argv] = process.argv.slice(2);

  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(MAIN_USAGE);
    return;
  }

  switch (command) {
    case 'brain':
      await runBrain(argv);
      return;
    case 'auth':
      await runAuth(argv);
      return;
    case 'login':
      await runLogin(argv);
      return;
    case 'logout':
      await runLogout(argv);
      return;
    case 'discover':
      await runDiscover(argv);
      return;
    case 'test':
      await runTest(argv);
      return;
    case 'check':
      await runCheck(argv);
      return;
    case 'nightly':
      await runNightly(argv);
      return;
    case 'connect':
      await runConnect(argv);
      return;
    case 'publish':
      await runPublish(argv);
      return;
    case 'preview':
      await runPreview(argv);
      return;
    case 'alert':
      await runAlert(argv);
      return;
    case 'thoughts':
      await runThoughts(argv);
      return;
    case 'nightmode':
      await runNightMode(argv);
      return;
    default:
      throw new Error(`Unknown command: ${command}\n\n${MAIN_USAGE}`);
  }
}

main().catch((error) => {
  console.error(`Error: ${error?.message || error}`);
  process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
});
