import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { DEFAULT_FACEBOOK_PROFILE_DIR } from './paths.js';

export const FACEBOOK_HOME = 'https://www.facebook.com/';
export { DEFAULT_FACEBOOK_PROFILE_DIR };

export function isFacebookUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === 'facebook.com' || host.endsWith('.facebook.com');
  } catch {
    return false;
  }
}

export function resolveFacebookProfileDir(override) {
  if (override) {
    return path.resolve(process.cwd(), override);
  }
  if (process.env.AUCTION_FB_PROFILE_DIR) {
    return path.resolve(process.env.AUCTION_FB_PROFILE_DIR);
  }
  return DEFAULT_FACEBOOK_PROFILE_DIR;
}

export async function ensureProfileDir(profileDir) {
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  await chmod(profileDir, 0o700).catch(() => {});
  return profileDir;
}

export async function launchFacebookContext({ profileDir, headless = false } = {}) {
  const resolvedDir = await ensureProfileDir(resolveFacebookProfileDir(profileDir));
  const context = await chromium.launchPersistentContext(resolvedDir, {
    channel: 'chromium',
    headless,
    viewport: { width: 1440, height: 1000 },
    locale: 'en-US',
    timezoneId: 'America/Boise',
    acceptDownloads: false,
    args: ['--no-first-run', '--no-default-browser-check'],
  });

  return { context, profileDir: resolvedDir };
}

export async function dismissFacebookRestriction(page, { settleMs = 500 } = {}) {
  try {
    const present = await page
      .evaluate(() =>
        /We added a restriction to your account|You can['’]t create multiple sessions/i.test(
          document.body ? document.body.innerText : '',
        ),
      )
      .catch(() => false);
    if (!present) {
      return false;
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page
      .evaluate(() => {
        for (const target of [document, window]) {
          target.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
          );
        }
      })
      .catch(() => {});
    await page.waitForTimeout(settleMs);
    let stillPresent = await page
      .evaluate(() =>
        /We added a restriction to your account|You can['’]t create multiple sessions/i.test(
          document.body ? document.body.innerText : '',
        ),
      )
      .catch(() => false);
    if (stillPresent) {
      const dialog = page
        .locator('[role="dialog"]:visible')
        .filter({ hasText: /What happened|restriction|multiple sessions/i })
        .first();
      if (await dialog.count().catch(() => 0)) {
        const close = dialog.locator('[aria-label="Close"]:visible').first();
        if (await close.count().catch(() => 0)) {
          await close.click({ force: true, timeout: 2_000 }).catch(() => {});
          await page.waitForTimeout(settleMs);
        }
        stillPresent = await page
          .evaluate(() =>
            /We added a restriction to your account|You can['’]t create multiple sessions/i.test(
              document.body ? document.body.innerText : '',
            ),
          )
          .catch(() => false);
        if (stillPresent) {
          await page
            .evaluate(() => {
              const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((el) =>
                /What happened|restriction|multiple sessions/i.test(el.innerText || ''),
              );
              for (const dialogEl of dialogs) {
                const closer = dialogEl.querySelector('[aria-label="Close"]');
                if (closer && typeof closer.click === 'function') {
                  closer.click();
                }
              }
            })
            .catch(() => {});
          await page.waitForTimeout(settleMs);
        }
      }
      stillPresent = await page
        .evaluate(() =>
          /We added a restriction to your account|You can['’]t create multiple sessions/i.test(
            document.body ? document.body.innerText : '',
          ),
        )
        .catch(() => false);
    }
    return !stillPresent;
  } catch {
    return false;
  }
}

export function loginBrowserLaunchArgs({ profileDir, url }) {
  return [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--password-store=basic',
    '--use-mock-keychain',
    '--window-size=1440,1000',
    '--disable-infobars',
    url,
  ];
}

export async function launchLoginBrowser({ profileDir, url, executablePath } = {}) {
  const resolvedDir = await ensureProfileDir(resolveFacebookProfileDir(profileDir));
  const browserExecutable = executablePath || chromium.executablePath();
  if (!browserExecutable || !existsSync(browserExecutable)) {
    throw new Error(
      `Bundled Chromium executable not found at ${browserExecutable || '(unknown path)'}. Run "npx playwright install chromium".`,
    );
  }
  const args = loginBrowserLaunchArgs({ profileDir: resolvedDir, url });
  const child = spawn(browserExecutable, args, { detached: false, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  return { child, profileDir: resolvedDir, executablePath: browserExecutable };
}

export async function detectFacebookLoginProblem(page) {
  const url = page.url();
  let pathname = '';
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    pathname = '';
  }

  const onFacebook = isFacebookUrl(url);
  const passwordVisible = await page
    .locator('input[type="password"]')
    .first()
    .isVisible()
    .catch(() => false);
  const headings = await page
    .locator('h1, h2, [role="heading"]')
    .allInnerTexts()
    .catch(() => []);
  const headingText = headings.join('\n').trim();
  const titleText = await page.title().catch(() => '');

  if (
    passwordVisible ||
    /log (?:in|into) (?:to )?facebook|you must log in/i.test(`${headingText}\n${titleText}`) ||
    (onFacebook && (pathname === '/login' || pathname.startsWith('/login/') || pathname.startsWith('/login.php')))
  ) {
    return {
      kind: 'login',
      message: 'Facebook is showing a login screen. Click "Sign In" in the Mac app (or run "npm run fb:login" in a terminal) and sign in with the dedicated profile.',
    };
  }

  if (
    (onFacebook && (pathname === '/checkpoint' || pathname.startsWith('/checkpoint/'))) ||
    /confirm your identity|help us confirm your identity|two-factor authentication|enter the login code|security check|account (?:has been )?(?:locked|suspended|restricted)/i.test(
      `${headingText}\n${titleText}`,
    )
  ) {
    return {
      kind: 'checkpoint',
      message:
        'Facebook is showing a checkpoint or security prompt. Click "Sign In" in the Mac app (or run "npm run fb:login" in a terminal), resolve it yourself, then rerun.',
    };
  }

  return null;
}

export class FacebookLoginProblemError extends Error {
  constructor(problem, postUrl = '') {
    super(problem.message);
    this.name = 'FacebookLoginProblemError';
    this.kind = problem.kind;
    this.postUrl = postUrl;
  }
}
