import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
  dedupeRowsByLot,
  toCsv,
  verifyDailyRows,
} from '../src/auction.js';
import {
  DEMO_DUPLICATE_POST_COUNT,
  DEMO_POST_COUNT,
  DEMO_SCENARIO_COUNTS,
  DEMO_UNIQUE_LOT_COUNT,
} from '../src/demo-data.js';
import { startFixtureServer } from '../src/fixture-server.js';
import { collectAuctionRows } from '../src/scraper.js';
import { formatBoiseDateTime, parseClosingTime } from '../src/time.js';

async function startHtmlServer(html) {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections?.();
      }),
  };
}

function expectedOutcome(post, cutoff) {
  if (post.scenario === 'failed-load') {
    return { status: STATUS_COULD_NOT_READ };
  }
  if (post.scenario === 'missing-timestamp') {
    return { status: STATUS_NEEDS_REVIEW };
  }

  let latest = null;
  for (const comment of post.comments) {
    if (!(comment.at instanceof Date) || comment.at.getTime() > cutoff.getTime()) {
      continue;
    }
    if (!latest || comment.at.getTime() >= latest.at.getTime()) {
      latest = comment;
    }
  }

  if (!latest) {
    return { status: STATUS_NO_COMMENTS };
  }

  return {
    status: STATUS_OK,
    latestCommenter: latest.author,
    commentTime: formatBoiseDateTime(latest.at),
  };
}

let browser;
let fixture;
let closingAt;
let targets;
let rawRows;
let rows;
let duplicates;
let primaryPosts;
let rowByLot;

before(async () => {
  closingAt = parseClosingTime('2026-12-26 22:00');
  fixture = await startFixtureServer({ closingAt });
  browser = await chromium.launch({ headless: true });

  targets = fixture.posts.map((post) => ({
    url: `${fixture.baseUrl}/posts/${encodeURIComponent(post.slug)}`,
    lotNumber: post.lotNumber,
    title: post.title,
  }));

  rawRows = await collectAuctionRows({ browser, urls: targets, closingAt });
  const deduped = dedupeRowsByLot(rawRows);
  rows = deduped.rows;
  duplicates = deduped.duplicates;
  primaryPosts = fixture.posts.filter((post) => !post.isDuplicate);
  rowByLot = new Map(rows.map((row) => [row.lot_number, row]));
});

after(async () => {
  try {
    if (browser) {
      await browser.close();
    }
  } finally {
    if (fixture) {
      await fixture.close();
    }
  }
});

test('demo dataset has 300 posts, 288 unique lots, 12 duplicates, and all scenario counts', () => {
  assert.equal(fixture.posts.length, DEMO_POST_COUNT);
  assert.equal(fixture.posts.length, 300);
  assert.equal(primaryPosts.length, DEMO_UNIQUE_LOT_COUNT);
  assert.equal(primaryPosts.length, 288);
  assert.equal(DEMO_DUPLICATE_POST_COUNT, 12);
  assert.equal(fixture.posts.length - primaryPosts.length, 12);
  assert.equal(
    Object.values(DEMO_SCENARIO_COUNTS).reduce((total, count) => total + count, 0),
    DEMO_UNIQUE_LOT_COUNT,
  );

  const scenarioCounts = {};
  for (const post of primaryPosts) {
    scenarioCounts[post.scenario] = (scenarioCounts[post.scenario] ?? 0) + 1;
  }
  assert.deepEqual(scenarioCounts, DEMO_SCENARIO_COUNTS);

  assert.equal(rawRows.length, DEMO_POST_COUNT);
  assert.equal(rows.length, DEMO_UNIQUE_LOT_COUNT);
  assert.equal(duplicates.length, DEMO_DUPLICATE_POST_COUNT);
  assert.equal(rawRows[0].post_url, targets[0].url);
  assert.equal(rawRows[rawRows.length - 1].post_url, targets[targets.length - 1].url);
});

