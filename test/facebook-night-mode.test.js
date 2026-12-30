import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  NIGHT_MODE_LABEL,
  disableNightMode,
  enableNightMode,
  nextNightRun,
  nightModePlist,
  readNightModeStatus,
  repairNightModeIfNeeded,
} from '../src/facebook/night-mode.js';

async function tempHome() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'night-mode-test-'));
  return dir;
}

function fakeLaunchctl(initialLoaded = false) {
  const state = { loaded: initialLoaded, calls: [] };
  const runner = (args) => {
    state.calls.push(args);
    if (args[0] === 'print') {
      return state.loaded
        ? { status: 0, stdout: 'loaded', stderr: '', error: '' }
        : { status: 113, stdout: '', stderr: 'not loaded', error: '' };
    }
    if (args[0] === 'bootstrap') {
      state.loaded = true;
      return { status: 0, stdout: '', stderr: '', error: '' };
    }
    if (args[0] === 'bootout') {
      state.loaded = false;
      return { status: 0, stdout: '', stderr: '', error: '' };
    }
    return { status: 1, stdout: '', stderr: `unexpected ${args.join(' ')}`, error: '' };
  };
  return { state, runner };
}

function baseOptions(homeDir, overrides = {}) {
  const dataDir = path.join(homeDir, 'App Support', 'Scrubber');
  return {
    executablePath: '/Applications/Discount Boise Scrubber.app/Contents/MacOS/DiscountBoiseScrubber',
    dataDir,
    browsersPath: '/Applications/Discount Boise Scrubber.app/Contents/Resources/ms-playwright',
    homeDir,
    userName: 'tester',
    ...overrides,
  };
}

test('nightModePlist builds a daily 23:05 LaunchAgent that runs the app headless', () => {
  const plist = nightModePlist({
    executablePath: '/Applications/Discount Boise Scrubber.app/Contents/MacOS/DiscountBoiseScrubber',
    dataDir: '/Users/test/Library/Application Support/Discount Boise Scrubber',
    browsersPath: '/Applications/Discount Boise Scrubber.app/Contents/Resources/ms-playwright',
    homeDir: '/Users/test',
    userName: 'tester',
  });
  assert.match(plist, new RegExp(`<string>${NIGHT_MODE_LABEL}</string>`));
  assert.match(plist, /<string>--run-nightly-cli<\/string>/);
  assert.match(plist, /<key>Hour<\/key>\s*<integer>23<\/integer>/);
  assert.match(plist, /<key>Minute<\/key>\s*<integer>5<\/integer>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>StartInterval<\/key>\s*<integer>300<\/integer>/);
  assert.match(plist, /<key>TZ<\/key>\s*<string>America\/Boise<\/string>/);
  assert.match(plist, /DISCOUNT_BOISE_DATA_DIR/);
  assert.match(plist, /PLAYWRIGHT_BROWSERS_PATH/);
  assert.match(plist, /launchd\.out\.log/);
  assert.match(plist, /launchd\.err\.log/);
});

test('nightModePlist escapes XML-sensitive paths', () => {
  const plist = nightModePlist({
    executablePath: '/Applications/A & B/Scrubber.app/Contents/MacOS/Scrubber',
    dataDir: '/Users/test/App <Support>',
    homeDir: '/Users/test',
    userName: 'tester',
  });
  assert.match(plist, /A &amp; B/);
  assert.match(plist, /App &lt;Support&gt;/);
  assert.doesNotMatch(plist, /A & B/);
});

test('nextNightRun picks tonight before 23:05 and tomorrow after it', () => {
  const before = new Date(2026, 11, 28, 22, 30, 0, 0);
  const tonight = nextNightRun(before);
  assert.equal(tonight.label, 'Tonight at 11:05 PM');
  assert.equal(new Date(tonight.epochMs).getHours(), 23);
  assert.equal(new Date(tonight.epochMs).getMinutes(), 5);

  const after = new Date(2026, 11, 28, 23, 6, 0, 0);
  const tomorrow = nextNightRun(after);
  assert.equal(tomorrow.label, 'Tomorrow at 11:05 PM');
  assert.equal(tomorrow.epochMs - after.getTime(), (23 * 60 + 59) * 60 * 1000 + 0);
});

