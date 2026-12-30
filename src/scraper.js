import {
  createCouldNotReadRow,
  extractLotNumber,
  getTitleFromPostText,
  resolveAuctionPost,
} from './auction.js';
import { parseTimestamp } from './time.js';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CONCURRENCY = 8;
const BODY_WAIT_MS = 5_000;
const COMMENTS_WAIT_MS = 2_000;

export class UnreadablePostError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'UnreadablePostError';
    this.details = details;
  }
}

function firstLine(message) {
  return String(message ?? 'Unknown error')
    .split('\n')[0]
    .trim();
}

function normalizeTarget(target) {
  if (typeof target === 'string') {
    return { url: target, lotNumber: '', title: '' };
  }

  if (target && typeof target === 'object' && typeof target.url === 'string') {
    return {
      url: target.url,
      lotNumber: target.lotNumber === undefined || target.lotNumber === null ? '' : String(target.lotNumber),
      title: target.title === undefined || target.title === null ? '' : String(target.title),
    };
  }

  throw new TypeError('Each target must be a URL string or an object with a url.');
}

async function extractPostFromPage(page, postUrl, timeoutMs) {
  const startedAt = Date.now();
  const remainingMs = () => Math.max(1, timeoutMs - (Date.now() - startedAt));

  let response;
  try {
    response = await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  } catch (error) {
    throw new UnreadablePostError(`Could not load the post (${firstLine(error?.message)}).`);
  }

  if (!response) {
    throw new UnreadablePostError('The post returned no response.');
  }

  if (!response.ok()) {
    throw new UnreadablePostError(`The post returned HTTP ${response.status()}.`);
  }

  const postLocator = page.locator('article.post').first();
  const bodyLocator = postLocator.locator('.post-body').first();

  try {
    await bodyLocator.waitFor({ state: 'attached', timeout: Math.min(remainingMs(), BODY_WAIT_MS) });
  } catch {
    throw new UnreadablePostError('The post body was not found.');
  }

  const bodyText = await bodyLocator.innerText();
  const title = getTitleFromPostText(bodyText);

  if (!title) {
    throw new UnreadablePostError('The post is empty or its first line could not be read.');
  }

  const lotNumber = extractLotNumber(bodyText);
  const details = { title, lotNumber };
  const commentsLocator = postLocator.locator('.comments').first();

  try {
    await commentsLocator.waitFor({
      state: 'attached',
      timeout: Math.min(remainingMs(), COMMENTS_WAIT_MS),
    });
  } catch {
    throw new UnreadablePostError('The comments section was not found.', details);
  }

  const rawComments = await postLocator.locator('.comment').evaluateAll((nodes) =>
    nodes.map((node) => {
      const author = node.querySelector('.comment-author')?.textContent?.trim() ?? '';
      const timeElement = node.querySelector('time[datetime], time.comment-time');
      return {
        author,
        datetime: timeElement?.getAttribute('datetime') ?? null,
        timeText: timeElement?.textContent?.trim() ?? '',
      };
    }),
  );

  const comments = rawComments.map((comment) => ({
    author: comment.author,
    timestamp: parseTimestamp(comment.datetime),
    rawTime: comment.timeText || comment.datetime || 'missing time',
  }));

  return { title, lotNumber, comments };
}

export async function scrapeAuctionPost(
  page,
  target,
  closingAt,
  { timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const { url: postUrl, lotNumber: fallbackLotNumber, title: fallbackTitle } = normalizeTarget(target);
  let extracted;

  try {
    extracted = await extractPostFromPage(page, postUrl, timeoutMs);
  } catch (error) {
    const reason =
      error instanceof UnreadablePostError
        ? error.message
        : `Could not read the post (${firstLine(error?.message)}).`;
    const details = error instanceof UnreadablePostError ? error.details : {};
    return createCouldNotReadRow(postUrl, reason, {
      title: details.title || fallbackTitle,
      lotNumber: details.lotNumber || fallbackLotNumber,
    });
  }

  return resolveAuctionPost({
    postUrl,
    title: extracted.title || fallbackTitle,
    lotNumber: extracted.lotNumber || fallbackLotNumber,
    comments: extracted.comments,
    closingAt,
  });
}

export async function collectAuctionRows({
  browser,
  urls,
  closingAt,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  concurrency = DEFAULT_CONCURRENCY,
}) {
  if (!(closingAt instanceof Date) || Number.isNaN(closingAt.getTime())) {
    throw new TypeError('closingAt must be a valid Date.');
  }

  const targets = urls.map(normalizeTarget);
  const requestedWorkers =
    Number.isFinite(concurrency) && concurrency > 0 ? Math.floor(concurrency) : DEFAULT_CONCURRENCY;
  const workerCount = Math.max(1, Math.min(requestedWorkers, targets.length));
  const context = await browser.newContext({
    timezoneId: 'America/Boise',
    locale: 'en-US',
  });

  try {
    const rows = new Array(targets.length);
    let nextIndex = 0;

    const workers = Array.from({ length: workerCount }, async () => {
      const page = await context.newPage();
      try {
        while (true) {
          const index = nextIndex;
          nextIndex += 1;
          if (index >= targets.length) {
            return;
          }
          rows[index] = await scrapeAuctionPost(page, targets[index], closingAt, { timeoutMs });
        }
      } finally {
        await page.close().catch(() => {});
      }
    });

    await Promise.all(workers);
    return rows;
  } finally {
    await context.close();
  }
}
