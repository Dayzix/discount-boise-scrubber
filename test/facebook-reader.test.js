import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
} from '../src/auction.js';
import {
  FacebookLoginProblemError,
  dismissFacebookRestriction,
  launchFacebookContext,
} from '../src/facebook/profile.js';
import {
  extractFacebookItemDescription,
  extractFacebookLotNumber,
  readFacebookPost,
} from '../src/facebook/reader.js';
import { parseClosingTime } from '../src/time.js';
import {
  absoluteComment,
  checkpointPage,
  loginPage,
  photoViewerPage,
  postPage,
  startMockServer,
  tooltipComment,
  unavailablePage,
} from '../test-support/facebook-mock.mjs';

let server;
let context;
let profileDir;
let closingAt;
const now = new Date('2026-12-27T15:00:00Z');

function buildRoutes() {
  const busyInitial = [
    tooltipComment({
      author: 'Maya C.',
      tooltip: 'December 26, 2026 at 9:58 PM',
      relative: '2h',
      id: 'maya',
    }),
    tooltipComment({
      author: 'Diego R.',
      tooltip: 'December 26, 2026 at 10:00 PM',
      relative: '1h',
      id: 'diego',
    }),
  ].join('\n');
  const busyHidden = absoluteComment({
    author: 'Alex P.',
    iso: '2026-12-26T22:03:00-07:00',
    id: 'alex',
  });

  return {
    '/busy': postPage({
      title: 'Lot 14 — Busy Quilt',
      commentsHtml: `${busyInitial}\n<div id="hidden-comments"></div>`,
      extraHtml: '<button id="view-more" type="button">View all 3 comments</button><span id="count"></span>',
      script: `
        document.getElementById('view-more').addEventListener('click', () => {
          document.getElementById('hidden-comments').innerHTML = ${JSON.stringify(busyHidden)};
          document.getElementById('view-more').remove();
          document.getElementById('count').textContent = '3 comments';
        });
      `,
    }),
    '/incomplete': postPage({
      title: 'Lot 15 — Truncated Thread',
      commentsHtml: [
        absoluteComment({ author: 'Maya C.', iso: '2026-12-26T21:50:00-07:00', id: 'm' }),
        absoluteComment({ author: 'Diego R.', iso: '2026-12-26T21:55:00-07:00', id: 'd' }),
      ].join('\n'),
      extraHtml: '<button type="button">View more comments</button><span>4 comments</span>',
    }),
    '/count-mismatch': postPage({
      title: 'Lot 16 — Count Mismatch',
      commentsHtml: [
        absoluteComment({ author: 'Maya C.', iso: '2026-12-26T21:50:00-07:00', id: 'm' }),
        absoluteComment({ author: 'Diego R.', iso: '2026-12-26T21:55:00-07:00', id: 'd' }),
      ].join('\n'),
      extraHtml: '<span>5 comments</span>',
    }),
    '/missing-time': postPage({
      title: 'Lot 17 — Unclear Time',
      commentsHtml: [
        absoluteComment({ author: 'Maya C.', iso: '2026-12-26T21:50:00-07:00', id: 'm' }),
        tooltipComment({
          author: 'Priya S.',
          tooltip: 'a little while ago',
          relative: '2h',
          id: 'p',
        }),
      ].join('\n'),
      extraHtml: '<span>2 comments</span>',
    }),
    '/no-comments': postPage({
      title: 'Lot 18 — No Comments',
      commentsHtml: '',
      extraHtml: '<p>No comments yet.</p>',
    }),
    '/no-comments-unconfirmed': postPage({
      title: 'Lot 19 — Blank Comments Area',
      commentsHtml: '',
      composer: false,
    }),
    '/late-only': postPage({
      title: 'Lot 20 — Late Only',
      commentsHtml: [
        absoluteComment({ author: 'Alex P.', iso: '2026-12-26T22:05:00-07:00', id: 'a' }),
        absoluteComment({ author: 'Sam R.', iso: '2026-12-26T22:10:00-07:00', id: 's' }),
      ].join('\n'),
      extraHtml: '<span>2 comments</span>',
    }),
    '/relevance-filter': postPage({
      title: 'Lot 21 — Relevance Filter',
      commentsHtml: absoluteComment({
        author: 'Maya C.',
        iso: '2026-12-26T21:50:00-07:00',
        id: 'm',
      }),
      extraHtml: '<span>1 comment</span><p>Most relevant is selected, so some comments may have been filtered out.</p>',
    }),
    '/missing-author': postPage({
      title: 'Lot 22 — Missing Author',
      commentsHtml: tooltipComment({
        author: '',
        tooltip: 'December 26, 2026 at 9:50 PM',
        relative: '2h',
        id: 'x',
      }),
      composer: true,
    }),
    '/described-by': postPage({
      title: 'Lot 23 — Described By',
      body: 'Auction Ends Today 12/26 at 10:10pm (MST)',
      commentsHtml: `
        <div role="article" aria-label="Comment by Regina Nordgreen 3 hours ago">
          <span>Regina Nordgreen</span>
          <div dir="auto">$20</div>
          <div>
            <div aria-hidden="true" id="desc-23">Saturday, December 26, 2026 at 7:49 PM</div>
            <a role="link" aria-describedby="desc-23" aria-label="3h, 3 hours ago, view comment" href="?comment_id=23">3h</a>
          </div>
          <a role="link" href="?like=23">Like</a>
        </div>`,
      extraHtml: '<span>1 comment</span>',
    }),
    '/unavailable': unavailablePage(),
    '/http-500': { status: 500, html: '<h1>Server error</h1>' },
    '/login': loginPage(),
    '/checkpoint': checkpointPage(),
    '/mismatch': postPage({
      title: 'Lot 99 — Wrong Lot',
      commentsHtml: absoluteComment({
        author: 'Maya C.',
        iso: '2026-12-26T21:50:00-07:00',
        id: 'm',
      }),
    }),
    '/no-lot': postPage({
      title: 'Vintage Chair With No Lot Line',
      body: 'Auction closes tonight.',
      commentsHtml: absoluteComment({
        author: 'Maya C.',
        iso: '2026-12-26T21:50:00-07:00',
        id: 'm',
      }),
    }),
    '/unrecognized': `<!doctype html><html><body><div role="main"><div role="article"><p>Unstructured post content.</p></div></div></body></html>`,
    '/photo-no-closing': photoViewerPage({
      title: 'Lot Color Note Only',
      lot: 'Sun241',
      closesText: '',
      comments: [
        {
          author: 'Susan Henderson-Fife',
          relativeLabel: '52 minutes ago',
          shortTime: '52m',
          tooltip: 'Saturday, December 26, 2026 at 7:07 PM',
          bid: '30',
        },
      ],
    }),
    '/photo-no-bid': photoViewerPage({
      title: 'Handmade Quilt',
      lot: 'Sun270',
      closesText: 'Auction Ends 12/26 at 10:10pm (MST)',
      comments: [
        {
          author: 'Morgan T.',
          relativeLabel: '5 minutes ago',
          shortTime: '5m',
          tooltip: 'Saturday, December 26, 2026 at 10:05 PM',
          bid: 'I will take it',
        },
      ],
    }),
    '/photo-closing-mismatch': photoViewerPage({
      title: 'Lot Closing Mismatch',
      lot: 'Sun260',
      closesText: 'Auction Ends 12/26 at 10:10pm (MST)',
      comments: [
        {
          author: 'Susan Henderson-Fife',
          relativeLabel: '52 minutes ago',
          shortTime: '52m',
          tooltip: 'Saturday, December 26, 2026 at 7:07 PM',
          bid: '30',
        },
      ],
    }),
    '/photo-viewer': photoViewerPage({
      title:
        'vctops 3-Piece 100% Cotton Bedspread Coverlet Set King Size Elegant Floral Embroidered Reversible Patchwork 1 Quilt and 2 Pillow Shams (Flower B,King)',
      lot: 'Sun191',
      comments: [
        {
          author: 'Morgan T.',
          relativeLabel: 'about an hour ago',
          shortTime: '1h',
          tooltip: 'Saturday, December 26, 2026 at 10:05 PM',
          bid: '35',
        },
        {
          author: 'Susan Henderson-Fife',
          relativeLabel: '52 minutes ago',
          shortTime: '52m',
          tooltip: 'Saturday, December 26, 2026 at 7:07 PM',
          bid: '30',
        },
        {
          author: 'Casey Brydson',
          relativeLabel: '8 hours ago',
          shortTime: '8h',
          tooltip: 'Saturday, December 26, 2026 at 11:05 AM',
          bid: '25',
        },
        {
          author: 'Caitlyn Castellano',
          relativeLabel: '9 hours ago',
          shortTime: '9h',
          tooltip: 'Saturday, December 26, 2026 at 10:05 AM',
          bid: '20',
        },
        {
          author: 'Gaby Example',
          relativeLabel: '10 hours ago',
          shortTime: '10h',
          tooltip: 'Saturday, December 26, 2026 at 9:05 AM',
          bid: '10',
        },
        {
          author: 'Jeanne McCrary',
          relativeLabel: '10 hours ago',
          shortTime: '10h',
          tooltip: 'Saturday, December 26, 2026 at 9:00 AM',
          bid: '5',
        },
      ],
    }),
  };
}