test('readNightModeStatus reports disabled, timezone alignment, and next run', async () => {
  const home = await tempHome();
  try {
    const { runner, state } = fakeLaunchctl(false);
    const status = readNightModeStatus({
      ...baseOptions(home),
      runner,
      now: new Date(2026, 11, 28, 22, 30),
      macTimeZone: 'America/Boise',
    });
    assert.equal(status.enabled, false);
    assert.equal(status.loaded, false);
    assert.equal(status.plistExists, false);
    assert.equal(status.matchesCurrentApp, false);
    assert.equal(status.schedule, 'Daily at 11:05 PM');
    assert.equal(status.nextRunLabel, 'Tonight at 11:05 PM');
    assert.equal(status.boiseAligned, true);
    assert.equal(status.latestLog, null);
    assert.equal(status.lastScheduledRun, null);
    assert.equal(state.loaded, false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('readNightModeStatus warns when the Mac is not on Boise time', async () => {
  const home = await tempHome();
  try {
    const { runner } = fakeLaunchctl(false);
    const status = readNightModeStatus({
      ...baseOptions(home),
      runner,
      macTimeZone: 'America/New_York',
    });
    assert.equal(status.boiseAligned, false);
    assert.equal(status.macTimeZone, 'America/New_York');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('enableNightMode writes and loads the LaunchAgent, and disableNightMode removes it', async () => {
  const home = await tempHome();
  try {
    const { runner, state } = fakeLaunchctl(false);
    const options = { ...baseOptions(home), runner };

    const enabled = await enableNightMode(options);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.loaded, true);
    assert.equal(enabled.plistExists, true);
    assert.equal(enabled.matchesCurrentApp, true);
    assert.equal(existsSync(enabled.plistPath), true);
    const markerPath = path.join(options.dataDir, 'nightly-state', 'enabled.json');
    assert.equal(existsSync(markerPath), true);
    const marker = JSON.parse(await readFile(markerPath, 'utf8'));
    assert.ok(marker.enabledAt);
    assert.equal(enabled.plistPath, path.join(home, 'Library', 'LaunchAgents', `${NIGHT_MODE_LABEL}.plist`));
    assert.deepEqual(state.calls.filter((call) => call[0] === 'bootstrap').length, 1);

    const content = await readFile(enabled.plistPath, 'utf8');
    assert.match(content, /--run-nightly-cli/);
    assert.match(content, /<key>Hour<\/key>\s*<integer>23<\/integer>/);

    const disabled = await disableNightMode(options);
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.loaded, false);
    assert.equal(disabled.plistExists, false);
    assert.equal(existsSync(enabled.plistPath), false);
    assert.equal(existsSync(markerPath), false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('status and disable work without an executable path', async () => {
  const home = await tempHome();
  try {
    const { runner } = fakeLaunchctl(false);
    const options = { ...baseOptions(home), runner, executablePath: '' };
    const status = readNightModeStatus(options);
    assert.equal(status.enabled, false);
    assert.equal(status.plistExists, false);
    const disabled = await disableNightMode(options);
    assert.equal(disabled.enabled, false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('disableNightMode throws if launchctl still reports the agent as loaded', async () => {
  const home = await tempHome();
  try {
    const runner = (args) => {
      if (args[0] === 'print') {
        return { status: 0, stdout: 'loaded', stderr: '', error: '' };
      }
      return { status: 0, stdout: '', stderr: '', error: '' };
    };
    await assert.rejects(
      () => disableNightMode({ ...baseOptions(home), runner }),
      /still reports the night-mode LaunchAgent as loaded/,
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('status surfaces the latest scheduled run summary', async () => {
  const home = await tempHome();
  try {
    const options = baseOptions(home);
    const logsDir = path.join(options.dataDir, 'logs');
    await mkdir(logsDir, { recursive: true });
    await writeFile(
      path.join(logsDir, 'nightly-status.json'),
      JSON.stringify({ targetDate: '2026-12-28', state: 'success', attempts: 1, exitCode: 0 }),
      'utf8',
    );
    const { runner } = fakeLaunchctl(false);
    const status = readNightModeStatus({ ...options, runner });
    assert.equal(status.lastScheduledRun.targetDate, '2026-12-28');
    assert.equal(status.lastScheduledRun.state, 'success');
    assert.equal(status.lastScheduledRun.exitCode, 0);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('status ignores a corrupt scheduled-run summary file', async () => {
  const home = await tempHome();
  try {
    const options = baseOptions(home);
    const logsDir = path.join(options.dataDir, 'logs');
    await mkdir(logsDir, { recursive: true });
    await writeFile(path.join(logsDir, 'nightly-status.json'), '{not json', 'utf8');
    const { runner } = fakeLaunchctl(false);
    const status = readNightModeStatus({ ...options, runner });
    assert.equal(status.lastScheduledRun, null);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('enableNightMode surfaces launchctl bootstrap failure', async () => {
  const home = await tempHome();
  try {
    const runner = (args) => {
      if (args[0] === 'bootstrap') {
        return { status: 1, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error', error: '' };
      }
      return { status: 113, stdout: '', stderr: 'not found', error: '' };
    };
    await assert.rejects(
      () => enableNightMode({ ...baseOptions(home), runner }),
      /Couldn't load the night-mode LaunchAgent: Bootstrap failed/,
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('repairNightModeIfNeeded rewrites an agent that points at an old app path', async () => {
  const home = await tempHome();
  try {
    const { runner, state } = fakeLaunchctl(false);
    const options = baseOptions(home);
    const oldPlist = nightModePlist({ ...options, executablePath: '/Users/test/Old App.app/Contents/MacOS/Scrubber' });
    const launchAgentsDir = path.join(home, 'Library', 'LaunchAgents');
    await mkdir(launchAgentsDir, { recursive: true });
    const plistPath = path.join(launchAgentsDir, `${NIGHT_MODE_LABEL}.plist`);
    await writeFile(plistPath, oldPlist, 'utf8');

    const before = readNightModeStatus({ ...options, runner });
    assert.equal(before.plistExists, true);
    assert.equal(before.loaded, false);
    assert.equal(before.matchesCurrentApp, false);
    assert.equal(before.enabled, false);

    const repaired = await repairNightModeIfNeeded({ ...options, runner });
    assert.equal(repaired.enabled, true);
    assert.equal(repaired.loaded, true);
    assert.equal(repaired.matchesCurrentApp, true);
    const content = await readFile(plistPath, 'utf8');
    assert.match(content, /Applications\/Discount Boise Scrubber\.app/);
    assert.doesNotMatch(content, /Old App\.app/);
    assert.equal(state.loaded, true);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('repairNightModeIfNeeded preserves the original enabledAt marker', async () => {
  const home = await tempHome();
  try {
    const { runner } = fakeLaunchctl(false);
    const options = { ...baseOptions(home), runner };
    await enableNightMode(options);
    const markerPath = path.join(options.dataDir, 'nightly-state', 'enabled.json');
    const original = await readFile(markerPath, 'utf8');
    await repairNightModeIfNeeded(options);
    const after = await readFile(markerPath, 'utf8');
    assert.equal(after, original);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('repairNightModeIfNeeded leaves Night Mode off when no plist exists', async () => {
  const home = await tempHome();
  try {
    const { runner, state } = fakeLaunchctl(false);
    const options = { ...baseOptions(home), runner };
    const status = await repairNightModeIfNeeded(options);
    assert.equal(status.enabled, false);
    assert.equal(status.plistExists, false);
    assert.equal(state.calls.some((call) => call[0] === 'bootstrap'), false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('status reports latest dated scheduled log and its timestamp', async () => {
  const home = await tempHome();
  try {
    const options = baseOptions(home);
    const logsDir = path.join(options.dataDir, 'logs');
    await mkdir(logsDir, { recursive: true });
    await writeFile(path.join(logsDir, 'nightly-2026-12-26.log'), 'old', 'utf8');
    await writeFile(path.join(logsDir, 'nightly-2026-12-27.log'), 'new', 'utf8');
    const { runner } = fakeLaunchctl(false);
    const status = readNightModeStatus({ ...options, runner });
    assert.equal(status.latestLog, 'nightly-2026-12-27.log');
    assert.ok(status.lastRunAt);
    assert.equal(status.logsDir, logsDir);
    assert.equal(status.lastScheduledRun, null);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
