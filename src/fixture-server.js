import http from 'node:http';
import { createDemoPosts } from './demo-data.js';
import { formatBoiseDateTime } from './time.js';

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

function pageShell({ pageTitle, content }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(pageTitle)}</title>
<style>
:root { color-scheme: light; --ink:#1c1e21; --muted:#65676b; --line:#dadde1; --paper:#f0f2f5; --card:#fff; --accent:#1877f2; }
* { box-sizing: border-box; }
body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
.topbar { background:var(--card); border-bottom:1px solid var(--line); padding:12px 20px; font-weight:700; }
.topbar span { color:var(--accent); }
main { max-width:680px; margin:24px auto; padding:0 16px 40px; }
.post { background:var(--card); border:1px solid var(--line); border-radius:10px; overflow:hidden; box-shadow:0 1px 2px rgba(0,0,0,.06); }
.post-head { padding:14px 18px; display:flex; gap:10px; align-items:center; border-bottom:1px solid var(--line); }
.badge { width:38px; height:38px; border-radius:50%; background:#e7f3ff; color:var(--accent); display:grid; place-items:center; font-weight:700; }
.group-name { font-weight:600; }
.group-meta { color:var(--muted); font-size:13px; }
.post-body { padding:16px 18px 6px; font-size:17px; }
.post-body p { margin:0 0 10px; }
.post-body .title-line { font-weight:700; font-size:19px; }
.comments { border-top:1px solid var(--line); padding:14px 18px 18px; background:#fbfbfc; }
.comments h2 { margin:0 0 12px; font-size:15px; color:var(--muted); font-weight:600; }
.comment { display:flex; gap:10px; padding:9px 0; }
.comment + .comment { border-top:1px solid #ebedf0; }
.avatar { flex:0 0 32px; width:32px; height:32px; border-radius:50%; background:#dfe9f5; color:#385898; display:grid; place-items:center; font-weight:700; font-size:13px; }
.comment-main { min-width:0; }
.comment-bubble { background:#f0f2f5; border-radius:12px; padding:7px 11px; }
.comment-author { font-weight:600; display:block; }
.comment-text { margin:2px 0 0; overflow-wrap:anywhere; }
.comment-time-link { color:var(--muted); font-size:12px; display:inline-block; margin:4px 0 0 11px; }
.empty-comments { color:var(--muted); margin:0; }
.demo-note { margin:14px 2px 0; color:var(--muted); font-size:12px; }
a { color:var(--accent); }
.index-list { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:8px 20px; }
.index-list li { padding:12px 0; }
.index-list li + li { border-top:1px solid var(--line); }
</style>
</head>
<body>
<header class="topbar">Boise Auction Group <span>· local demo</span></header>
<main>
${content}
<p class="demo-note">Local demo page. All posts, people, lots, and comments are fictional.</p>
</main>
</body>
</html>`;
}

function renderComment(comment) {
  const hasValidDate = comment.at instanceof Date && !Number.isNaN(comment.at.getTime());
  const initials =
    String(comment.author ?? '')
      .trim()
      .split(/\s+/)
      .map((word) => word[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?';

  const timeHtml = hasValidDate
    ? `<time class="comment-time" datetime="${comment.at.toISOString()}">${escapeHtml(formatBoiseDateTime(comment.at))}</time>`
    : `<time class="comment-time">${escapeHtml(comment.timeText ?? 'time unclear')}</time>`;

  return `<article class="comment">
  <div class="avatar" aria-hidden="true">${escapeHtml(initials)}</div>
  <div class="comment-main">
    <div class="comment-bubble">
      <span class="comment-author">${escapeHtml(comment.author)}</span>
      <p class="comment-text">${escapeHtml(comment.text)}</p>
    </div>
    <span class="comment-time-link">${timeHtml}</span>
  </div>
</article>`;
}

export function renderPostPage(post, closingAt) {
  const comments = Array.isArray(post.comments) ? post.comments : [];
  const bodyLines = Array.isArray(post.body) ? post.body : [];
  const closingLabel = formatBoiseDateTime(closingAt);

  const commentsHtml =
    comments.length > 0
      ? comments.map(renderComment).join('\n')
      : '<p class="empty-comments">No comments yet.</p>';

  const content = `<article class="post" data-post-slug="${escapeHtml(post.slug)}">
  <div class="post-head">
    <div class="badge" aria-hidden="true">BA</div>
    <div>
      <div class="group-name">Boise Auction Group</div>
      <div class="group-meta">Auction post · closes ${escapeHtml(closingLabel)}</div>
    </div>
  </div>
  <div class="post-body">
    <p class="title-line">${escapeHtml(post.title)}</p>
    ${bodyLines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n    ')}
  </div>
  <section class="comments" aria-label="Comments">
    <h2>Comments (${comments.length})</h2>
    ${commentsHtml}
  </section>
</article>`;

  return pageShell({ pageTitle: `${post.title || 'Untitled post'} | Boise Auction Group (Demo)`, content });
}

function renderIndexPage(posts, closingAt) {
  const items = posts
    .map((post) => {
      const href = `/posts/${encodeURIComponent(post.slug)}`;
      return `<li><a href="${href}">${escapeHtml(post.title || 'Untitled post')}</a></li>`;
    })
    .join('\n');

  const content = `<section class="post">
  <div class="post-body">
    <p class="title-line">Boise Auction Group — Local Demo</p>
    <p>Three fake auction posts. Closing time: ${escapeHtml(formatBoiseDateTime(closingAt))} (Boise time).</p>
    <ul class="index-list">
${items}
    </ul>
  </div>
</section>`;

  return pageShell({ pageTitle: 'Boise Auction Group — Local Demo', content });
}

function sendHtml(response, statusCode, html) {
  response.writeHead(statusCode, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(html);
}

export async function startFixtureServer({ closingAt = new Date(), posts } = {}) {
  if (!(closingAt instanceof Date) || Number.isNaN(closingAt.getTime())) {
    throw new TypeError('closingAt must be a valid Date.');
  }

  const specs = posts ?? createDemoPosts(closingAt);
  const postsBySlug = new Map(specs.map((post) => [post.slug, post]));

  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');

    if (request.method !== 'GET') {
      response.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Method not allowed');
      return;
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      sendHtml(response, 200, renderIndexPage(specs, closingAt));
      return;
    }

    const match = /^\/posts\/([^/]+)\/?$/.exec(url.pathname);
    if (!match) {
      sendHtml(response, 404, pageShell({ pageTitle: 'Not found', content: '<p>Not found.</p>' }));
      return;
    }

    let slug = match[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      sendHtml(response, 400, pageShell({ pageTitle: 'Bad request', content: '<p>Bad request.</p>' }));
      return;
    }

    const post = postsBySlug.get(slug);
    if (!post) {
      sendHtml(
        response,
        404,
        pageShell({ pageTitle: 'Post not found', content: '<p>This auction post could not be found.</p>' }),
      );
      return;
    }

    if (Number.isInteger(post.httpStatus) && post.httpStatus >= 400) {
      sendHtml(
        response,
        post.httpStatus,
        pageShell({ pageTitle: 'Post unavailable', content: '<p>This auction post is unavailable.</p>' }),
      );
      return;
    }

    sendHtml(response, 200, renderPostPage(post, closingAt));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const close = async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections?.();
    });
  };

  return { baseUrl, posts: specs, closingAt, close };
}