before(async () => {
  closingAt = parseClosingTime('2026-12-26 22:00');
  profileDir = await mkdtemp(path.join(os.tmpdir(), 'fb-reader-profile-'));
  server = await startMockServer(buildRoutes());
  const launched = await launchFacebookContext({ profileDir, headless: true });
  context = launched.context;
});

after(async () => {
  try {
    if (context) {
      await context.close().catch(() => {});
    }
  } finally {
    try {
      if (server) {
        await server.close();
      }
    } finally {
      if (profileDir) {
        await rm(profileDir, { recursive: true, force: true });
      }
    }
  }
});

function read(route, target = {}, options = {}) {
  return readFacebookPost(
    context,
    {
      post_url: `${server.baseUrl}${route}`,
      lot_number: '14',
      title_hint: 'Lot 14 — Hint',
      ...target,
    },
    closingAt,
    { now, ...options },
  );
}

test('extractFacebookLotNumber handles Auction Number labels and falls back to Lot labels', () => {
  assert.equal(extractFacebookLotNumber('Auction Number - Sun191\nAuction Ends Today'), 'Sun191');
  assert.equal(extractFacebookLotNumber('Auction Number: Fri204'), 'Fri204');
  assert.equal(extractFacebookLotNumber('Auction #14'), '14');
  assert.equal(extractFacebookLotNumber('Lot #27 — Board'), '27');
  assert.equal(extractFacebookLotNumber('No identifier here'), '');
});

