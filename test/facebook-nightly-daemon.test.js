import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ATTEMPTS,
  RETRY_DELAY_MS,
  SLOW_RETRY_DELAY_MS,
  latestClosedAuctionDate,
  retryDelayFor,
  scheduledRunDue,
  scheduledRunTime,
  shouldSkipForEnableGrace,
  statusCompleted,
} from '../src/facebook/nightly-daemon.js';
import { nightModePlist } from '../src/facebook/night-mode.js';
import { boiseWallTimeToDate } from '../src/time.js';

function boiseTime(year, month, day, hour, minute, second = 0) {
  return boiseWallTimeToDate({ year, month, day, hour, minute, second });
}

test('project-folder scheduler targets the same Boise auction night as the app', () => {
  const lateEvening = boiseTime(2026, 12, 28, 22, 30);
  assert.equal(latestClosedAuctionDate(lateEvening), '2026-12-28');
  assert.equal(scheduledRunDue(lateEvening).due, false);

  const runTime = boiseTime(2026, 12, 28, 23, 5);
  assert.equal(latestClosedAuctionDate(runTime), '2026-12-28');
  assert.equal(scheduledRunDue(runTime).due, true);

  const afterMidnight = boiseTime(2026, 12, 29, 0, 30);
  assert.equal(latestClosedAuctionDate(afterMidnight), '2026-12-28');
  assert.equal(scheduledRunDue(afterMidnight).due, true);

  const beforeClose = boiseTime(2026, 12, 28, 21, 59);
  assert.equal(latestClosedAuctionDate(beforeClose), '2026-12-27');
  assert.equal(scheduledRunDue(beforeClose).due, true);
  assert.equal(scheduledRunTime('2026-12-28')?.toISOString(), '2026-12-29T06:05:00.000Z');
});

test('enable grace skips an old night but catches up tonight and last night', () => {
  const lateEvening = boiseTime(2026, 12, 28, 22, 30);
  const justAfterRun = boiseTime(2026, 12, 28, 23, 30);
  const afterMidnight = boiseTime(2026, 12, 29, 0, 30);
  const nextMorning = boiseTime(2026, 12, 29, 10, 0);

  assert.equal(shouldSkipForEnableGrace('2026-12-27', lateEvening), true);
  assert.equal(shouldSkipForEnableGrace('2026-12-28', justAfterRun), false);
  assert.equal(shouldSkipForEnableGrace('2026-12-28', afterMidnight), false);
  assert.equal(shouldSkipForEnableGrace('2026-12-28', nextMorning), true);
  assert.equal(shouldSkipForEnableGrace('2026-12-28', null), false);
});

test('failed nights retry quickly then hourly until the next cutoff', () => {
  assert.equal(MAX_ATTEMPTS, 4);
  assert.equal(retryDelayFor({ attempts: 1 }), RETRY_DELAY_MS);
  assert.equal(retryDelayFor({ attempts: MAX_ATTEMPTS }), SLOW_RETRY_DELAY_MS);
  assert.equal(statusCompleted({ state: 'success' }), true);
  assert.equal(statusCompleted({ state: 'issues' }), true);
  assert.equal(statusCompleted({ state: 'empty' }), true);
  assert.equal(statusCompleted({ state: 'failed' }), false);
  assert.equal(statusCompleted({ state: 'running' }), false);
  assert.equal(statusCompleted(null), false);
});

test('project-mode LaunchAgent runs nightly-daemon.js with the Node runtime', () => {
  const plist = nightModePlist({
    executablePath: '/usr/local/bin/node',
    dataDir: '/Users/test/scrubber',
    projectRoot: '/Users/test/Facebook Group Scrub',
    browsersPath: '/Users/test/Facebook Group Scrub/playwright-browsers',
    homeDir: '/Users/test',
    userName: 'test',
  });
  assert.match(plist, /<string>\/usr\/local\/bin\/node<\/string>/);
  assert.match(
    plist,
    /<string>\/Users\/test\/Facebook Group Scrub\/src\/facebook\/nightly-daemon\.js<\/string>/
  );
  assert.doesNotMatch(plist, /--run-nightly-cli/);
  assert.match(plist, /PLAYWRIGHT_BROWSERS_PATH/);
  assert.match(plist, /DISCOUNT_BOISE_DATA_DIR/);

  const appMode = nightModePlist({
    executablePath: '/Applications/Discount Boise Scrubber.app/Contents/MacOS/DiscountBoiseScrubber',
    dataDir: '/Users/test/scrubber',
    homeDir: '/Users/test',
    userName: 'test',
  });
  assert.match(appMode, /--run-nightly-cli/);
  assert.doesNotMatch(appMode, /nightly-daemon\.js/);
});
