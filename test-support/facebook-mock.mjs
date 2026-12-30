import http from 'node:http';

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
  });
}

export function absoluteComment({ author, iso, text = '$20', id = 'c1' }) {
  return `<div role="article" aria-label="Comment by ${escapeHtml(author)}">
  <span>${escapeHtml(author)}</span>
  <div dir="auto">${escapeHtml(text)}</div>
  <time datetime="${escapeHtml(iso)}">${escapeHtml(iso)}</time>
  <a role="link" href="?comment_id=${escapeHtml(id)}">Like</a>
</div>`;
}

export function tooltipComment({ author, tooltip, relative = '2h', text = '$20', id = 'c1' }) {
  return `<div role="article" aria-label="Comment by ${escapeHtml(author)}">
  <span>${escapeHtml(author)}</span>
  <div dir="auto">${escapeHtml(text)}</div>
  <span class="ts-wrap">
    <a role="link" href="?comment_id=${escapeHtml(id)}">${escapeHtml(relative)}</a>
    <span role="tooltip" class="fb-tooltip">${escapeHtml(tooltip)}</span>
  </span>
  <a role="link" href="?like=${escapeHtml(id)}">Like</a>
</div>`;
}

const MOCK_STYLES = `
<style>
  body { font-family: -apple-system, sans-serif; margin: 0; background: #f0f2f5; }
  [role="main"] { max-width: 720px; margin: 20px auto; background: white; padding: 16px; }
  [role="article"] { border: 1px solid #ddd; border-radius: 8px; padding: 10px; margin: 8px 0; }
  [role="article"] [role="article"] { background: #f7f8fa; }
  .ts-wrap { position: relative; display: inline-block; }
  .fb-tooltip { display: none; position: absolute; left: 0; top: 20px; background: #222; color: #fff; padding: 4px 8px; border-radius: 4px; white-space: nowrap; z-index: 10; }
  .ts-wrap:hover .fb-tooltip { display: block; }
  [contenteditable="true"] { border: 1px solid #ccc; padding: 8px; margin-top: 10px; min-height: 20px; }
  button { margin-top: 10px; }
</style>`;

export function postPage({
  title,
  body = 'Local pickup in Boise.',
  commentsHtml = '',
  extraHtml = '',
  composer = true,
  script = '',
}) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)} | Mock Group</title>${MOCK_STYLES}</head>
<body>
<div role="main">
  <div role="article" aria-label="Post by Test Seller">
    <div data-ad-preview="message"><div>${escapeHtml(title)}</div><div>${escapeHtml(body)}</div></div>
    <div class="comment-list">
${commentsHtml}
    </div>
    ${extraHtml}
    ${composer ? '<div contenteditable="true" role="textbox" aria-label="Write a comment…"></div>' : ''}
  </div>
</div>
${script ? `<script>${script}</script>` : ''}
</body>
</html>`;
}

export function loginPage() {
  return `<!doctype html><html><head><title>Log in to Facebook</title></head><body>
<h1>Log in to Facebook</h1>
<form><input type="text" name="email"><input type="password" name="pass"><button type="submit">Log in</button></form>
</body></html>`;
}

export function checkpointPage() {
  return `<!doctype html><html><head><title>Checkpoint</title></head><body>
<h1>Confirm your identity</h1><p>Help us confirm your identity so we can get you back in.</p>
</body></html>`;
}

export function unavailablePage() {
  return `<!doctype html><html><head><title>Facebook</title></head><body>
<div role="main"><div role="article"><h2>This content isn't available right now</h2></div></div>
</body></html>`;
}

export function photoViewerPage({
  title,
  lot,
  closesText = 'Auction Ends 12/26 at 10:10pm (MST)',
  comments = [],
}) {
  const noise = 'p͏\no͏\ns͏\ne͏\no͏\nr͏\nS͏\nd͏\nn͏\nt͏\nt͏\n3͏';
  const commentHtml = comments
    .map(
      (comment, index) => `<div role="article" aria-label="Comment by ${escapeHtml(comment.author)} ${escapeHtml(comment.relativeLabel)}">
        <div><div><span><span><a aria-hidden="true" role="link" href="/groups/1417128775568470/user/${index}/"><div role="none"></div></a></span></span></span></div>
        <div><div><div dir="auto">${escapeHtml(comment.bid || '25')}</div></div></div>
        <div><span><span><div><span class="ts-leaf" data-index="${index}">${escapeHtml(comment.shortTime)}</span></div></span></span></div>
        <ul><li>Like</li><li>Reply</li></ul>
      </div>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>(5) Facebook</title>
