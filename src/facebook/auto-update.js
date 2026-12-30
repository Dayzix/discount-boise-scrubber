/**
 * Auto-updater for the installed Scrubber app (launchd, every few minutes).
 *
 * The installed app keeps a managed project folder under its Application
 * Support data dir. This script polls the public GitHub repo's main branch,
 * downloads the source tarball when the commit changes, verifies syntax and
 * dependencies, and atomically swaps the managed `src/` folder. The visible
 * Swift UI binary is unchanged; all scraper / sync / alert logic updates
 * without a rebuild or any human action on the Mac.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_UPDATE_REPO = 'Dayzix/discount-boise-scrubber';
export const DEFAULT_UPDATE_BRANCH = 'main';

function resolvePaths(options = {}) {
  const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const projectRoot = options.projectRoot
    ? path.resolve(options.projectRoot)
    : scriptRoot;
  const dataDir = options.dataDir
    ? path.resolve(options.dataDir)
    : process.env.DISCOUNT_BOISE_DATA_DIR
      ? path.resolve(process.env.DISCOUNT_BOISE_DATA_DIR)
      : path.dirname(projectRoot);
  return { projectRoot, dataDir };
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, filePath);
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

function nightlyRunInProgress(dataDir, projectRoot) {
  for (const base of [dataDir, projectRoot]) {
    const lockPath = path.join(base, 'nightly-state', 'run.lock');
    if (!existsSync(lockPath)) continue;
    try {
      const pid = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10);
      if (processAlive(pid)) return true;
    } catch {
      // ignore malformed lock
    }
  }
  return false;
}

function dependenciesSignature(projectRoot) {
  const pkg = readJsonFile(path.join(projectRoot, 'package.json'));
  if (!pkg) return null;
  return JSON.stringify({
    dependencies: pkg.dependencies ?? {},
    devDependencies: pkg.devDependencies ?? {},
  });
}

async function fetchLatestCommit({ repo, branch, state, fetchImpl }) {
  const headers = {
    'User-Agent': 'DiscountBoiseScrubberUpdater',
    Accept: 'application/vnd.github+json',
  };
  if (state?.etag) headers['If-None-Match'] = state.etag;
  const response = await fetchImpl(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`,
    { headers, signal: AbortSignal.timeout(15_000) }
  );
  if (response.status === 304) {
    return { sha: state.lastSha ?? '', etag: state.etag ?? '', unchanged: true };
  }
  if (!response.ok) {
    throw new Error(`GitHub commit check failed: HTTP ${response.status}`);
  }
  const body = await response.json();
  if (!body || typeof body.sha !== 'string' || !/^[0-9a-f]{40}$/.test(body.sha)) {
    throw new Error('GitHub commit check returned no commit sha.');
  }
  return { sha: body.sha, etag: response.headers.get('etag') ?? '', unchanged: false };
}

async function downloadTarball({ repo, branch, destination, fetchImpl }) {
  const response = await fetchImpl(
    `https://github.com/${repo}/archive/refs/heads/${encodeURIComponent(branch)}.tar.gz`,
    {
      headers: { 'User-Agent': 'DiscountBoiseScrubberUpdater' },
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000),
    }
  );
  if (!response.ok) {
    throw new Error(`GitHub source download failed: HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0 || buffer.length > 40_000_000) {
    throw new Error(`GitHub source download size is unexpected (${buffer.length} bytes).`);
  }
  writeFileSync(destination, buffer);
}

function extractTarball(archivePath, extractDir) {
  mkdirSync(extractDir, { recursive: true });
  const tar = spawnSync('/usr/bin/tar', ['-xzf', archivePath, '-C', extractDir], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (tar.status !== 0) {
    throw new Error(`Could not extract update: ${(tar.stderr || tar.stdout || 'tar failed').trim()}`);
  }
  const entries = readdirSync(extractDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  for (const entry of entries) {
    const candidate = path.join(extractDir, entry.name);
    if (existsSync(path.join(candidate, 'src', 'facebook', 'cli.js'))) {
      return candidate;
    }
  }
  throw new Error('The downloaded update does not contain src/facebook/cli.js.');
}

function syntaxCheck(newRoot) {
  const files = [
    'src/facebook/cli.js',
    'src/facebook/cloud.js',
    'src/facebook/auto-update.js',
    'src/facebook/nightly-daemon.js',
  ];
  for (const relative of files) {
    const filePath = path.join(newRoot, relative);
    if (!existsSync(filePath)) continue;
    const result = spawnSync(process.execPath, ['--check', filePath], {
      encoding: 'utf8',
      timeout: 20_000,
    });
    if (result.status !== 0) {
      throw new Error(`Syntax check failed for ${relative}: ${(result.stderr || '').trim()}`);
    }
  }
}

function swapSourceFolder(projectRoot, extractedRoot) {
  const currentSrc = path.join(projectRoot, 'src');
  const nextSrc = path.join(extractedRoot, 'src');
  const staging = path.join(projectRoot, `.src-next-${process.pid}`);
  const previous = path.join(projectRoot, `.src-old-${process.pid}`);
  rmSync(staging, { recursive: true, force: true });
  rmSync(previous, { recursive: true, force: true });
  cpSync(nextSrc, staging, { recursive: true });
  let movedOld = false;
  try {
    if (existsSync(currentSrc)) {
      renameSync(currentSrc, previous);
      movedOld = true;
    }
    renameSync(staging, currentSrc);
  } catch (error) {
    if (movedOld && !existsSync(currentSrc) && existsSync(previous)) {
      try {
        renameSync(previous, currentSrc);
      } catch {
        // leave the failed state visible to the log
      }
    }
    throw error;
  } finally {
    rmSync(previous, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
  }
}

export async function runAutoUpdate(options = {}) {
  const repo = options.repo || process.env.SCRUBBER_UPDATE_REPO || DEFAULT_UPDATE_REPO;
  const branch = options.branch || process.env.SCRUBBER_UPDATE_BRANCH || DEFAULT_UPDATE_BRANCH;
  const fetchImpl = options.fetchImpl || fetch;
  const logger = options.logger || ((line) => console.log(line));
  const { projectRoot, dataDir } = resolvePaths(options);
  const statePath = path.join(dataDir, 'updater-state.json');
  const state = readJsonFile(statePath) || {};

  if (options.force) {
    delete state.etag;
  }
  if (nightlyRunInProgress(dataDir, projectRoot)) {
    logger('Updater: skipped because a nightly run is in progress.');
    return { status: 'skipped-running', sha: state.lastSha ?? null };
  }

  const latest = await fetchLatestCommit({ repo, branch, state, fetchImpl });
  if (latest.unchanged || (latest.sha && latest.sha === state.lastSha)) {
    if (latest.etag && latest.etag !== state.etag) {
      writeJsonAtomic(statePath, { ...state, etag: latest.etag, checkedAt: new Date().toISOString() });
    }
    return { status: 'up-to-date', sha: state.lastSha ?? null };
  }
  if (state.blockedSha === latest.sha && !options.force) {
    return { status: 'blocked-same-commit', sha: latest.sha };
  }

  mkdirSync(dataDir, { recursive: true });
  const tempRoot = mkdtempSync(path.join(dataDir, 'updater-tmp-'));
  try {
    const archivePath = path.join(tempRoot, 'update.tar.gz');
    const extractDir = path.join(tempRoot, 'extract');
    await downloadTarball({ repo, branch, destination: archivePath, fetchImpl });
    const extractedRoot = extractTarball(archivePath, extractDir);

    const localDeps = dependenciesSignature(projectRoot);
    const incomingDeps = dependenciesSignature(extractedRoot);
    if (localDeps && incomingDeps && localDeps !== incomingDeps) {
      writeJsonAtomic(statePath, {
        ...state,
        etag: latest.etag,
        blockedSha: latest.sha,
        blockedAt: new Date().toISOString(),
        lastResult: 'dependency-change',
        checkedAt: new Date().toISOString(),
      });
      logger('Updater: skipped — the new version changes npm dependencies; install the new DMG for this one.');
      return { status: 'skipped-dependencies', sha: latest.sha };
    }

    syntaxCheck(extractedRoot);
    swapSourceFolder(projectRoot, extractedRoot);
    writeJsonAtomic(statePath, {
      etag: latest.etag,
      lastSha: latest.sha,
      updatedAt: new Date().toISOString(),
      lastResult: 'updated',
      checkedAt: new Date().toISOString(),
    });
    logger(`Updater: applied source update ${latest.sha.slice(0, 12)}.`);
    return { status: 'updated', sha: latest.sha };
  } catch (error) {
    writeJsonAtomic(statePath, {
      ...state,
      lastErrorAt: new Date().toISOString(),
      lastError: String(error?.message || error),
      checkedAt: new Date().toISOString(),
    });
    logger(`Updater: update failed — ${error?.message || error}`);
    return { status: 'error', error: String(error?.message || error) };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  runAutoUpdate()
    .then((result) => {
      if (result.status === 'error') process.exitCode = 1;
    })
    .catch((error) => {
      console.error(`Updater error: ${error?.message || error}`);
      process.exitCode = 1;
    });
}
