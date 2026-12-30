/**
 * Project-folder Night Mode runner, launched by the LaunchAgent every 5
 * minutes. Mirrors the Mac app's HeadlessRunner: due check, enable grace,
 * run lock, retries (15 min then hourly), 2-hour timeout, status files, log
 * rotation and blocked-run alerts. No app build required.
 */
import { spawn } from 'node:child_process';
import {
  closeSync,
  createWriteStream,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT } from './paths.js';
import {
  boiseWallTimeToDate,
  formatBoiseDateKey,
  getBoiseParts,
} from '../time.js';
import { publishScraperAlert } from './cloud.js';

export const MAX_ATTEMPTS = 4;
export const RETRY_DELAY_MS = 15 * 60 * 1000;
export const SLOW_RETRY_DELAY_MS = 60 * 60 * 1000;
export const RUN_TIMEOUT_MS = 120 * 60 * 1000;
export const ENABLE_GRACE_MS = 6 * 60 * 60 * 1000;

const COMPLETED_STATES = new Set(['success', 'issues', 'empty']);

function pad(value) {
  return String(value).padStart(2, '0');
}

export function addDaysToDateKey(dateKey, delta) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!match) {
    throw new Error(`Invalid date key: ${dateKey}`);
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + delta));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function latestClosedAuctionDate(now = new Date()) {
  const parts = getBoiseParts(now);
  const todayCutoff = boiseWallTimeToDate({
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: 22,
    minute: 0,
    second: 0,
  });
  const todayKey = formatBoiseDateKey(now);
  return now.getTime() >= todayCutoff.getTime() ? todayKey : addDaysToDateKey(todayKey, -1);
}

export function scheduledRunTime(targetDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(targetDate || ''));
  if (!match) return null;
  return boiseWallTimeToDate({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: 23,
    minute: 5,
    second: 0,
  });
}

export function scheduledRunDue(now = new Date()) {
  const targetDate = latestClosedAuctionDate(now);
  const runTime = scheduledRunTime(targetDate);
  if (!runTime) return { due: false, targetDate };
  return { due: now.getTime() >= runTime.getTime(), targetDate };
}

export function shouldSkipForEnableGrace(targetDate, enabledAt) {
  if (!enabledAt) return false;
  const runTime = scheduledRunTime(targetDate);
  if (!runTime) return false;
  return runTime.getTime() < enabledAt.getTime() - ENABLE_GRACE_MS;
}

export function retryDelayFor(status) {
  const attempts = Number.isInteger(status?.attempts) ? status.attempts : 0;
  return attempts >= MAX_ATTEMPTS ? SLOW_RETRY_DELAY_MS : RETRY_DELAY_MS;
}

export function statusCompleted(status) {
  return COMPLETED_STATES.has(status?.state);
}

function resolveDataDir() {
  return process.env.DISCOUNT_BOISE_DATA_DIR
    ? path.resolve(process.env.DISCOUNT_BOISE_DATA_DIR)
    : PROJECT_ROOT;
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeJsonAtomic(filePath, value) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, filePath);
}

function readJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function acquireRunLock(lockPath) {
  ensureDir(path.dirname(lockPath));
  const myPid = process.pid;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeFileSync(fd, String(myPid));
      closeSync(fd);
      return { path: lockPath, pid: myPid };
    } catch (error) {
      if (error?.code !== 'EEXIST') return null;
      const existingRaw = readFileSync(lockPath, 'utf8').trim();
      const otherPid = Number.parseInt(existingRaw, 10);
      if (processAlive(otherPid)) {
        return null;
      }
      try {
        rmSync(lockPath, { force: true });
      } catch {
        return null;
      }
    }
  }
  return null;
}

function releaseRunLock(lock) {
  try {
    const owner = readFileSync(lock.path, 'utf8').trim();
    if (owner === String(lock.pid)) {
      rmSync(lock.path, { force: true });
    }
  } catch {
    // already gone
  }
}

function rotateLogIfNeeded(logPath) {
  try {
    if (statSync(logPath).size > 8_000_000) {
      const rotated = `${logPath}.1`;
      rmSync(rotated, { force: true });
      renameSync(logPath, rotated);
    }
  } catch {
    // no log yet
  }
}

function projectBrowsersPath() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    return process.env.PLAYWRIGHT_BROWSERS_PATH;
  }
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

function buildEnvironment(dataDir) {
  const env = {
    ...process.env,
    DISCOUNT_BOISE_DATA_DIR: dataDir,
    HOME: process.env.HOME || '',
    USER: process.env.USER || '',
    PATH: process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin',
    LANG: process.env.LANG || 'en_US.UTF-8',
    TZ: 'America/Boise',
  };
  const browsersPath = projectBrowsersPath();
  if (browsersPath) {
    env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
  }
  return env;
}

function terminateTree(child, signal = 'SIGTERM') {
  if (!child?.pid) return;
  try {
    // The child is spawned detached so it leads its own process group.
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // already gone
    }
  }
}

