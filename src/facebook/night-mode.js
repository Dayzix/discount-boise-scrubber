import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const NIGHT_MODE_LABEL = 'com.discountboise.scrubber.nightly';
export const NIGHT_MODE_HOUR = 23;
export const NIGHT_MODE_MINUTE = 5;
export const NIGHT_MODE_HEARTBEAT_SECONDS = 300;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolvePaths({
  homeDir = os.homedir(),
  launchAgentsDir = null,
  dataDir,
  logsDir = null,
}) {
  const baseAgents = launchAgentsDir ?? path.join(homeDir, 'Library', 'LaunchAgents');
  const baseLogs = logsDir ?? path.join(dataDir, 'logs');
  return {
    homeDir,
    launchAgentsDir: baseAgents,
    plistPath: path.join(baseAgents, `${NIGHT_MODE_LABEL}.plist`),
    logsDir: baseLogs,
    stdoutLog: path.join(baseLogs, 'launchd.out.log'),
    stderrLog: path.join(baseLogs, 'launchd.err.log'),
    nightlyStateDir: path.join(dataDir, 'nightly-state'),
    enabledMarkerPath: path.join(dataDir, 'nightly-state', 'enabled.json'),
  };
}

export function nightModePlist({
  executablePath,
  dataDir,
  browsersPath = '',
  projectRoot = '',
  homeDir = os.homedir(),
  userName = os.userInfo().username,
  logsDir = null,
  launchAgentsDir = null,
}) {
  if (!executablePath) {
    throw new Error('executablePath is required to build the night-mode LaunchAgent.');
  }
  if (!dataDir) {
    throw new Error('dataDir is required to build the night-mode LaunchAgent.');
  }
  const paths = resolvePaths({ homeDir, launchAgentsDir, dataDir, logsDir });

  const env = {
    DISCOUNT_BOISE_DATA_DIR: dataDir,
    HOME: homeDir,
    USER: userName,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin',
    LANG: 'en_US.UTF-8',
    TZ: 'America/Boise',
  };
  if (browsersPath) {
    env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
  }

  const envXml = Object.entries(env)
    .map(([key, value]) => `    <key>${xmlEscape(key)}</key>\n    <string>${xmlEscape(value)}</string>`)
    .join('\n');

  const programArguments = projectRoot
    ? [
        executablePath,
        path.join(projectRoot, 'src', 'facebook', 'nightly-daemon.js'),
      ]
    : [executablePath, '--run-nightly-cli'];
  const programArgumentsXml = programArguments
    .map((value) => `    <string>${xmlEscape(value)}</string>`)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(NIGHT_MODE_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
${programArgumentsXml}
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(dataDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${NIGHT_MODE_HOUR}</integer>
    <key>Minute</key>
    <integer>${NIGHT_MODE_MINUTE}</integer>
  </dict>
  <key>StartInterval</key>
  <integer>${NIGHT_MODE_HEARTBEAT_SECONDS}</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${xmlEscape(paths.stdoutLog)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(paths.stderrLog)}</string>
</dict>
</plist>
`;
}

export function nextNightRun(now = new Date()) {
  const next = new Date(now.getTime());
  next.setHours(NIGHT_MODE_HOUR, NIGHT_MODE_MINUTE, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  const sameDay = next.toDateString() === now.toDateString();
  return {
    epochMs: next.getTime(),
    iso: next.toISOString(),
    label: `${sameDay ? 'Tonight' : 'Tomorrow'} at 11:05 PM`,
  };
}

export function defaultLaunchctlRunner(args) {
  const result = spawnSync('/bin/launchctl', args, { encoding: 'utf8' });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? result.error.message : '',
  };
}

function launchctlTarget(uid = process.getuid()) {
  return `gui/${uid}/${NIGHT_MODE_LABEL}`;
}

function safeReaddir(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function latestScheduledLog(logsDir) {
  const candidates = safeReaddir(logsDir)
    .filter((name) => /^nightly-\d{4}-\d{2}-\d{2}\.log$/.test(name))
    .sort();
  if (candidates.length === 0) {
    return { latestLog: null, lastRunAt: null };
  }
  const latestLog = candidates[candidates.length - 1];
  try {
    const stats = statSync(path.join(logsDir, latestLog));
    return { latestLog, lastRunAt: new Date(stats.mtimeMs).toISOString() };
  } catch {
    return { latestLog, lastRunAt: null };
  }
}

function readScheduledRunStatus(logsDir) {
  const statusPath = path.join(logsDir, 'nightly-status.json');
  if (!existsSync(statusPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(statusPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function readNightModeStatus({
  executablePath,
  dataDir,
  browsersPath = '',
  projectRoot = '',
  homeDir = os.homedir(),
  userName = os.userInfo().username,
  logsDir = null,
  launchAgentsDir = null,
  now = new Date(),
  runner = defaultLaunchctlRunner,
  macTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '',
}) {
  const paths = resolvePaths({ homeDir, launchAgentsDir, dataDir, logsDir });
  const plistExists = existsSync(paths.plistPath);
  let matchesCurrentApp = false;
  if (plistExists) {
    if (!executablePath) {
      matchesCurrentApp = true;
    } else {
      try {
        const expectedContent = nightModePlist({
          executablePath,
          dataDir,
          browsersPath,
          projectRoot,
          homeDir,
          userName,
          logsDir,
          launchAgentsDir,
        });
        matchesCurrentApp = readFileSync(paths.plistPath, 'utf8') === expectedContent;
      } catch {
        matchesCurrentApp = false;
      }
    }
  }
  const printResult = runner(['print', launchctlTarget()]);
  const loaded = printResult.status === 0;
  const nextRun = nextNightRun(now);
  const logs = latestScheduledLog(paths.logsDir);
  const lastScheduledRun = readScheduledRunStatus(paths.logsDir);

  return {
    enabled: plistExists && loaded && matchesCurrentApp,
    loaded,
    plistExists,
    matchesCurrentApp,
    label: NIGHT_MODE_LABEL,
    plistPath: paths.plistPath,
    logsDir: paths.logsDir,
    schedule: 'Daily at 11:05 PM',
    nextRunIso: nextRun.iso,
    nextRunEpochMs: nextRun.epochMs,
    nextRunLabel: nextRun.label,
    macTimeZone,
    boiseAligned: macTimeZone === 'America/Boise',
    latestLog: logs.latestLog,
    lastRunAt: logs.lastRunAt,
    lastScheduledRun,
  };
}

async function writePlistAtomic(plistPath, content) {
  await mkdir(path.dirname(plistPath), { recursive: true });
  const temporaryPath = `${plistPath}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, content, { encoding: 'utf8', mode: 0o644 });
    await chmod(temporaryPath, 0o644).catch(() => {});
    await rename(temporaryPath, plistPath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function enableNightMode(options) {
  const {
    runner = defaultLaunchctlRunner,
    logsDir = null,
    launchAgentsDir = null,
  } = options;
  const paths = resolvePaths({
    homeDir: options.homeDir ?? os.homedir(),
    launchAgentsDir,
    dataDir: options.dataDir,
    logsDir,
  });
  const content = nightModePlist(options);
  await mkdir(paths.logsDir, { recursive: true });
  await writePlistAtomic(paths.plistPath, content);
  runner(['bootout', launchctlTarget()]);

  let createdMarker = false;
  if (!existsSync(paths.enabledMarkerPath)) {
    await mkdir(paths.nightlyStateDir, { recursive: true });
    await writeFile(
      paths.enabledMarkerPath,
      `${JSON.stringify({ enabledAt: new Date().toISOString() }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
    createdMarker = true;
  }

  let boot = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    boot = runner(['bootstrap', `gui/${process.getuid()}`, paths.plistPath]);
    if (boot.status === 0) {
      break;
    }
    await delay(100 * (attempt + 1));
  }
  if (!boot || boot.status !== 0) {
    if (createdMarker) {
      await rm(paths.enabledMarkerPath, { force: true }).catch(() => {});
    }
    throw new Error(
      `Couldn't load the night-mode LaunchAgent: ${(boot?.stderr || boot?.stdout || boot?.error || 'launchctl bootstrap failed').trim()}`,
    );
  }
  const status = readNightModeStatus({ ...options, runner });
  if (!status.loaded) {
    if (createdMarker) {
      await rm(paths.enabledMarkerPath, { force: true }).catch(() => {});
    }
    throw new Error('Night-mode LaunchAgent was written but launchctl did not report it as loaded.');
  }
  return status;
}

export async function disableNightMode(options) {
  const {
    runner = defaultLaunchctlRunner,
    logsDir = null,
    launchAgentsDir = null,
  } = options;
  const paths = resolvePaths({
    homeDir: options.homeDir ?? os.homedir(),
    launchAgentsDir,
    dataDir: options.dataDir,
    logsDir,
  });
  runner(['bootout', launchctlTarget()]);
  await rm(paths.plistPath, { force: true });
  await rm(paths.enabledMarkerPath, { force: true });
  let status = readNightModeStatus({ ...options, runner });
  for (let attempt = 0; attempt < 8 && status.loaded; attempt += 1) {
    await delay(100);
    status = readNightModeStatus({ ...options, runner });
  }
  if (status.loaded) {
    throw new Error('launchctl still reports the night-mode LaunchAgent as loaded; log out or reboot, then remove it again.');
  }
  return status;
}

export async function repairNightModeIfNeeded(options) {
  const status = readNightModeStatus(options);
  if (status.plistExists && (!status.loaded || !status.matchesCurrentApp)) {
    return enableNightMode(options);
  }
  return status;
}
