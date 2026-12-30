import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
  createCouldNotReadRow,
  createNeedsReviewRow,
  extractLotNumber,
  getTitleFromPostText,
  normalizeLotKey,
  resolveAuctionPost,
} from '../auction.js';
import { parseBidAmount, shortenItemDescription } from '../auction-sheet.js';
import { formatBoiseDateTime, parseClosingTime } from '../time.js';
import { collectFacebookSnapshotInPage } from './extract.js';
import {
  FacebookLoginProblemError,
  detectFacebookLoginProblem,
  dismissFacebookRestriction,
  isFacebookUrl,
  launchFacebookContext,
} from './profile.js';
import { extractAuctionClosingText, parseAuctionClosing, parseFacebookTimestamp } from './time.js';

const DEFAULT_NAVIGATION_TIMEOUT_MS = 45_000;
const DEFAULT_POST_TIMEOUT_MS = 90_000;
const DEFAULT_CONTENT_WAIT_MS = 10_000;
const DEFAULT_MAX_EXPANSIONS = 80;
const DEFAULT_EXPANSION_WAIT_MS = 350;
const DEFAULT_SETTLE_MS = 1_200;
const DEFAULT_TOOLTIP_TIMEOUT_MS = 1_200;
const DEFAULT_DELAY_MS = 3_000;

const COMMENT_EXPANDER_NAME =
  /^(?:(?:View|See|Load|Show)\s+(?:all\s+)?(?:\d[\d,]*\s+)?(?:more\s+|previous\s+)?comments?|(?:View|See|Load|Show)\s+(?:\d[\d,]*\s+)?(?:more\s+)?repl(?:y|ies))(?:\s*\([^)]*\))?$/i;