test('every lot appears exactly once in the daily CSV and verification passes', () => {
  const expectedLotKeys = primaryPosts.map((post) => post.lotNumber);
  const verification = verifyDailyRows(rows, { expectedLotKeys });

  assert.equal(verification.ok, true);
  assert.equal(verification.rowCount, 288);
  assert.equal(verification.uniqueLotCount, 288);
  assert.equal(verification.expectedLotCount, 288);
  assert.equal(verification.blankLots, 0);
  assert.deepEqual(verification.duplicateLots, []);
  assert.deepEqual(verification.missingLots, []);
  assert.deepEqual(verification.unexpectedLots, []);
  assert.deepEqual(verification.statusCounts, {
    [STATUS_OK]: 230,
    [STATUS_NO_COMMENTS]: 28,
    [STATUS_COULD_NOT_READ]: 16,
    [STATUS_NEEDS_REVIEW]: 14,
  });

  const csv = toCsv(rows);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines.length, 289);
  assert.equal(lines[0], 'post_url,title,lot_number,latest_commenter,comment_time,status');

  const csvLots = [];
  for (const line of lines.slice(1)) {
    const fields = line.split(',');
    assert.equal(fields.length, 6);
    assert.equal(fields[0].includes('-duplicate'), false);
    csvLots.push(fields[2]);
  }

  assert.equal(csvLots.length, 288);
  assert.equal(new Set(csvLots).size, 288);
  assert.deepEqual(
    [...csvLots].sort((left, right) => Number(left) - Number(right)),
    expectedLotKeys,
  );
});

test('every primary lot matches the expected outcome for its scenario', () => {
  for (const post of primaryPosts) {
    const row = rowByLot.get(post.lotNumber);
    const expected = expectedOutcome(post, closingAt);

    assert.ok(row, `missing daily row for lot ${post.lotNumber}`);
    assert.equal(row.title, post.title);
    assert.equal(row.lot_number, post.lotNumber);
    assert.equal(row.post_url, `${fixture.baseUrl}/posts/${encodeURIComponent(post.slug)}`);
    assert.equal(row.status, expected.status, `lot ${post.lotNumber} (${post.scenario})`);

    if (expected.status === STATUS_OK) {
      assert.equal(row.latest_commenter, expected.latestCommenter);
      assert.equal(row.comment_time, expected.commentTime);
      assert.equal(row.reviewReason, undefined);
    } else {
      assert.equal(row.latest_commenter, '');
      assert.equal(row.comment_time, '');
    }
  }
});

test('out-of-order comments select by timestamp, not DOM order', () => {
  const post = primaryPosts.find((candidate) => candidate.scenario === 'out-of-order');
  const row = rowByLot.get(post.lotNumber);

  assert.equal(post.comments.length, 3);
  assert.ok(post.comments[0].at > post.comments[1].at);
  assert.ok(post.comments[0].at > post.comments[2].at);
  assert.equal(row.latest_commenter, post.comments[0].author);
  assert.notEqual(row.latest_commenter, post.comments[2].author);
  assert.equal(row.comment_time, formatBoiseDateTime(post.comments[0].at));
  assert.equal(row.status, STATUS_OK);
});

test('a comment exactly at 10:00 p.m. Boise time wins and later comments are ignored', () => {
  const post = primaryPosts.find((candidate) => candidate.scenario === 'at-closing');
  const row = rowByLot.get(post.lotNumber);
  const closingComment = post.comments[1];
  const afterComment = post.comments[2];

  assert.equal(closingComment.at.getTime(), closingAt.getTime());
  assert.ok(afterComment.at > closingAt);
  assert.equal(row.latest_commenter, closingComment.author);
  assert.equal(row.comment_time, '2026-12-26 22:00:00 MST');
  assert.notEqual(row.latest_commenter, afterComment.author);
  assert.equal(row.status, STATUS_OK);

  const allAtClosingRows = primaryPosts
    .filter((candidate) => candidate.scenario === 'at-closing')
    .map((candidate) => rowByLot.get(candidate.lotNumber));
  assert.equal(allAtClosingRows.length, DEMO_SCENARIO_COUNTS['at-closing']);
  assert.ok(allAtClosingRows.every((candidate) => candidate.comment_time.endsWith('22:00:00 MST')));
});

test('after-closing comments are ignored in favor of the last pre-cutoff commenter', () => {
  const post = primaryPosts.find((candidate) => candidate.scenario === 'after-closing');
  const row = rowByLot.get(post.lotNumber);
  const lastBefore = post.comments[1];
  const afterComments = post.comments.slice(2);

  assert.ok(afterComments.every((candidate) => candidate.at > closingAt));
  assert.equal(row.latest_commenter, lastBefore.author);
  assert.equal(row.comment_time, formatBoiseDateTime(lastBefore.at));
  assert.ok(afterComments.every((candidate) => candidate.author !== row.latest_commenter));
  assert.equal(row.status, STATUS_OK);
});