test('extractFacebookItemDescription skips leading Note lines and stops at Auction Number', () => {
  assert.equal(
    extractFacebookItemDescription(
      'Note: Blue\nBaby Play Mat for Floor, 1.3" Thick\nAuction Number - Sun245\nAuction Ends Today 12/27 at 10:30pm (MST)',
    ),
    'Baby Play Mat for Floor, 1.3" Thick',
  );
  assert.equal(
    extractFacebookItemDescription(
      'My favorite couch\nAuction Number - Sun251\nAuction Ends Today 12/27 at 10:20pm (MST)',
    ),
    'My favorite couch',
  );
  assert.equal(
    extractFacebookItemDescription('Lot 14 — Chair\nSecond line'),
    'Lot 14 — Chair',
  );
  assert.equal(extractFacebookItemDescription('Note: Red\nVintage Lamp'), 'Vintage Lamp');
  assert.equal(extractFacebookItemDescription(''), '');
});

test('dismissFacebookRestriction closes the multiple-sessions dialog with Escape', async () => {
  const page = await context.newPage();
  try {
    await page.setContent(`<!doctype html><html><body>
      <div role="dialog" id="notice">
        <div>What happened</div>
        <div>We added a restriction to your account</div>
        <div>You can't create multiple sessions</div>
        <div aria-label="Close" role="button">X</div>
      </div>
      <script>
        document.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') document.getElementById('notice').remove();
        });
      </script>
    </body></html>`);
    const dismissed = await dismissFacebookRestriction(page, { settleMs: 20 });
    assert.equal(dismissed, true);
    assert.equal(await page.locator('#notice').count(), 0);
  } finally {
    await page.close().catch(() => {});
  }
});

test('comment timestamps come from aria-describedby absolute text without hovering when an overlay blocks the mouse', async () => {
  const row = await read('/described-by', { lot_number: '23' });

  assert.equal(row.status, STATUS_OK);
  assert.equal(row.latest_commenter, 'Regina Nordgreen');
  assert.equal(row.comment_time, '2026-12-26 19:49:00 MST');
  assert.equal(row.bid, '$20.00');
  assert.equal(row.comments_before_cutoff, 1);
});

test('photo-viewer layout outside role=main uses Auction Number, relative aria labels, and fresh tooltip timestamps', async () => {
  const row = await read('/photo-viewer', { lot_number: '', title_hint: '' });

  assert.equal(row.status, STATUS_OK);
  assert.equal(
    row.title,
    'vctops 3-Piece 100% Cotton Bedspread Coverlet Set King Size Elegant Floral Embroidered Reversible Patchwork 1 Quilt and 2 Pillow Shams (Flower B,King)',
  );
  assert.equal(row.lot_number, 'Sun191');
  assert.equal(row.observed_lot_number, 'Sun191');
  assert.equal(row.latest_commenter, 'Morgan T.');
  assert.equal(row.comment_time, '2026-12-26 22:05:00 MST');
  assert.equal(row.observed_comment_count, 6);
  assert.equal(row.comments_before_cutoff, 6);
  assert.equal(row.comments_after_cutoff, 0);
  assert.equal(row.thread_complete, true);
  assert.equal(row.message_source, 'heuristic-auction-post');
  assert.equal(row.closing_time, '2026-12-26 22:10:00 MST');
  assert.equal(row.closing_source, 'post');
  assert.equal(row.closing_text, 'Auction Ends 12/26 at 10:10pm (MST)');
  assert.equal(row.item_description, row.title);
  assert.equal(row.bid, '$35.00');
  assert.ok(row.short_description.length <= 61);
});