function loginProblemDetails(outputsDir, targetDate) {
  const reportPath = path.join(outputsDir, `facebook-nightly-${targetDate}-run-report.json`);
  const report = readJson(reportPath);
  const problem = report?.loginProblem;
  if (!problem || typeof problem !== 'object') {
    return {
      message: "Facebook login problem — open the Scrubber's Sign In (npm run fb:login).",
      stage: 'nightly',
      postUrl: '',
      detail: 'exit code 2',
    };
  }
  return {
    message: typeof problem.message === 'string' ? problem.message : 'Facebook login problem.',
    stage: typeof report.stage === 'string' ? report.stage : 'nightly',
    postUrl: typeof problem.postUrl === 'string' ? problem.postUrl : '',
    detail: `login problem kind: ${typeof problem.kind === 'string' ? problem.kind : 'unknown'}`,
  };
}

async function sendBlockedAlert({ targetDate, kind, message, stage = '', postUrl = '', detail = '' }) {
  try {
    const result = await publishScraperAlert({
      reportDate: targetDate,
      kind,
      message,
      stage,
      postUrl,
      detail,
      logger: (line) => console.log(line),
    });
    if (result.status === 'uploaded') {
      console.log(`Blocked alert sent to the iPhone app (${kind}) for ${targetDate}.`);
    }
  } catch (error) {
    console.error(`Couldn't send the blocked alert: ${error?.message || error}`);
  }
}