test('duplicate posts are skipped in favor of the first post for each lot', () => {
  const duplicatePosts = fixture.posts.filter((post) => post.isDuplicate);
  assert.equal(duplicatePosts.length, 12);

  for (const duplicate of duplicatePosts) {
    const row = rowByLot.get(duplicate.lotNumber);
    assert.equal(row.post_url, `${fixture.baseUrl}/posts/${encodeURIComponent(duplicate.duplicateOf)}`);
    assert.equal(row.post_url.includes('-duplicate'), false);
  }

  assert.equal(duplicates.length, 12);
  assert.ok(duplicates.every((entry) => entry.skippedPostUrl.includes('-duplicate')));
  assert.ok(duplicates.every((entry) => !entry.keptPostUrl.includes('-duplicate')));
  assert.equal(new Set(duplicates.map((entry) => entry.lotKey)).size, 12);
});

test('No comments., Couldn’t read., and Needs review. remain separate categories', () => {
  const noCommentPosts = primaryPosts.filter((post) =>
    ['no-comments', 'late-only'].includes(post.scenario),
  );
  const failedPosts = primaryPosts.filter((post) => post.scenario === 'failed-load');
  const missingTimePosts = primaryPosts.filter((post) => post.scenario === 'missing-timestamp');

  assert.equal(noCommentPosts.length, 28);
  assert.equal(failedPosts.length, 16);
  assert.equal(missingTimePosts.length, 14);

  for (const post of noCommentPosts) {
    const row = rowByLot.get(post.lotNumber);
    assert.equal(row.status, STATUS_NO_COMMENTS);
    assert.equal(row.latest_commenter, '');
    assert.equal(row.comment_time, '');
    assert.equal(row.reviewReason, undefined);
  }

  for (const post of failedPosts) {
    const row = rowByLot.get(post.lotNumber);
    assert.equal(row.status, STATUS_COULD_NOT_READ);
    assert.equal(row.latest_commenter, '');
    assert.equal(row.comment_time, '');
    assert.equal(row.title, post.title);
    assert.equal(row.lot_number, post.lotNumber);
    assert.match(row.reviewReason, /HTTP (404|500|503)/);
  }

  for (const post of missingTimePosts) {
    const row = rowByLot.get(post.lotNumber);
    assert.equal(row.status, STATUS_NEEDS_REVIEW);
    assert.equal(row.latest_commenter, '');
    assert.equal(row.comment_time, '');
    assert.match(row.reviewReason, /unclear time/);
  }

  assert.notEqual(STATUS_NO_COMMENTS, STATUS_COULD_NOT_READ);
  assert.notEqual(STATUS_NO_COMMENTS, STATUS_NEEDS_REVIEW);
  assert.notEqual(STATUS_COULD_NOT_READ, STATUS_NEEDS_REVIEW);
});

test('an unreadable post without fallback metadata is Couldn’t read. with blanks', async () => {
  const customFixture = await startFixtureServer({
    closingAt,
    posts: [{ slug: 'server-error', httpStatus: 500, title: 'Ignored', body: [], comments: [] }],
  });

  try {
    const [row] = await collectAuctionRows({
      browser,
      urls: [`${customFixture.baseUrl}/posts/server-error`],
      closingAt,
    });

    assert.equal(row.status, STATUS_COULD_NOT_READ);
    assert.equal(row.status === STATUS_NEEDS_REVIEW, false);
    assert.equal(row.title, '');
    assert.equal(row.lot_number, '');
    assert.match(row.reviewReason, /HTTP 500/);
  } finally {
    await customFixture.close();
  }
});

test('fallback lot and title metadata are used when a post fails to load', async () => {
  const customFixture = await startFixtureServer({
    closingAt,
    posts: [{ slug: 'server-error', httpStatus: 503, title: 'Lot 77 — Broken Item', body: [], comments: [] }],
  });

  try {
    const [row] = await collectAuctionRows({
      browser,
      urls: [
        {
          url: `${customFixture.baseUrl}/posts/server-error`,
          lotNumber: '77',
          title: 'Lot 77 — Broken Item',
        },
      ],
      closingAt,
    });

    assert.equal(row.status, STATUS_COULD_NOT_READ);
    assert.equal(row.title, 'Lot 77 — Broken Item');
    assert.equal(row.lot_number, '77');
    assert.match(row.reviewReason, /HTTP 503/);
  } finally {
    await customFixture.close();
  }
});

test('a post that cannot be reached is Couldn’t read.', async () => {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));

  const [row] = await collectAuctionRows({
    browser,
    urls: [`http://127.0.0.1:${port}/posts/unreachable`],
    closingAt,
    timeoutMs: 3_000,
  });

  assert.equal(row.status, STATUS_COULD_NOT_READ);
  assert.equal(row.title, '');
  assert.match(row.reviewReason, /Could not load the post/);
});