<style>
  body { margin: 0; font-family: -apple-system, sans-serif; background: #f0f2f5; }
  [role="complementary"] { position: absolute; top: 40px; left: 980px; width: 360px; padding: 12px; background: #fff; }
  [role="article"] { padding: 8px; margin: 6px 0; border: 1px solid #eee; }
  span[dir="auto"] { white-space: pre-wrap; }
  [role="tooltip"] { display: none; position: fixed; left: 980px; top: 10px; background: #222; color: #fff; padding: 4px 8px; z-index: 50; }
  [role="tooltip"].shown { display: block; }
</style>
</head>
<body>
<div role="main"></div>
<div role="complementary">
  <div><h2>DiscountBoise Seller</h2><span dir="auto">DiscountBoise Seller</span></div>
  <div><span dir="auto">${noise}</span></div>
  <div><span dir="auto">${escapeHtml(title)}
Auction Number - ${escapeHtml(lot)}
${escapeHtml(closesText)}
See more</span></div>
  <div><div>${comments.length}</div><div>Newest</div><div>Comments</div></div>
  <div class="comment-list">
${commentHtml}
  </div>
  <div role="tooltip" id="active-tooltip"></div>
  <div contenteditable="true" role="textbox" aria-label="Comment as Tester"></div>
</div>
<script>
  const tooltip = document.getElementById('active-tooltip');
  const tooltips = ${JSON.stringify(comments.map((comment) => comment.tooltip))};
  let hideTimer = null;
  document.querySelectorAll('.ts-leaf').forEach((leaf) => {
    leaf.addEventListener('mouseover', () => {
      clearTimeout(hideTimer);
      tooltip.textContent = tooltips[Number(leaf.dataset.index)];
      tooltip.classList.add('shown');
    });
    leaf.addEventListener('mouseout', () => {
      hideTimer = setTimeout(() => tooltip.classList.remove('shown'), 180);
    });
  });
</script>
</body>
</html>`;
}

export function groupFeedPage({
  groupId = '12345',
  auctions = [],
} = {}) {
  const cards = [
    '<div class="feed-card" style="height:36px">sort group feed by New posts</div>',
    '<div class="feed-card" style="height:56px">Good morning group! Happy holidays from the sellers.</div>',
  ];
  const scripts = [];

  for (const auction of auctions) {
    const {
      lot,
      fbid,
      postId,
      closing = 'Auction Ends Today 12/26 at 10:10pm (MST)',
      title = `Item for ${lot}`,
      truncated = false,
      unresolvedClosing = false,
    } = auction;
    let captionHtml;
    if (unresolvedClosing) {
      captionHtml = `<span dir="auto">Note: Gray\n${escapeHtml(title)}\nAuction Number - ${escapeHtml(lot)}</span>`;
    } else if (truncated) {
      captionHtml = `<span dir="auto" id="cap-${escapeHtml(lot)}">Note: Blue\n${escapeHtml(title)}\nAuction Number - ${escapeHtml(lot)}… See more</span>
        <div role="button" id="more-${escapeHtml(lot)}" style="display:inline-block;cursor:pointer">See more</div>`;
      scripts.push(`
        document.getElementById('more-${lot}').addEventListener('click', () => {
          document.getElementById('cap-${lot}').textContent = 'Note: Blue\\n${title}\\nAuction Number - ${lot}\\n${closing}\\nAll auctions are subject to buyers premium.';
          document.getElementById('more-${lot}').remove();
        });
      `);
    } else {
      captionHtml = `<span dir="auto">${escapeHtml(title)}\nAuction Number - ${escapeHtml(lot)}\n${escapeHtml(closing)}</span>`;
    }

    cards.push(`<div class="feed-card" style="height:36px;border:1px solid #ddd;padding:6px;margin:4px 0;">
      <strong>Noah Rachan</strong> Admin · 1h
      ${captionHtml}
      <div><a href="/photo/?fbid=${escapeHtml(fbid)}&set=gm.${escapeHtml(postId)}&idorvanity=${escapeHtml(groupId)}">photo</a>
      <a href="/groups/${escapeHtml(groupId)}/posts/${escapeHtml(postId)}/">permalink</a></div>
      <div>2 comments · Comment as Tester</div>
    </div>`);
  }

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Mock Group | Facebook</title></head>
<body style="margin:0;background:#f0f2f5;font-family:-apple-system,sans-serif">
<div style="padding:12px;background:#fff">Mock Group · Private group</div>
<div role="feed" style="width:640px;margin:12px auto;background:#fff;padding:8px">
${cards.join('\n')}
</div>
<script>
${scripts.join('\n')}
</script>
</body>
</html>`;
}

export async function startMockServer(handler) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const result = typeof handler === 'function' ? handler(request, url) : handler[url.pathname];
    if (result === undefined || result === null) {
      response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<h1>Not found</h1>');
      return;
    }
    if (typeof result === 'string') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(result);
      return;
    }
    response.writeHead(result.status ?? 200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    });
    response.end(result.html ?? '');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections?.();
      }),
  };
}