export async function runScheduledNightlyNow({ now = new Date(), force = false } = {}) {
  const dataDir = ensureDir(resolveDataDir());
  const logsDir = ensureDir(path.join(dataDir, 'logs'));
  const stateDir = ensureDir(path.join(dataDir, 'nightly-state'));
  const reportsRoot = ensureDir(path.join(dataDir, 'Reports'));
  const statusURLFor = (date) => path.join(stateDir, `${date}.json`);
  const latestStatusURL = path.join(logsDir, 'nightly-status.json');
  const enabledMarkerPath = path.join(stateDir, 'enabled.json');
  const lockPath = path.join(stateDir, 'run.lock');
  const cliPath = path.join(PROJECT_ROOT, 'src', 'facebook', 'cli.js');

  const due = scheduledRunDue(now);
  const targetDate = due.targetDate;
  if (!force && !due.due) return 0;

  const enabledMarker = readJson(enabledMarkerPath);
  const enabledAt = enabledMarker?.enabledAt ? new Date(enabledMarker.enabledAt) : null;
  if (!force && enabledAt && !Number.isNaN(enabledAt.getTime()) && shouldSkipForEnableGrace(targetDate, enabledAt)) {
    return 0;
  }

  const existing = readJson(statusURLFor(targetDate));
  if (!force && statusCompleted(existing)) return 0;
  if (!force && existing?.state === 'failed') {
    const finishedMs = existing.finishedAt ? Date.parse(existing.finishedAt) : NaN;
    if (Number.isFinite(finishedMs) && now.getTime() - finishedMs < retryDelayFor(existing)) {
      return 0;
    }
  }

  const lock = acquireRunLock(lockPath);
  if (!lock) return 0;
  try {
    const rechecked = readJson(statusURLFor(targetDate));
    if (!force && statusCompleted(rechecked)) return 0;

    const attempt = (rechecked?.attempts ?? existing?.attempts ?? 0) + 1;
    const logPath = path.join(logsDir, `nightly-${targetDate}.log`);
    rotateLogIfNeeded(logPath);
    const outputsDir = ensureDir(path.join(reportsRoot, targetDate));

    const started = new Date();
    const writeStatus = (status) => {
      writeJsonAtomic(statusURLFor(targetDate), status);
      writeJsonAtomic(latestStatusURL, status);
    };
    const status = {
      targetDate,
      state: 'running',
      attempts: attempt,
      startedAt: started.toISOString(),
      finishedAt: null,
      exitCode: null,
      logPath,
      outputsDir,
      message: 'Running auto-discovery and reading lots',
    };
    writeStatus(status);

    const logStream = createWriteStream(logPath, { flags: 'a', mode: 0o600 });
    const writeLog = (text) => logStream.write(text);
    writeLog(`\n===== Discount Boise Scrubber night-mode run #${attempt} started ${started.toISOString()} =====\n`);
    writeLog(`Target auction date: ${targetDate} (Boise); cutoff: 22:00; force: ${force}\n`);
    writeLog(`Output folder: ${outputsDir}\n\n`);

    const args = [
      cliPath,
      'nightly',
      '--auto',
      '--closing',
      `${targetDate} 22:00`,
      '--expected-posts',
      '0',
      '--feed',
      '--max-scrolls',
      '500',
      '--scroll-step-px',
      '1900',
      '--scroll-pause-ms',
      '1100',
      '--allow-unvalidated',
      '--out-dir',
      outputsDir,
      '--delay-ms',
      '3000',
    ];
    const env = buildEnvironment(dataDir);

    let child;
    try {
      child = spawn(process.execPath, args, {
        cwd: dataDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      });
    } catch (error) {
      writeLog(`ERROR: couldn't start nightly CLI: ${error?.message || error}\n`);
      status.state = 'failed';
      status.finishedAt = new Date().toISOString();
      status.exitCode = 1;
      status.message = "Couldn't start the nightly runtime";
      writeStatus(status);
      await sendBlockedAlert({
        targetDate,
        kind: 'runtime-error',
        message: 'The Scrubber runtime could not start.',
        detail: error?.message || 'spawn failed',
      });
      logStream.end();
      return 1;
    }

    child.stdout.on('data', (chunk) => logStream.write(chunk));
    child.stderr.on('data', (chunk) => logStream.write(chunk));
    // Don't let a fast child exit before streams flush.
    child.stdout.resume?.();

    let stopped = false;
    const stopHandler = () => {
      if (stopped) return;
      stopped = true;
      writeLog('\nSTOPPED: Night Mode run was terminated.\n');
      terminateTree(child, 'SIGTERM');
      setTimeout(() => terminateTree(child, 'SIGKILL'), 10_000).unref();
    };
    process.once('SIGTERM', stopHandler);
    process.once('SIGINT', stopHandler);

    let timedOut = false;
    const exitPromise = new Promise((resolve) => {
      let spawnError = null;
      child.on('error', (error) => {
        spawnError = error;
      });
      child.on('close', (code, signal) => {
        resolve({ code: code ?? (signal ? 128 : 0), signal, spawnError });
      });
    });
    const timeout = setTimeout(() => {
      timedOut = true;
      writeLog(`\nTIMEOUT: nightly run exceeded ${Math.round(RUN_TIMEOUT_MS / 60000)} minutes; terminating.\n`);
      terminateTree(child, 'SIGTERM');
      setTimeout(() => terminateTree(child, 'SIGKILL'), 10_000).unref();
    }, RUN_TIMEOUT_MS);

    const outcome = await exitPromise;
    clearTimeout(timeout);
    process.removeListener('SIGTERM', stopHandler);
    process.removeListener('SIGINT', stopHandler);

    const rawExit = timedOut ? 124 : stopped ? 143 : Number(outcome.code ?? 1);
    const finished = new Date();
    const elapsedSeconds = Math.max(0, Math.round((finished.getTime() - started.getTime()) / 1000));
    let state;
    let message;
    if (timedOut) {
      state = 'failed';
      message = `Timed out after ${Math.round(RUN_TIMEOUT_MS / 60000)} minutes`;
    } else if (stopped) {
      state = 'stopped';
      message = 'Stopped before finishing (Night Mode disabled or process terminated)';
    } else if (rawExit === 0) {
      state = 'success';
      message = 'Completed cleanly';
    } else if (rawExit === 3) {
      state = 'issues';
      message = 'Completed with review items or missing lots';
    } else if (rawExit === 2) {
      state = 'failed';
      message = "Facebook login problem — sign in with the Scrubber's Sign In (npm run fb:login)";
    } else if (rawExit === 4) {
      state = 'empty';
      message = 'No auction posts found for this date';
    } else {
      state = 'failed';
      message = `Nightly run failed with exit code ${rawExit}`;
    }

    status.state = state;
    status.finishedAt = finished.toISOString();
    status.exitCode = rawExit;
    status.message = message;
    writeStatus(status);

    if (timedOut) {
      await sendBlockedAlert({
        targetDate,
        kind: 'timeout',
        message: `The nightly run timed out after ${Math.round(RUN_TIMEOUT_MS / 60000)} minutes.`,
        stage: 'nightly',
        detail: 'exit code 124',
      });
    } else if (!stopped) {
      if (rawExit === 2) {
        const problem = loginProblemDetails(outputsDir, targetDate);
        await sendBlockedAlert({
          targetDate,
          kind: 'login-problem',
          message: problem.message,
          stage: problem.stage,
          postUrl: problem.postUrl,
          detail: problem.detail,
        });
      } else if (rawExit === 4) {
        await sendBlockedAlert({
          targetDate,
          kind: 'no-posts',
          message: `No auction posts were found for ${targetDate}.`,
          stage: 'auto-discovery',
          detail: 'exit code 4',
        });
      } else if (rawExit !== 0 && rawExit !== 3) {
        await sendBlockedAlert({
          targetDate,
          kind: 'nightly-failed',
          message: `Nightly run failed with exit code ${rawExit}.`,
          stage: 'nightly',
          detail: `exit code ${rawExit}; see ${path.basename(logPath)}`,
        });
      }
    }

    writeLog(`\nNightly run finished with exit code ${rawExit} (${state}) in ${elapsedSeconds}s. Log: ${logPath}\n`);
    logStream.end();
    await new Promise((resolve) => logStream.once('close', resolve));
    console.log(
      `Nightly ${targetDate} attempt ${attempt} finished: ${state} (exit ${rawExit}) in ${elapsedSeconds}s. Log: ${logPath}`,
    );
    return rawExit;
  } finally {
    releaseRunLock(lock);
  }
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  runScheduledNightlyNow()
    .then((code) => {
      process.exitCode = Number.isInteger(code) ? code : 0;
    })
    .catch((error) => {
      console.error(`Nightly daemon error: ${error?.message || error}`);
      process.exitCode = 1;
    });
}
