import { normalizeLotKey } from '../auction.js';
import { formatBoiseDateKey } from '../time.js';
import {
  FacebookLoginProblemError,
  detectFacebookLoginProblem,
  dismissFacebookRestriction,
  launchFacebookContext,
} from './profile.js';
import { DEFAULT_FACEBOOK_GROUP_URL } from './paths.js';
import { extractFacebookLotNumber } from './reader.js';
import { parseAuctionClosing } from './time.js';

const DEFAULT_MAX_SCROLLS = 320;
const DEFAULT_SCROLL_STEP_PX = 1_400;
const DEFAULT_SCROLL_PAUSE_MS = 1_800;
const DEFAULT_INITIAL_WAIT_MS = 3_500;
const DEFAULT_MAX_STAGNANT_SCROLLS = 10;
const DEFAULT_FEED_WAIT_MS = 12_000;

function collapse(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeGroupUrl(input) {
  let url;
  try {
    url = new URL(String(input ?? '').trim());
  } catch {
    throw new Error(`Invalid group URL: ${input}`);
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Group URL must be an http(s) URL: ${input}`);
  }

  const host = url.hostname.toLowerCase();
  const match = /^\/groups\/([^/]+)/i.exec(url.pathname);
  if (!match) {
    throw new Error(`Group URL must look like https://www.facebook.com/groups/<group-id>/: ${input}`);
  }

  let groupKey;
  try {
    groupKey = decodeURIComponent(match[1]);
  } catch {
    groupKey = match[1];
  }

  return {
    groupKey,
    numericGroupId: /^\d+$/.test(groupKey) ? groupKey : '',
    origin: url.origin,
    host: host,
    url: `${url.origin}/groups/${encodeURIComponent(groupKey)}/`,
  };
}

function collectAuctionCardsInPage() {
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
  const clean = (value) =>
    String(value ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const feed = [...document.querySelectorAll('[role="feed"]')].find(isVisible);
  if (!feed) {
    return {
      feedFound: false,
      cards: [],
      scrollY: window.scrollY,
      scrollHeight: document.documentElement.scrollHeight,
      feedChildren: 0,
      emptyCards: 0,
      atBottom: false,
    };
  }

  const cards = [];
  let emptyCards = 0;
  [...feed.children].forEach((card, index) => {
    if (!clean(card.innerText)) {
      emptyCards += 1;
    }
    const rect = card.getBoundingClientRect();
    const nearViewport = rect.bottom > -500 && rect.top < window.innerHeight + 500;
    if (!nearViewport) {
      return;
    }
    const compact = clean(card.innerText).replace(/(?:\bFacebook\b\s*){3,}/g, ' ');
    if (!/Auction\s*(?:Number|Ends?)/i.test(compact)) {
      return;
    }
    const links = [...new Set([...card.querySelectorAll('a[href]')].map((anchor) => anchor.href))];
    cards.push({ index, text: compact.slice(0, 6000), links: links.slice(0, 80) });
  });

  return {
    feedFound: true,
    cards,
    scrollY: window.scrollY,
    scrollHeight: document.documentElement.scrollHeight,
    feedChildren: feed.children.length,
    emptyCards,
    atBottom: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 100,
  };
}

function expandTruncatedAuctionCaptionsInPage() {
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
  const clean = (value) =>
    String(value ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const feed = [...document.querySelectorAll('[role="feed"]')].find(isVisible);
  if (!feed) {
    return 0;
  }

  let clicks = 0;
  for (const card of [...feed.children]) {
    const rect = card.getBoundingClientRect();
    if (rect.bottom < -100 || rect.top > window.innerHeight + 100) {
      continue;
    }
    const compact = clean(card.innerText).replace(/(?:\bFacebook\b\s*){3,}/g, ' ');
    if (!/Auction\s*Number\s*[-:.#]?/i.test(compact) || /Auction\s*Ends?\b/i.test(compact)) {
      continue;
    }
    const seeMore = [...card.querySelectorAll('button, [role="button"]')].find((button) => {
      if (!isVisible(button) || button.closest('[role="article"]')) {
        return false;
      }
      const label = clean(button.innerText) || clean(button.getAttribute('aria-label') || '');
      return /^See more$/i.test(label);
    });
    if (seeMore) {
      seeMore.click();
      clicks += 1;
    }
  }
  return clicks;
}

function parseFeedCard(card, { targetDateKey, now, origin, host, historical = false }) {
  let postId = '';
  let numericGroupId = '';
  let linkPostId = '';
  const photoLinks = [];

  for (const link of card.links) {
    let url;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    const linkHost = url.hostname.toLowerCase();
    if (linkHost !== host && !linkHost.endsWith('facebook.com')) {
      continue;
    }

    const path = url.pathname;
    const postMatch =
      /\/posts\/(\d+)/.exec(path) ||
      /\/permalink\/(\d+)/.exec(path) ||
      /\/permalink\.php/i.test(path);
    if (postMatch && postMatch[1]) {
      linkPostId = linkPostId || postMatch[1];
    }

    const set = url.searchParams.get('set') || '';
    const gmMatch = /^gm\.(\d+)$/.exec(set);
    if (gmMatch) {
      linkPostId = linkPostId || gmMatch[1];
    }
    for (const key of ['story_fbid', 'multi_permalinks']) {
      const value = url.searchParams.get(key);
      if (value && /^\d+$/.test(value)) {
        linkPostId = linkPostId || value;
      }
    }

    const ido = url.searchParams.get('idorvanity');
    if (ido && /^\d+$/.test(ido)) {
      numericGroupId = numericGroupId || ido;
    }

    if (/\/photo\/?$/i.test(path)) {
      const fbid = url.searchParams.get('fbid');
      if (fbid && /^\d+$/.test(fbid)) {
        photoLinks.push({ fbid, set });
      }
    }
  }

  postId = linkPostId;
  if (!postId) {
    return null;
  }

  const lotNumber = extractFacebookLotNumber(card.text);
  if (!lotNumber) {
    return { skipped: 'noLot' };
  }

  const closingAt = parseAuctionClosing(card.text, { now });
  if (!closingAt && historical) {
    return { skipped: 'noClosing' };
  }
  if (closingAt) {
    const closingDateKey = formatBoiseDateKey(closingAt);
    if (closingDateKey !== targetDateKey) {
      return { skipped: 'otherDate', dateKey: closingDateKey };
    }
  }

  const matchingPhoto =
    photoLinks.find((photo) => photo.set === `gm.${postId}`) ?? photoLinks[0] ?? null;
  const numericId = numericGroupId || '';
  const closingTextMatch =
    /\bAuction\s*Ends?\b[^]{0,70}?\((?:MST|MDT)\)/i.exec(card.text) ||
    /\bAuction\s*Ends?\b.{0,70}/i.exec(card.text);
  let closingText = closingTextMatch ? closingTextMatch[0] : '';
  closingText = closingText
    .replace(/\s*(?:…|\.{3}|See more|View more|Comment as|Like|Reply).*$/i, '')
    .trim();

  return {
    postId,
    numericGroupId: numericId,
    entry: {
      post_url: '',
      lot_number: lotNumber,
      title_hint: '',
      closes_at: closingAt ? closingAt.toISOString() : '',
      closing_text: closingAt ? closingText : '',
      source_post_id: postId,
      source_fbid: matchingPhoto ? matchingPhoto.fbid : '',
      source_photo_url: matchingPhoto && numericId
        ? `${origin}/photo/?fbid=${matchingPhoto.fbid}&set=g.${numericId}`
        : '',
      source_post_url: `${origin}/groups/${encodeURIComponent('__GROUP__')}/posts/${postId}/`,
    },
    matchingPhoto: Boolean(matchingPhoto),
  };
}

async function waitForGroupFeed(page, timeoutMs, groupUrl) {
  const stopAt = Date.now() + timeoutMs;

  while (Date.now() < stopAt) {
    const loginProblem = await detectFacebookLoginProblem(page).catch(() => null);
    if (loginProblem) {
      throw new FacebookLoginProblemError(loginProblem, groupUrl);
    }
    const ready = await page
      .evaluate(() => {
        const feed = [...document.querySelectorAll('[role="feed"]')].find((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        return Boolean(feed && feed.children.length >= 2);
      })
      .catch(() => false);
    if (ready) {
      return true;
    }
    await page.waitForTimeout(250);
  }

  return false;
}

export async function discoverAuctionPosts({
  groupUrl = DEFAULT_FACEBOOK_GROUP_URL,
  searchQuery = null,
  auctionDate = new Date(),
  targetDateKey = formatBoiseDateKey(auctionDate),
  maxPosts = 300,
  maxScrolls = DEFAULT_MAX_SCROLLS,
  scrollStepPx = DEFAULT_SCROLL_STEP_PX,
  scrollPauseMs = DEFAULT_SCROLL_PAUSE_MS,
  initialWaitMs = null,
  maxStagnantScrolls = DEFAULT_MAX_STAGNANT_SCROLLS,
  profileDir,
  headless = true,
  now = new Date(),
  onProgress = null,
} = {}) {
  const group = normalizeGroupUrl(groupUrl);
  const todayKey = formatBoiseDateKey(now);
  const historical = targetDateKey < todayKey;
  const targetParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(targetDateKey);
  const defaultHistoricalSearch = targetParts
    ? `Auction Ends Today ${Number(targetParts[2])}/${Number(targetParts[3])} at`
    : '';
  const effectiveSearchQuery =
    searchQuery !== null && searchQuery !== undefined
      ? String(searchQuery).trim()
      : historical
        ? defaultHistoricalSearch
        : '';
  const searchMode = Boolean(effectiveSearchQuery);
  const feedUrl = searchMode
    ? `${group.origin}/groups/${encodeURIComponent(group.groupKey)}/search/?q=${encodeURIComponent(effectiveSearchQuery)}`
    : group.url;
  const initialDelayMs =
    initialWaitMs ?? (group.host.endsWith('facebook.com') ? DEFAULT_INITIAL_WAIT_MS : 0);
  const { context, profileDir: resolvedProfileDir } = await launchFacebookContext({
    profileDir,
    headless,
  });

  try {
    const page = await context.newPage();
    try {
      const response = await page.goto(feedUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 45_000,
      });
      let loginProblem = await detectFacebookLoginProblem(page);
      if (loginProblem) {
        throw new FacebookLoginProblemError(loginProblem, group.url);
      }
      if (response && !response.ok()) {
        throw new Error(`Group page returned HTTP ${response.status()}.`);
      }

      await waitForGroupFeed(page, DEFAULT_FEED_WAIT_MS, group.url);
      if (initialDelayMs > 0) {
        await page.waitForTimeout(initialDelayMs);
      }
      await dismissFacebookRestriction(page);
      try {
        const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
        await page.mouse.move(Math.round(viewport.width / 2), Math.round(viewport.height / 2));
      } catch {}

      const foundByLot = new Map();
      const skipped = { otherDate: 0, noClosing: 0, noLot: 0, noLink: 0 };
      const seenNonPostCards = new Set();
      let scrolls = 0;
      let scannedCards = 0;
      let stagnantScrolls = 0;
      let olderDateSeen = 0;
      let noGrowthScrolls = 0;
      let lastBottomSignature = '';
      let lastFeedChildren = -1;
      let stagnantFeedChildrenScrolls = 0;
      let stoppedReason = 'limit';

      for (let step = 0; step <= maxScrolls && foundByLot.size < maxPosts; step += 1) {
        if (step > 0) {
          await page.mouse.wheel(0, scrollStepPx);
          scrolls += 1;
          const pause =
            scrollPauseMs > 0 ? Math.round(scrollPauseMs * (0.8 + Math.random() * 0.4)) : 0;
          if (pause > 0) {
            await page.waitForTimeout(pause);
          }
        }

        loginProblem = await detectFacebookLoginProblem(page).catch(() => null);
        if (loginProblem) {
          throw new FacebookLoginProblemError(loginProblem, group.url);
        }
        await dismissFacebookRestriction(page, { settleMs: 150 });

        const expandedCaptions = await page
          .evaluate(expandTruncatedAuctionCaptionsInPage)
          .catch(() => 0);
        if (expandedCaptions > 0) {
          await page.waitForTimeout(600);
        }

        const feedState = await page.evaluate(collectAuctionCardsInPage);
        let newPosts = 0;

        for (const card of feedState.cards) {
          scannedCards += 1;
          const cardKey = card.links.find((link) => /\/posts\/(\d+)/.test(link) || /set=gm\.\d+/.test(link)) ||
            card.links[0] ||
            `text:${card.text.slice(0, 80)}`;
          if (seenNonPostCards.has(cardKey)) {
            continue;
          }

          const parsed = parseFeedCard(card, {
            targetDateKey,
            now,
            origin: group.origin,
            host: group.host,
            historical,
          });
          if (!parsed) {
            seenNonPostCards.add(cardKey);
            skipped.noLink += 1;
            continue;
          }
          if (parsed.skipped) {
            seenNonPostCards.add(cardKey);
            skipped[parsed.skipped] = (skipped[parsed.skipped] ?? 0) + 1;
            if (
              parsed.skipped === 'otherDate' &&
              parsed.dateKey &&
              parsed.dateKey < targetDateKey &&
              foundByLot.size > 0
            ) {
              olderDateSeen += 1;
            }
            continue;
          }

          const groupNumericId = parsed.numericGroupId || group.numericGroupId;
          if (!groupNumericId) {
            seenNonPostCards.add(cardKey);
            skipped.noLink += 1;
            continue;
          }

          const photoUrl = parsed.matchingPhoto
            ? `${group.origin}/photo/?fbid=${parsed.entry.source_fbid}&set=g.${groupNumericId}`
            : '';
          const postUrl =
            photoUrl || `${group.origin}/groups/${encodeURIComponent(group.groupKey)}/posts/${parsed.postId}/`;
          const lotKey = normalizeLotKey(parsed.entry.lot_number);
          seenNonPostCards.add(cardKey);
          if (foundByLot.has(lotKey)) {
            continue;
          }

          foundByLot.set(lotKey, {
            ...parsed.entry,
            post_url: postUrl,
            source_photo_url: photoUrl,
            source_post_url: `${group.origin}/groups/${encodeURIComponent(group.groupKey)}/posts/${parsed.postId}/`,
          });
          newPosts += 1;
          if (foundByLot.size >= maxPosts) {
            stoppedReason = 'max-posts';
            break;
          }
        }

        if (newPosts > 0) {
          stagnantScrolls = 0;
        } else if (step > 0) {
          stagnantScrolls += 1;
        }

        if (step > 0 && !searchMode) {
          if (feedState.feedChildren <= lastFeedChildren) {
            stagnantFeedChildrenScrolls += 1;
          } else {
            stagnantFeedChildrenScrolls = 0;
          }
        }
        lastFeedChildren = feedState.feedChildren;

        if (
          !searchMode &&
          foundByLot.size < maxPosts &&
          ((stagnantFeedChildrenScrolls >= 8 && feedState.emptyCards > 0) ||
            stagnantFeedChildrenScrolls >= 15)
        ) {
          stoppedReason = 'feed-stalled';
          break;
        }

        if (historical || searchMode) {
          const signature = `${feedState.scrollHeight}:${feedState.feedChildren}`;
          if (feedState.atBottom) {
            if (signature === lastBottomSignature) {
              noGrowthScrolls += 1;
            } else {
              noGrowthScrolls = 0;
              lastBottomSignature = signature;
            }
          } else {
            noGrowthScrolls = 0;
          }
        }

        if (onProgress) {
          await onProgress({
            discovered: foundByLot.size,
            scrolls,
            step,
            scannedCards,
            skipped,
            olderDateSeen,
            newPosts,
            lots: [...foundByLot.values()].map((post) => post.lot_number),
            posts: [...foundByLot.values()],
          });
        }

        if (foundByLot.size >= maxPosts) {
          stoppedReason = 'max-posts';
          break;
        }
        if (searchMode) {
          if (stagnantScrolls >= Math.max(maxStagnantScrolls, 10)) {
            stoppedReason = 'no-more-search-results';
            break;
          }
          if (noGrowthScrolls >= 6) {
            stoppedReason = 'end-of-search-results';
            break;
          }
        } else if (historical) {
          if (foundByLot.size > 0 && olderDateSeen >= 2) {
            stoppedReason = 'passed-target-date';
            break;
          }
          if (noGrowthScrolls >= 6) {
            stoppedReason = 'end-of-feed';
            break;
          }
        } else if (stagnantScrolls >= maxStagnantScrolls) {
          stoppedReason = 'no-more-auction-posts';
          break;
        }
        if (step >= maxScrolls) {
          stoppedReason = 'max-scrolls';
        }
      }

      if (stoppedReason === 'feed-stalled') {
        const stalledError = new Error(
          `The group feed stopped loading after ${foundByLot.size} lot(s) in ${scrolls} scroll(s); refusing to write an incomplete manifest.`,
        );
        stalledError.exitCode = 5;
        stalledError.code = 'FEED_STALLED';
        throw stalledError;
      }

      const posts = [...foundByLot.values()].slice(0, maxPosts);
      return {
        group,
        targetDateKey,
        historical,
        searchQuery: effectiveSearchQuery,
        profileDir: resolvedProfileDir,
        posts,
        skipped,
        unresolvedClosing: posts.filter((post) => !post.closes_at).length,
        scannedCards,
        scrolls,
        stoppedReason,
      };
    } finally {
      await page.close().catch(() => {});
    }
  } finally {
    await context.close().catch(() => {});
  }
}

export function buildHistoricalSearchQueries(targetDateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(targetDateKey ?? ''));
  if (!match) {
    return [];
  }
  const month = Number(match[2]);
  const day = Number(match[3]);
  const queries = [];
  for (let minutes = 20 * 60 + 50; minutes <= 22 * 60 + 40; minutes += 10) {
    const hour24 = Math.floor(minutes / 60);
    const minute = minutes % 60;
    const hour12 = hour24 % 12 || 12;
    const marker = hour24 >= 12 ? 'pm' : 'am';
    queries.push(
      `Auction Ends Today ${month}/${day} at ${hour12}:${String(minute).padStart(2, '0')}${marker}`,
    );
  }
  return queries;
}

export async function discoverAllAuctionPostsForDate(options = {}) {
  const now = options.now ?? new Date();
  const targetDateKey = options.targetDateKey ?? formatBoiseDateKey(options.auctionDate ?? now);
  const todayKey = formatBoiseDateKey(now);
  const explicitSearch =
    options.searchQuery !== null &&
    options.searchQuery !== undefined &&
    String(options.searchQuery).trim() !== '';
  const historical = targetDateKey < todayKey;

  if (options.forceFeed) {
    try {
      const feedResult = await discoverAuctionPosts({ ...options, targetDateKey, now, searchQuery: '' });
      if (!historical || feedResult.posts.length > 0) {
        return feedResult;
      }
    } catch (error) {
      // A past-date feed scan can stall after today's/newer cards with 0
      // matching lots. Fall back to the historical search waves instead of
      // failing a backfill that `--feed` can no longer reach.
      if (!historical || error?.exitCode !== 5) {
        throw error;
      }
    }
    if (options.onFallback) {
      await options.onFallback({ targetDateKey });
    }
  } else if (!historical || explicitSearch) {
    return discoverAuctionPosts({ ...options, targetDateKey, now });
  }

  const queries = buildHistoricalSearchQueries(targetDateKey);
  const merged = new Map();
  const skippedTotals = { otherDate: 0, noClosing: 0, noLot: 0, noLink: 0 };
  let totalScrolls = 0;
  let scannedCards = 0;
  let lastStoppedReason = 'multi-query-complete';
  let lastSearchQuery = '';
  const { maxScrollsPerQuery = 90, maxScrolls: _ignoredMaxScrolls, searchQuery: _ignoredSearch, onWave, onProgress, ...rest } = options;

  for (let index = 0; index < queries.length; index += 1) {
    const query = queries[index];
    if (onWave) {
      await onWave({
        index: index + 1,
        total: queries.length,
        query,
        discovered: merged.size,
      });
    }
    const result = await discoverAuctionPosts({
      ...rest,
      targetDateKey,
      now,
      searchQuery: query,
      maxScrolls: maxScrollsPerQuery,
    });
    lastSearchQuery = result.searchQuery;
    totalScrolls += result.scrolls;
    scannedCards += result.scannedCards;
    lastStoppedReason = result.stoppedReason;
    for (const key of Object.keys(skippedTotals)) {
      skippedTotals[key] += result.skipped[key] ?? 0;
    }
    for (const post of result.posts) {
      const lotKey = normalizeLotKey(post.lot_number);
      if (!merged.has(lotKey)) {
        merged.set(lotKey, post);
      }
    }
    if (onProgress) {
      await onProgress({
        discovered: merged.size,
        scrolls: totalScrolls,
        step: index + 1,
        scannedCards,
        skipped: skippedTotals,
        olderDateSeen: 0,
        newPosts: result.posts.length,
        lots: [...merged.values()].map((post) => post.lot_number),
        posts: [...merged.values()],
        query,
        wave: index + 1,
        waves: queries.length,
      });
    }
  }

  const group = normalizeGroupUrl(options.groupUrl ?? DEFAULT_FACEBOOK_GROUP_URL);
  const posts = [...merged.values()];
  return {
    group,
    targetDateKey,
    historical: true,
    searchQuery: lastSearchQuery,
    searchQueries: queries,
    profileDir: options.profileDir ?? '',
    posts,
    skipped: skippedTotals,
    unresolvedClosing: posts.filter((post) => !post.closes_at).length,
    scannedCards,
    scrolls: totalScrolls,
    stoppedReason: lastStoppedReason === 'max-posts' ? 'max-posts' : 'multi-query-complete',
  };
}