test('a winning comment with no readable bid amount becomes Needs review', async () => {
  const row = await read('/photo-no-bid', {
    lot_number: 'Sun270',
    title_hint: '',
    closes_at: '2026-12-27T05:10:00.000Z',
  });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.bid, '');
  assert.equal(row.latest_commenter, '');
  assert.match(row.reviewReason, /readable bid amount/);
});

test('a Facebook post with no readable closing time is Needs review unless the manifest supplies one', async () => {
  const missing = await read(
    '/photo-no-closing',
    { lot_number: 'Sun241', title_hint: '' },
    { requireClosing: true },
  );
  assert.equal(missing.status, STATUS_NEEDS_REVIEW);
  assert.equal(missing.latest_commenter, '');
  assert.equal(missing.closing_source, 'none');
  assert.equal(missing.closing_time, '');
  assert.match(missing.reviewReason, /closing time could not be read/i);

  const supplied = await read(
    '/photo-no-closing',
    {
      lot_number: 'Sun241',
      title_hint: '',
      closes_at: '2026-12-26T22:30:00-07:00',
      closing_text: 'Manifest cutoff',
    },
    { requireClosing: true },
  );
  assert.equal(supplied.status, STATUS_OK);
  assert.equal(supplied.latest_commenter, 'Susan Henderson-Fife');
  assert.equal(supplied.closing_source, 'manifest');
  assert.equal(supplied.closing_time, '2026-12-26 22:30:00 MST');
});

test('a closing time that disagrees with the manifest is Needs review', async () => {
  const row = await read('/photo-closing-mismatch', {
    lot_number: 'Sun260',
    title_hint: '',
    closes_at: '2026-12-26T22:30:00-07:00',
  });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.latest_commenter, '');
  assert.match(row.reviewReason, /Closing time mismatch/);
  assert.match(row.reviewReason, /22:10:00 MST/);
  assert.match(row.reviewReason, /22:30:00 MST/);
});

test('the dedicated browser profile is local, private (0700), and persists data', async () => {
  const info = await stat(profileDir);
  assert.equal(info.mode & 0o777, 0o700);
  const entries = await readdir(profileDir);
  assert.ok(entries.length > 0);
});

test('read-only busy thread expands hidden comments, resolves tooltip timestamps, and picks the exact-cutoff commenter', async () => {
  const row = await read('/busy');

  assert.equal(row.status, STATUS_OK);
  assert.equal(row.title, 'Lot 14 — Busy Quilt');
  assert.equal(row.lot_number, '14');
  assert.equal(row.latest_commenter, 'Diego R.');
  assert.equal(row.comment_time, '2026-12-26 22:00:00 MST');
  assert.equal(row.comments_before_cutoff, 2);
  assert.equal(row.comments_after_cutoff, 1);
  assert.equal(row.thread_complete, true);
  assert.equal(row.declared_comment_count, 3);
  assert.equal(row.observed_comment_count, 3);
  assert.equal(row.expand_clicks, 1);
  assert.equal(row.observed_title, 'Lot 14 — Busy Quilt');
  assert.equal(row.observed_lot_number, '14');
});

test('an expander that cannot be opened completely becomes Needs review with blank commenter', async () => {
  const row = await read('/incomplete', { lot_number: '15', title_hint: 'Lot 15 — Hint' });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.latest_commenter, '');
  assert.equal(row.comment_time, '');
  assert.equal(row.thread_complete, false);
  assert.match(row.reviewReason, /Thread could not be read completely/);
  assert.match(row.reviewReason, /view more/i);
});

test('a declared comment count larger than the comments found becomes Needs review', async () => {
  const row = await read('/count-mismatch', { lot_number: '16', title_hint: 'Lot 16 — Hint' });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.latest_commenter, '');
  assert.equal(row.thread_complete, false);
  assert.equal(row.declared_comment_count, 5);
  assert.equal(row.observed_comment_count, 2);
  assert.match(row.reviewReason, /count mismatch \(Facebook shows 5, reader found 2\)/);
});