test('a page with HTTP 200 but no readable first line is Couldn’t read.', async () => {
  const customFixture = await startFixtureServer({
    closingAt,
    posts: [{ slug: 'blank-post', title: '', body: [], comments: [] }],
  });

  try {
    const [row] = await collectAuctionRows({
      browser,
      urls: [
        {
          url: `${customFixture.baseUrl}/posts/blank-post`,
          lotNumber: '91',
          title: 'Fallback title for blank page',
        },
      ],
      closingAt,
    });

    assert.equal(row.status, STATUS_COULD_NOT_READ);
    assert.equal(row.lot_number, '91');
    assert.equal(row.title, 'Fallback title for blank page');
    assert.match(row.reviewReason, /first line could not be read/);
  } finally {
    await customFixture.close();
  }
});

test('a post with no comments section is Couldn’t read., not No comments.', async () => {
  const htmlServer = await startHtmlServer(`<!doctype html>
<article class="post">
  <div class="post-body"><p>Lot 5 — Missing Comments Markup</p></div>
</article>`);

  try {
    const [row] = await collectAuctionRows({
      browser,
      urls: [`${htmlServer.baseUrl}/posts/missing-comments`],
      closingAt,
    });

    assert.equal(row.title, 'Lot 5 — Missing Comments Markup');
    assert.equal(row.lot_number, '5');
    assert.equal(row.status, STATUS_COULD_NOT_READ);
    assert.equal(row.status === STATUS_NEEDS_REVIEW, false);
    assert.match(row.reviewReason, /comments section was not found/);
  } finally {
    await htmlServer.close();
  }
});

test('a readable post with an unclear time is Needs review., not Couldn’t read.', async () => {
  const htmlServer = await startHtmlServer(`<!doctype html>
<article class="post">
  <div class="post-body"><p>Lot 6 — Unclear Time</p></div>
  <section class="comments">
    <article class="comment">
      <span class="comment-author">Casey Morgan</span>
      <time class="comment-time">a little while ago</time>
      <p>$25</p>
    </article>
  </section>
</article>`);

  try {
    const [row] = await collectAuctionRows({
      browser,
      urls: [`${htmlServer.baseUrl}/posts/unclear-time`],
      closingAt,
    });

    assert.equal(row.title, 'Lot 6 — Unclear Time');
    assert.equal(row.lot_number, '6');
    assert.equal(row.status, STATUS_NEEDS_REVIEW);
    assert.equal(row.status === STATUS_COULD_NOT_READ, false);
    assert.match(row.reviewReason, /unclear time/);
  } finally {
    await htmlServer.close();
  }
});

test('comments using a plain time[datetime] element are readable', async () => {
  const htmlServer = await startHtmlServer(`<!doctype html>
<article class="post">
  <div class="post-body"><p>Lot 7 — Plain Time Element</p></div>
  <section class="comments">
    <article class="comment">
      <span class="comment-author">Casey Morgan</span>
      <time datetime="2026-12-27T04:56:00Z">Dec 26</time>
      <p>$25</p>
    </article>
  </section>
</article>`);

  try {
    const [row] = await collectAuctionRows({
      browser,
      urls: [`${htmlServer.baseUrl}/posts/plain-time`],
      closingAt,
    });

    assert.equal(row.latest_commenter, 'Casey Morgan');
    assert.equal(row.comment_time, '2026-12-26 21:56:00 MST');
    assert.equal(row.status, STATUS_OK);
  } finally {
    await htmlServer.close();
  }
});

test('summer comments are converted to MDT and selected by timestamp, not page order', async () => {
  const summerClosing = parseClosingTime('2026-07-04 22:00');
  const customFixture = await startFixtureServer({
    closingAt: summerClosing,
    posts: [
      {
        slug: 'summer-lot',
        title: 'Lot 9 — Summer Quilt',
        body: ['Auction closes at 10:00 p.m. MDT.'],
        comments: [
          {
            author: 'Avery Brooks',
            text: '$45',
            at: new Date('2026-07-05T04:01:00Z'),
          },
          {
            author: 'Blake Nguyen',
            text: '$40',
            at: new Date('2026-07-05T03:57:00Z'),
          },
        ],
      },
    ],
  });

  try {
    const [row] = await collectAuctionRows({
      browser,
      urls: [`${customFixture.baseUrl}/posts/summer-lot`],
      closingAt: summerClosing,
    });

    assert.equal(row.title, 'Lot 9 — Summer Quilt');
    assert.equal(row.lot_number, '9');
    assert.equal(row.latest_commenter, 'Blake Nguyen');
    assert.equal(row.comment_time, '2026-07-04 21:57:00 MDT');
    assert.equal(row.status, STATUS_OK);
  } finally {
    await customFixture.close();
  }
});