function collapse(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstLine(message) {
  return String(message ?? 'Unknown error')
    .split('\n')[0]
    .trim();
}

function isCommentExpanderLabel(text) {
  return COMMENT_EXPANDER_NAME.test(collapse(text));
}

export function normalizeFacebookTarget(target) {
  if (!target || typeof target !== 'object' || typeof target.post_url !== 'string') {
    throw new TypeError('Each Facebook target must be an object with a post_url.');
  }

  let closesAt = null;
  if (target.closes_at instanceof Date) {
    if (Number.isNaN(target.closes_at.getTime())) {
      throw new Error('closes_at is not a valid Date.');
    }
    closesAt = target.closes_at;
  } else if (
    target.closes_at !== undefined &&
    target.closes_at !== null &&
    String(target.closes_at).trim() !== ''
  ) {
    closesAt = parseClosingTime(String(target.closes_at).trim());
  }

  return {
    post_url: target.post_url,
    lot_number:
      target.lot_number === undefined || target.lot_number === null
        ? ''
        : String(target.lot_number).trim(),
    title_hint:
      target.title_hint === undefined || target.title_hint === null
        ? ''
        : String(target.title_hint).trim(),
    test_role:
      target.test_role === undefined || target.test_role === null ? '' : String(target.test_role),
    closes_at: closesAt,
    closing_text:
      target.closing_text === undefined || target.closing_text === null
        ? ''
        : String(target.closing_text).trim(),
  };
}

export function extractFacebookLotNumber(text) {
  const source = String(text ?? '');
  const auctionMatch =
    /\bAuction\s*(?:Number|No\.?|#)\s*[-–—:.#]?\s*([A-Za-z0-9][A-Za-z0-9._-]*)/i.exec(source);
  if (auctionMatch) {
    return auctionMatch[1].replace(/[.,;:]+$/, '');
  }
  return extractLotNumber(source);
}

export function extractFacebookItemDescription(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return '';
  }

  const isNote = (line) => /^Note\s*[:\-]/i.test(line);
  const separatorIndex = lines.findIndex(
    (line) =>
      /^Auction\s*(?:Number|No\.?|#)\b/i.test(line) ||
      /^Auction\s*Ends?\b/i.test(line) ||
      /^Lot\s*(?:#|No\.?|Number)?\s*\d+\b/i.test(line),
  );

  if (separatorIndex === -1) {
    return lines.find((line) => !isNote(line)) ?? '';
  }

  const itemLines = lines
    .slice(0, separatorIndex)
    .filter((line) => !isNote(line) && !/^See more$/i.test(line));

  if (itemLines.length === 0) {
    return lines.find((line) => !isNote(line)) ?? '';
  }

  return itemLines.join(' ').replace(/\s+/g, ' ').trim();
}

async function readFacebookRenderState(page) {
  return page
    .evaluate(() => {
      if (!document.body) {
        return { main: false, ready: false };
      }
      const isVisible = (el) => {
        if (!el) {
          return false;
        }
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          Number(style.opacity) !== 0
        );
      };

      const articles = [...document.querySelectorAll('[role="article"]')].filter(isVisible);
      const commentArticles = articles.filter((el) =>
        /^Comment by\b/i.test((el.getAttribute('aria-label') || '').trim()),
      );
      if (commentArticles.length > 0) {
        return { main: true, ready: true };
      }

      const messageSelectors =
        '[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"], [data-testid="post_message"]';
      const messageElement = [...document.querySelectorAll(messageSelectors)].find(
        (el) => isVisible(el) && (el.innerText || '').trim().length > 0,
      );
      if (messageElement) {
        return { main: true, ready: true };
      }

      const text = document.body.innerText || '';
      if (
        /\bAuction\s*(?:Number|No\.?|#)|\bAuction\s*Ends?\b|\bLot\s*#?\s*\d+|\bNo comments yet\b|\bBe the first to comment\b/i.test(
          text,
        )
      ) {
        return { main: true, ready: true };
      }

      if (articles.length > 0) {
        return { main: true, ready: true };
      }

      const hasTextBlock = [...document.querySelectorAll('div[dir="auto"], span[dir="auto"]')].some(
        (el) => {
          if (
            !isVisible(el) ||
            el.closest('[role="article"]') ||
            el.closest('a, button, [role="button"], [role="link"]')
          ) {
            return false;
          }
          const blockText = (el.innerText || '').trim();
          const noise = (blockText.match(/[\u034f\u200b-\u200f\u202a-\u202e]/g) || []).length;
          return blockText.length >= 25 && noise <= 8;
        },
      );

      return { main: true, ready: hasTextBlock };
    })
    .catch(() => ({ main: false, ready: false }));
}

async function waitForFacebookRender(page, timeoutMs, postUrl) {
  const stopAt = Date.now() + timeoutMs;

  while (Date.now() < stopAt) {
    const loginProblem = await detectFacebookLoginProblem(page).catch(() => null);
    if (loginProblem) {
      throw new FacebookLoginProblemError(loginProblem, postUrl);
    }
    const state = await readFacebookRenderState(page);
    if (state.ready) {
      return true;
    }
    await page.waitForTimeout(250);
  }

  const loginProblem = await detectFacebookLoginProblem(page).catch(() => null);
  if (loginProblem) {
    throw new FacebookLoginProblemError(loginProblem, postUrl);
  }
  const state = await readFacebookRenderState(page);
  return state.ready;
}

async function findVisibleExpander(page) {
  const groups = [
    page.getByRole('button', { name: COMMENT_EXPANDER_NAME }),
    page.getByRole('link', { name: COMMENT_EXPANDER_NAME }),
  ];

  for (const group of groups) {
    let count = 0;
    try {
      count = await group.count();
    } catch {
      count = 0;
    }

    for (let index = 0; index < count; index += 1) {
      const locator = group.nth(index);
      if (!(await locator.isVisible().catch(() => false))) {
        continue;
      }
      const label =
        (await locator.getAttribute('aria-label').catch(() => '')) ||
        (await locator.innerText().catch(() => ''));
      if (isCommentExpanderLabel(label)) {
        return locator;
      }
    }
  }

  return null;
}

async function threadSignature(page) {
  return page
    .evaluate(() => ({
      articles: document.querySelectorAll('[role="article"]').length,
      textLength: document.body ? document.body.innerText.length : 0,
    }))
    .catch(() => null);
}

async function expandCommentThread(page, { maxExpansions, expansionWaitMs, deadline }) {
  let clicks = 0;
  let noProgressClicks = 0;

  for (let attempt = 0; attempt < maxExpansions && Date.now() < deadline; attempt += 1) {
    const expander = await findVisibleExpander(page);
    if (!expander) {
      break;
    }

    const before = await threadSignature(page);
    try {
      await expander.scrollIntoViewIfNeeded({ timeout: 1_500 });
      await expander.click({ timeout: 2_500 });
      clicks += 1;
      await page.waitForTimeout(expansionWaitMs);
    } catch {
      await page.waitForTimeout(Math.min(expansionWaitMs, 250));
    }

    const after = await threadSignature(page);
    if (
      before &&
      after &&
      before.articles === after.articles &&
      before.textLength === after.textLength
    ) {
      noProgressClicks += 1;
      if (noProgressClicks >= 3) {
        break;
      }
    } else {
      noProgressClicks = 0;
    }
  }

  return clicks;
}

async function waitForTooltipTexts(page, now, timeoutMs) {
  const stopAt = Date.now() + timeoutMs;
  let lastTexts = [];

  while (true) {
    const texts = await page
      .locator('[role="tooltip"]:visible')
      .allInnerTexts()
      .catch(() => []);
    const cleaned = texts.map((text) => collapse(text)).filter(Boolean);
    if (cleaned.length > 0) {
      lastTexts = cleaned;
      if (cleaned.some((text) => parseFacebookTimestamp(text, { now }))) {
        return cleaned;
      }
    }
    if (Date.now() >= stopAt) {
      return lastTexts;
    }
    await page.waitForTimeout(100);
  }
}

async function waitForTooltipsHidden(page, timeoutMs = 700) {
  const stopAt = Date.now() + timeoutMs;
  while (Date.now() < stopAt) {
    const count = await page
      .locator('[role="tooltip"]:visible')
      .count()
      .catch(() => 0);
    if (count === 0) {
      return;
    }
    await page.waitForTimeout(100);
  }
}

async function resolveCommentTimes(
  page,
  snapshotComments,
  { now, tooltipTimeoutMs, deadline, maximumHoverChecks },
) {
  const comments = [];
  let hoverChecks = 0;

  for (const comment of snapshotComments) {
    const candidates = comment.timestampCandidates.map((candidate) => candidate.value);
    let timestamp = null;
    let usedRaw = null;

    for (const value of candidates) {
      const parsed = parseFacebookTimestamp(value, { now });
      if (parsed) {
        timestamp = parsed;
        usedRaw = value;
        break;
      }
    }

    if (!timestamp && comment.hoverAnchors.length > 0 && Date.now() < deadline) {
      const tooltipTexts = [];

      for (const anchor of comment.hoverAnchors) {
        if (Date.now() >= deadline || hoverChecks >= maximumHoverChecks) {
          break;
        }
        const locator = page.locator(`[data-ac-reader-ts="${anchor.token}"]`).first();
        if ((await locator.count().catch(() => 0)) === 0) {
          continue;
        }

        try {
          await page.mouse.move(2, 2);
          await waitForTooltipsHidden(page);
          await locator.scrollIntoViewIfNeeded({ timeout: 1_000 });
          await locator.hover({ timeout: 2_500 });
          hoverChecks += 1;
          const texts = await waitForTooltipTexts(page, now, tooltipTimeoutMs);
          tooltipTexts.push(...texts);
          if (texts.some((text) => parseFacebookTimestamp(text, { now }))) {
            break;
          }
        } catch {
          hoverChecks += 1;
        }
      }

      await page.mouse.move(2, 2);
      for (const text of tooltipTexts) {
        const parsed = parseFacebookTimestamp(text, { now });
        if (parsed) {
          timestamp = parsed;
          usedRaw = text;
          break;
        }
      }
      candidates.push(...tooltipTexts);
    }

    comments.push({
      author: comment.author,
      text: comment.text || '',
      timestamp,
      rawTime:
        usedRaw ||
        candidates.find(Boolean) ||
        comment.hoverAnchors[0]?.text ||
        'missing time',
    });
  }

  return comments;
}

function attachMetadata(row, metadata) {
  return { ...row, ...metadata };
}

function countsAgainstCutoff(comments, closingAt) {
  let before = 0;
  let after = 0;
  for (const comment of comments) {
    if (!(comment.timestamp instanceof Date) || Number.isNaN(comment.timestamp.getTime())) {
      continue;
    }
    if (comment.timestamp.getTime() <= closingAt.getTime()) {
      before += 1;
    } else {
      after += 1;
    }
  }
  return { before, after };
}

export async function readFacebookPost(context, rawTarget, closingAt, options = {}) {
  const target = normalizeFacebookTarget(rawTarget);
  const {
    post_url: postUrl,
    lot_number: manifestLotNumber,
    title_hint: titleHint,
    test_role: testRole,
    closes_at: targetClosingAt,
    closing_text: targetClosingText,
  } = target;

  const now = options.now ?? new Date();
  const facebookHost = isFacebookUrl(postUrl);
  const navigationTimeoutMs = options.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS;
  const postTimeoutMs = options.postTimeoutMs ?? DEFAULT_POST_TIMEOUT_MS;
  const contentWaitMs = options.contentWaitMs ?? (facebookHost ? DEFAULT_CONTENT_WAIT_MS : 1_000);
  const maxExpansions = options.maxExpansions ?? DEFAULT_MAX_EXPANSIONS;
  const expansionWaitMs =
    options.expansionWaitMs ?? (facebookHost ? DEFAULT_EXPANSION_WAIT_MS : 10);
  const settleMs = options.settleMs ?? (facebookHost ? DEFAULT_SETTLE_MS : 0);
  const tooltipTimeoutMs =
    options.tooltipTimeoutMs ?? (facebookHost ? DEFAULT_TOOLTIP_TIMEOUT_MS : 150);
  const maximumHoverChecks = options.maximumHoverChecks ?? 250;
  const deadline = Date.now() + postTimeoutMs;

  const fallback = { title: titleHint, lotNumber: manifestLotNumber };
  const baseClosingAt = targetClosingAt ?? closingAt;
  const baseMetadata = {
    test_role: testRole,
    comments_before_cutoff: 0,
    comments_after_cutoff: 0,
    thread_complete: false,
    declared_comment_count: null,
    observed_comment_count: 0,
    observed_title: '',
    observed_lot_number: '',
    expand_clicks: 0,
    message_source: 'none',
    closing_time: formatBoiseDateTime(baseClosingAt),
    closing_source: targetClosingAt ? 'manifest' : 'run',
    closing_text: targetClosingText,
    item_description: '',
    short_description: '',
    bid: '',
  };

  const page = await context.newPage();

  try {
    let response;
    try {
      response = await page.goto(postUrl, {
        waitUntil: 'domcontentloaded',
        timeout: navigationTimeoutMs,
      });
    } catch (error) {
      const loginProblem = await detectFacebookLoginProblem(page).catch(() => null);
      if (loginProblem) {
        throw new FacebookLoginProblemError(loginProblem, postUrl);
      }
      return attachMetadata(
        createCouldNotReadRow(postUrl, `Could not load the post (${firstLine(error?.message)}).`, fallback),
        baseMetadata,
      );
    }

    let loginProblem = await detectFacebookLoginProblem(page);
    if (loginProblem) {
      throw new FacebookLoginProblemError(loginProblem, postUrl);
    }

    if (facebookHost) {
      await dismissFacebookRestriction(page, { settleMs: 350 });
    }

    if (!response) {
      return attachMetadata(
        createCouldNotReadRow(postUrl, 'The post returned no response.', fallback),
        baseMetadata,
      );
    }

    if (!response.ok()) {
      return attachMetadata(
        createCouldNotReadRow(postUrl, `The post returned HTTP ${response.status()}.`, fallback),
        baseMetadata,
      );
    }

    let rendered = await waitForFacebookRender(page, contentWaitMs, postUrl);

    if (!rendered && facebookHost) {
      const reloadResponse = await page
        .reload({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs })
        .catch(() => null);
      loginProblem = await detectFacebookLoginProblem(page);
      if (loginProblem) {
        throw new FacebookLoginProblemError(loginProblem, postUrl);
      }
      if (reloadResponse && !reloadResponse.ok()) {
        return attachMetadata(
          createCouldNotReadRow(
            postUrl,
            `The post returned HTTP ${reloadResponse.status()} after reload.`,
            fallback,
          ),
          baseMetadata,
        );
      }
      rendered = await waitForFacebookRender(page, contentWaitMs, postUrl);
    }

    if (settleMs > 0) {
      await page.waitForTimeout(settleMs);
    }

    loginProblem = await detectFacebookLoginProblem(page);
    if (loginProblem) {
      throw new FacebookLoginProblemError(loginProblem, postUrl);
    }

    const expandClicks = await expandCommentThread(page, {
      maxExpansions,
      expansionWaitMs,
      deadline,
    });

    let snapshot;
    try {
      snapshot = await page.evaluate(collectFacebookSnapshotInPage);
    } catch (error) {
      loginProblem = await detectFacebookLoginProblem(page).catch(() => null);
      if (loginProblem) {
        throw new FacebookLoginProblemError(loginProblem, postUrl);
      }
      return attachMetadata(
        createCouldNotReadRow(
          postUrl,
          `Could not read the post page (${firstLine(error?.message)}).`,
          fallback,
        ),
        { ...baseMetadata, expand_clicks: expandClicks },
      );
    }

    if (snapshot.unavailable) {
      return attachMetadata(
        createCouldNotReadRow(postUrl, 'Facebook says this post is unavailable.', fallback),
        { ...baseMetadata, expand_clicks: expandClicks },
      );
    }

    if (!snapshot.mainFound || !snapshot.postRootFound) {
      return attachMetadata(
        createCouldNotReadRow(postUrl, 'The Facebook post content could not be found.', fallback),
        { ...baseMetadata, expand_clicks: expandClicks },
      );
    }

    if (!snapshot.postText) {
      return attachMetadata(
        createNeedsReviewRow(postUrl, 'Post text could not be identified, so the title is unread.', {
          title: titleHint,
          lotNumber: manifestLotNumber,
        }),
        { ...baseMetadata, expand_clicks: expandClicks, message_source: snapshot.messageSource },
      );
    }

    const title = getTitleFromPostText(snapshot.postText);
    const observedLotNumber = extractFacebookLotNumber(snapshot.postText);
    const postClosingAt = parseAuctionClosing(snapshot.postText, { now });
    const postClosingText = extractAuctionClosingText(snapshot.postText) || targetClosingText;
    const requireClosing = options.requireClosing ?? facebookHost;
    const missingClosing = Boolean(requireClosing && !postClosingAt && !targetClosingAt);
    const effectiveClosingAt = postClosingAt ?? targetClosingAt ?? closingAt;
    const closingSource = missingClosing
      ? 'none'
      : postClosingAt
        ? 'post'
        : targetClosingAt
          ? 'manifest'
          : 'run';
    const closingMismatch = Boolean(
      postClosingAt &&
        targetClosingAt &&
        Math.abs(postClosingAt.getTime() - targetClosingAt.getTime()) > 60_000,
    );
    const resolvedComments = await resolveCommentTimes(page, snapshot.comments, {
      now,
      tooltipTimeoutMs,
      deadline,
      maximumHoverChecks,
    });
    const { before, after } = countsAgainstCutoff(resolvedComments, effectiveClosingAt);
    const itemDescription = extractFacebookItemDescription(snapshot.postText);

    const metadata = {
      test_role: testRole,
      comments_before_cutoff: before,
      comments_after_cutoff: after,
      thread_complete: false,
      declared_comment_count:
        snapshot.declaredCommentCounts.length === 1 ? snapshot.declaredCommentCounts[0] : null,
      observed_comment_count: resolvedComments.length,
      observed_title: title,
      observed_lot_number: observedLotNumber,
      expand_clicks: expandClicks,
      message_source: snapshot.messageSource,
      closing_time: missingClosing ? '' : formatBoiseDateTime(effectiveClosingAt),
      closing_source: closingSource,
      closing_text: postClosingText,
      item_description: itemDescription,
      short_description: shortenItemDescription(itemDescription),
      bid: '',
    };

    if (!title) {
      return attachMetadata(
        createNeedsReviewRow(postUrl, 'Post title could not be read from the first line.', {
          title: titleHint,
          lotNumber: observedLotNumber || manifestLotNumber,
        }),
        metadata,
      );
    }

    if (!observedLotNumber) {
      return attachMetadata(
        createNeedsReviewRow(postUrl, 'Lot number could not be read from the post text.', {
          title,
          lotNumber: manifestLotNumber,
        }),
        metadata,
      );
    }

    if (manifestLotNumber && normalizeLotKey(observedLotNumber) !== normalizeLotKey(manifestLotNumber)) {
      return attachMetadata(
        createNeedsReviewRow(
          postUrl,
          `Lot number mismatch: the post shows lot ${observedLotNumber}, but the manifest expects lot ${manifestLotNumber}.`,
          { title, lotNumber: observedLotNumber },
        ),
        metadata,
      );
    }

    if (closingMismatch) {
      return attachMetadata(
        createNeedsReviewRow(
          postUrl,
          `Closing time mismatch: the post says ${formatBoiseDateTime(postClosingAt)}, but the manifest expects ${formatBoiseDateTime(targetClosingAt)}.`,
          { title, lotNumber: observedLotNumber },
        ),
        metadata,
      );
    }

    if (missingClosing) {
      return attachMetadata(
        createNeedsReviewRow(
          postUrl,
          'Auction closing time could not be read from the post text; provide it in the manifest or review the post.',
          { title, lotNumber: observedLotNumber },
        ),
        metadata,
      );
    }

    const completenessIssues = [];
    if (snapshot.remainingExpanders.length > 0) {
      completenessIssues.push(
        `comment thread still has ${snapshot.remainingExpanders.length} unopened "view more" control(s)`,
      );
    }
    if (snapshot.relevanceDisclaimer) {
      completenessIssues.push('Facebook says some comments may have been filtered out by "Most relevant"');
    }
    if (snapshot.declaredCommentCounts.length > 1) {
      completenessIssues.push(
        `conflicting comment counts are shown (${snapshot.declaredCommentCounts.join(', ')})`,
      );
    } else if (snapshot.declaredCommentCounts.length === 1) {
      const declared = snapshot.declaredCommentCounts[0];
      if (declared !== resolvedComments.length) {
        completenessIssues.push(
          `comment count mismatch (Facebook shows ${declared}, reader found ${resolvedComments.length})`,
        );
      }
    }
    const emptyEvidence =
      snapshot.emptyMarker ||
      snapshot.composerPresent ||
      snapshot.declaredCommentCounts.includes(0);
    if (resolvedComments.length === 0 && !emptyEvidence) {
      completenessIssues.push('no comments were found and the empty comments area could not be confirmed');
    }
    const missingAuthorIndex = resolvedComments.findIndex((comment) => !comment.author);
    if (missingAuthorIndex >= 0) {
      completenessIssues.push(`comment ${missingAuthorIndex + 1} has no readable author`);
    }

    metadata.thread_complete = completenessIssues.length === 0;

    if (completenessIssues.length > 0) {
      return attachMetadata(
        createNeedsReviewRow(
          postUrl,
          `Thread could not be read completely: ${completenessIssues.join('; ')}.`,
          { title, lotNumber: observedLotNumber },
        ),
        metadata,
      );
    }

    const row = resolveAuctionPost({
      postUrl,
      title,
      lotNumber: observedLotNumber,
      comments: resolvedComments,
      closingAt: effectiveClosingAt,
    });

    if (row.status === STATUS_OK) {
      const eligible = resolvedComments.filter(
        (comment) =>
          comment.timestamp instanceof Date &&
          !Number.isNaN(comment.timestamp.getTime()) &&
          comment.timestamp.getTime() <= effectiveClosingAt.getTime(),
      );
      let latest = eligible[0] ?? null;
      for (const comment of eligible.slice(1)) {
        if (comment.timestamp.getTime() >= latest.timestamp.getTime()) {
          latest = comment;
        }
      }
      const bid = parseBidAmount(latest?.text);
      if (!bid) {
        return attachMetadata(
          createNeedsReviewRow(
            postUrl,
            `Winning comment by ${latest?.author || 'unknown'} did not contain a readable bid amount.`,
            { title, lotNumber: observedLotNumber },
          ),
          { ...metadata, bid: '' },
        );
      }
      metadata.bid = bid;
      return attachMetadata({ ...row, bid }, metadata);
    }

    return attachMetadata(row, metadata);
  } finally {
    await page.close().catch(() => {});
  }
}

const STATUS_PRIORITY = {
  [STATUS_OK]: 3,
  [STATUS_NO_COMMENTS]: 2,
  [STATUS_NEEDS_REVIEW]: 1,
  [STATUS_COULD_NOT_READ]: 0,
};

const DEFAULT_RECHECK_OPTIONS = [
  {
    contentWaitMs: 15_000,
    settleMs: 2_500,
    tooltipTimeoutMs: 2_000,
    maxExpansions: 220,
    navigationTimeoutMs: 60_000,
    postTimeoutMs: 180_000,
  },
  {
    contentWaitMs: 20_000,
    settleMs: 3_500,
    tooltipTimeoutMs: 2_500,
    maxExpansions: 300,
    navigationTimeoutMs: 75_000,
    postTimeoutMs: 210_000,
  },
];

export async function runFacebookBatch({
  targets,
  closingAt,
  profileDir,
  headless = true,
  now = new Date(),
  delayMs = DEFAULT_DELAY_MS,
  onProgress = null,
  recheckReviewPasses = 0,
  recheckDelayMs = delayMs,
  recheckOptions = null,
  onRecheck = null,
  ...readerOptions
}) {
  if (!(closingAt instanceof Date) || Number.isNaN(closingAt.getTime())) {
    throw new TypeError('closingAt must be a valid Date.');
  }

  const normalizedTargets = targets.map(normalizeFacebookTarget);
  const { context, profileDir: resolvedProfileDir } = await launchFacebookContext({
    profileDir,
    headless,
  });
  const rows = [];

  try {
    for (let index = 0; index < normalizedTargets.length; index += 1) {
      const row = await readFacebookPost(context, normalizedTargets[index], closingAt, {
        now,
        ...readerOptions,
      });
      rows.push(row);
      if (onProgress) {
        await onProgress({ index: index + 1, total: normalizedTargets.length, row });
      }
      if (delayMs > 0 && index < normalizedTargets.length - 1) {
        const jitterFactor = 0.75 + Math.random() * 0.5;
        await new Promise((resolve) => setTimeout(resolve, Math.round(delayMs * jitterFactor)));
      }
    }

    const recheck = {
      passesRequested: recheckReviewPasses,
      attempted: 0,
      resolved: 0,
      passSummaries: [],
    };

    for (let pass = 1; pass <= recheckReviewPasses; pass += 1) {
      const unresolvedIndexes = rows
        .map((row, index) =>
          row.status === STATUS_NEEDS_REVIEW || row.status === STATUS_COULD_NOT_READ ? index : -1,
        )
        .filter((index) => index >= 0);
      if (unresolvedIndexes.length === 0) {
        break;
      }
      if (onRecheck) {
        await onRecheck({
          type: 'pass-start',
          pass,
          totalPasses: recheckReviewPasses,
          total: unresolvedIndexes.length,
        });
      }
      const defaults =
        DEFAULT_RECHECK_OPTIONS[Math.min(pass - 1, DEFAULT_RECHECK_OPTIONS.length - 1)];
      const passOptions = {
        ...defaults,
        maxExpansions: Math.max(readerOptions.maxExpansions ?? 0, defaults.maxExpansions),
        ...(recheckOptions || {}),
      };
      let passResolved = 0;
      for (let index = 0; index < unresolvedIndexes.length; index += 1) {
        const rowIndex = unresolvedIndexes[index];
        const target = normalizedTargets[rowIndex];
        recheck.attempted += 1;
        let retried;
        try {
          retried = await readFacebookPost(context, target, closingAt, {
            now,
            ...readerOptions,
            ...passOptions,
          });
        } catch (error) {
          if (error instanceof FacebookLoginProblemError) {
            throw error;
          }
          retried = {
            ...rows[rowIndex],
            reviewReason: `Recheck failed: ${error?.message || error}`,
          };
        }
        const beforeStatus = rows[rowIndex].status;
        const beforeRank = STATUS_PRIORITY[beforeStatus] ?? -1;
        const afterRank = STATUS_PRIORITY[retried.status] ?? -1;
        const resolved = afterRank > beforeRank;
        if (resolved) {
          rows[rowIndex] = retried;
          recheck.resolved += 1;
          passResolved += 1;
        }
        if (onRecheck) {
          await onRecheck({
            type: 'row',
            pass,
            totalPasses: recheckReviewPasses,
            index: index + 1,
            total: unresolvedIndexes.length,
            lotNumber: rows[rowIndex].lot_number || target.lot_number || '?',
            beforeStatus,
            afterStatus: retried.status,
            resolved,
            row: rows[rowIndex],
          });
        }
        if (recheckDelayMs > 0 && index < unresolvedIndexes.length - 1) {
          const jitterFactor = 0.75 + Math.random() * 0.5;
          await new Promise((resolve) =>
            setTimeout(resolve, Math.round(recheckDelayMs * jitterFactor)),
          );
        }
      }
      recheck.passSummaries.push({
        pass,
        attempted: unresolvedIndexes.length,
        resolved: passResolved,
        remaining: unresolvedIndexes.length - passResolved,
      });
      if (onRecheck) {
        await onRecheck({
          type: 'pass-end',
          pass,
          totalPasses: recheckReviewPasses,
          attempted: unresolvedIndexes.length,
          resolved: passResolved,
          remaining: unresolvedIndexes.length - passResolved,
        });
      }
    }
    recheck.unresolved = rows.filter(
      (row) => row.status === STATUS_NEEDS_REVIEW || row.status === STATUS_COULD_NOT_READ,
    ).length;

    return { rows, profileDir: resolvedProfileDir, recheck };
  } catch (error) {
    if (error instanceof FacebookLoginProblemError) {
      error.partialRows = rows;
      error.profileDir = resolvedProfileDir;
    }
    throw error;
  } finally {
    await context.close().catch(() => {});
  }
}
