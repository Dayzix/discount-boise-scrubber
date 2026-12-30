import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchLoginBrowser, loginBrowserLaunchArgs } from '../src/facebook/profile.js';

test('loginBrowserLaunchArgs launches standalone Chromium against the Playwright profile', () => {
  const args = loginBrowserLaunchArgs({
    profileDir: '/tmp/dedicated-profile',
    url: 'https://www.facebook.com/',
  });
  assert.ok(args.includes('--user-data-dir=/tmp/dedicated-profile'));
  assert.ok(args.includes('--password-store=basic'));
  assert.ok(args.includes('--use-mock-keychain'));
  assert.ok(args.includes('--no-first-run'));
  assert.ok(args.includes('https://www.facebook.com/'));
  assert.equal(args.some((arg) => arg.includes('remote-debugging')), false);
  assert.equal(args.some((arg) => arg.includes('enable-automation')), false);
});

test('launchLoginBrowser fails clearly when the Chromium executable is missing', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fb-login-browser-'));
  try {
    await assert.rejects(
      () =>
        launchLoginBrowser({
          profileDir: path.join(root, 'profile'),
          url: 'https://www.facebook.com/',
          executablePath: path.join(root, 'missing-browser'),
        }),
      /Bundled Chromium executable not found/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('launchLoginBrowser spawns the executable directly with the dedicated profile args', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fb-login-browser-'));
  try {
    const argsPath = path.join(root, 'args.txt');
    const fakeBrowser = path.join(root, 'fake-browser.sh');
    await writeFile(
      fakeBrowser,
      `#!/bin/sh\nprintf '%s\\n' "$@" > "${argsPath}"\nexit 0\n`,
      'utf8',
    );
    await chmod(fakeBrowser, 0o755);
    const profileDir = path.join(root, 'profile');
    const { child, profileDir: resolvedProfile } = await launchLoginBrowser({
      profileDir,
      url: 'https://www.facebook.com/groups/123',
      executablePath: fakeBrowser,
    });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', resolve);
    });
    const args = (await readFile(argsPath, 'utf8')).trimEnd().split('\n');
    assert.equal(resolvedProfile, profileDir);
    assert.ok(args.includes(`--user-data-dir=${profileDir}`));
    assert.ok(args.includes('https://www.facebook.com/groups/123'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