test('a missing or unreadable timestamp becomes Needs review instead of guessing', async () => {
  const row = await read('/missing-time', { lot_number: '17', title_hint: 'Lot 17 — Hint' });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.latest_commenter, '');
  assert.equal(row.comment_time, '');
  assert.match(row.reviewReason, /Priya S\./);
  assert.match(row.reviewReason, /unclear time/);
});

test('a missing comment author marks the thread incomplete', async () => {
  const row = await read('/missing-author', { lot_number: '22', title_hint: 'Lot 22 — Hint' });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.thread_complete, false);
  assert.match(row.reviewReason, /no readable author/);
});

test('no-comments posts resolve only when the empty comments area is confirmed', async () => {
  const confirmed = await read('/no-comments', { lot_number: '18', title_hint: 'Lot 18 — Hint' });
  assert.equal(confirmed.status, STATUS_NO_COMMENTS);
  assert.equal(confirmed.thread_complete, true);
  assert.equal(confirmed.observed_comment_count, 0);

  const unconfirmed = await read('/no-comments-unconfirmed', {
    lot_number: '19',
    title_hint: 'Lot 19 — Hint',
  });
  assert.equal(unconfirmed.status, STATUS_NEEDS_REVIEW);
  assert.match(unconfirmed.reviewReason, /could not be confirmed/);
});

test('comments only after the cutoff produce No comments. with before/after counts', async () => {
  const row = await read('/late-only', { lot_number: '20', title_hint: 'Lot 20 — Hint' });

  assert.equal(row.status, STATUS_NO_COMMENTS);
  assert.equal(row.latest_commenter, '');
  assert.equal(row.comments_before_cutoff, 0);
  assert.equal(row.comments_after_cutoff, 2);
});

test('the Most relevant filtering notice marks the thread Needs review', async () => {
  const row = await read('/relevance-filter', { lot_number: '21', title_hint: 'Lot 21 — Hint' });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.thread_complete, false);
  assert.match(row.reviewReason, /filtered out/);
});

test('failed loads and unavailable posts become Couldn’t read. with fallback lot/title', async () => {
  const unavailable = await read('/unavailable', { lot_number: '23', title_hint: 'Lot 23 — Hint' });
  assert.equal(unavailable.status, STATUS_COULD_NOT_READ);
  assert.equal(unavailable.title, 'Lot 23 — Hint');
  assert.equal(unavailable.lot_number, '23');
  assert.match(unavailable.reviewReason, /unavailable/);

  const httpError = await read('/http-500', { lot_number: '24', title_hint: 'Lot 24 — Hint' });
  assert.equal(httpError.status, STATUS_COULD_NOT_READ);
  assert.equal(httpError.lot_number, '24');
  assert.match(httpError.reviewReason, /HTTP 500/);
});

test('a lot mismatch or missing lot in the post is Needs review', async () => {
  const mismatch = await read('/mismatch', { lot_number: '30', title_hint: 'Lot 30 — Hint' });
  assert.equal(mismatch.status, STATUS_NEEDS_REVIEW);
  assert.equal(mismatch.lot_number, '99');
  assert.equal(mismatch.observed_lot_number, '99');
  assert.match(mismatch.reviewReason, /Lot number mismatch/);

  const noLot = await read('/no-lot', { lot_number: '31', title_hint: 'Lot 31 — Hint' });
  assert.equal(noLot.status, STATUS_NEEDS_REVIEW);
  assert.equal(noLot.lot_number, '31');
  assert.equal(noLot.observed_lot_number, '');
  assert.match(noLot.reviewReason, /Lot number could not be read/);
});

test('unrecognized post text becomes Needs review rather than a guessed title', async () => {
  const row = await read('/unrecognized', { lot_number: '32', title_hint: 'Lot 32 — Hint' });

  assert.equal(row.status, STATUS_NEEDS_REVIEW);
  assert.equal(row.title, 'Lot 32 — Hint');
  assert.equal(row.observed_title, '');
  assert.match(row.reviewReason, /Post text could not be identified/);
});

test('login and checkpoint pages raise a login problem instead of per-post rows', async () => {
  await assert.rejects(
    read('/login', { lot_number: '40' }),
    (error) => error instanceof FacebookLoginProblemError && error.kind === 'login',
  );
  await assert.rejects(
    read('/checkpoint', { lot_number: '41' }),
    (error) => error instanceof FacebookLoginProblemError && error.kind === 'checkpoint',
  );
});
