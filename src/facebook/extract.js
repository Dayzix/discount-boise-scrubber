export function collectFacebookSnapshotInPage() {
  const cleanText = (value) =>
    String(value ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  const collapse = (value) => cleanText(value).replace(/\s+/g, ' ');

  const isVisible = (el) => {
    if (!el || !(el instanceof Element)) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  };

  document.querySelectorAll('[data-ac-reader-ts]').forEach((el) => {
    el.removeAttribute('data-ac-reader-ts');
  });

  const EXPAND_RE =
    /^(?:(?:View|See|Load|Show)\s+(?:all\s+)?(?:\d[\d,]*\s+)?(?:more\s+|previous\s+)?comments?|(?:View|See|Load|Show)\s+(?:\d[\d,]*\s+)?(?:more\s+)?repl(?:y|ies))(?:\s*\([^)]*\))?$/i;
  const RELATIVE_TIME_RE =
    /^(?:Just now|\d+\s*(?:s|m|h|d|w|y|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|mo|mos|month|months|yr|yrs|year|years)|Today|Yesterday)$/i;
  const EMPTY_RE = /^(?:No comments yet\.?|Be the first to comment\.?|No comments\.?)$/i;
  const COUNT_RES = [
    /^(?:View all\s+)?(\d[\d,]*)\s+comments?$/i,
    /^Comments?\s*\((\d[\d,]*)\)$/i,
  ];
  const MESSAGE_SELECTORS = [
    '[data-ad-preview="message"]',
    '[data-ad-comet-preview="message"]',
    '[data-ad-rendering-role="story_message"]',
    '[data-testid="post_message"]',
  ];

  const bodyText = cleanText(document.body ? document.body.innerText : '');
  const unavailable =
    /This content isn['’]t available right now|This content isn['’]t available at the moment|Sorry, this content isn['’]t available|This post is no longer available|The link you followed may be broken/i.test(
      bodyText,
    );

  if (!document.body) {
    return {
      unavailable,
      mainFound: false,
      postRootFound: false,
      postText: '',
      messageSource: 'none',
      comments: [],
      declaredCommentCounts: [],
      remainingExpanders: [],
      relevanceDisclaimer: false,
      emptyMarker: false,
      composerPresent: false,
    };
  }

  const allArticles = [...document.querySelectorAll('[role="article"]')].filter(isVisible);
  const topLevelArticles = allArticles.filter(
    (el) => !(el.parentElement && el.parentElement.closest('[role="article"]')),
  );
  const isCommentArticle = (el) => /^Comment by\b/i.test(collapse(el.getAttribute('aria-label') || ''));
  const commentLabelledArticles = allArticles.filter(isCommentArticle);
  const postArticleCandidates = topLevelArticles.filter((el) => !isCommentArticle(el));
  const hasObfuscationNoise = (text) =>
    (text.match(/[\u034f\u200b-\u200f\u202a-\u202e]/g) || []).length > 8;
  const cleanupMessageText = (text) => cleanText(text).replace(/\n+See more\s*$/i, '').trim();

  const extractMessage = (root, rootIsArticle) => {
    const belongs = (el) =>
      rootIsArticle ? el.closest('[role="article"]') === root : !el.closest('[role="article"]');

    for (const selector of MESSAGE_SELECTORS) {
      const matches = [...root.querySelectorAll(selector)].filter(
        (el) => isVisible(el) && belongs(el),
      );
      for (const el of matches) {
        const text = cleanupMessageText(el.innerText);
        if (text) {
          return { text, source: selector };
        }
      }
    }

    const blocks = [...root.querySelectorAll('div[dir="auto"], span[dir="auto"]')].filter(
      (el) =>
        isVisible(el) &&
        el.closest('[role="article"]') === (rootIsArticle ? root : null) &&
        !el.closest('a, button, [role="button"], [role="link"]'),
    );

    const scored = [];
    for (const el of blocks) {
      const raw = cleanupMessageText(el.innerText);
      if (!raw || raw.length < 15 || hasObfuscationNoise(raw)) {
        continue;
      }

      let score = 0;
      if (/\bAuction\s*(?:Number|No\.?|#)/i.test(raw)) {
        score += 5;
      }
      if (/\bAuction\s*Ends?\b/i.test(raw)) {
        score += 3;
      }
      if (/\bLot\s*(?:#|No\.?|Number)?\s*\d+/i.test(raw)) {
        score += 3;
      }
      const lines = raw.split(/\n/).map((line) => line.trim()).filter(Boolean);
      if (lines.length >= 2) {
        score += 2;
      }
      if (raw.length >= 60) {
        score += 1;
      }

      if (score >= 4) {
        scored.push({ text: raw, score, length: raw.length });
      }
    }

    scored.sort((left, right) => right.score - left.score || right.length - left.length);
    if (scored.length > 0) {
      return { text: scored[0].text, source: 'heuristic-auction-post' };
    }

    return { text: '', source: 'none' };
  };

  let postRoot = null;
  let rootIsArticle = false;
  let message = { text: '', source: 'none' };

  for (const candidate of postArticleCandidates) {
    const found = extractMessage(candidate, true);
    if (found.source !== 'none') {
      postRoot = candidate;
      rootIsArticle = true;
      message = found;
      break;
    }
  }

  if (!postRoot) {
    const bodyMessage = extractMessage(document.body, false);
    if (bodyMessage.source !== 'none') {
      postRoot = document.body;
      rootIsArticle = false;
      message = bodyMessage;
    } else if (postArticleCandidates[0]) {
      postRoot = postArticleCandidates[0];
      rootIsArticle = true;
      message = extractMessage(postRoot, true);
    } else {
      postRoot = document.body;
      rootIsArticle = false;
      message = bodyMessage;
    }
  }

  const ownedByPostUi = (el) =>
    rootIsArticle ? el.closest('[role="article"]') === postRoot : !el.closest('[role="article"]');

  const commentElements = rootIsArticle
    ? [...postRoot.querySelectorAll('[role="article"]')].filter(
        (el) => el !== postRoot && isVisible(el),
      )
    : commentLabelledArticles.length > 0
      ? commentLabelledArticles
      : allArticles;

  const looksLikeTimeText = (value) => {
    const text = collapse(value);
    if (!text || text.length > 160) {
      return false;
    }
    if (RELATIVE_TIME_RE.test(text)) {
      return true;
    }
    if (/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) {
      return true;
    }
    if (
      /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}/i.test(text) &&
      /\d{1,2}:\d{2}/.test(text)
    ) {
      return true;
    }
    if (
      /\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}/i.test(
        text,
      ) &&
      /\d{1,2}:\d{2}/.test(text)
    ) {
      return true;
    }
    return /^(?:Today|Yesterday)\s+at\s+\d{1,2}:\d{2}/i.test(text);
  };

  const isActionOrTimeLabel = (text) =>
    /^(?:Like|Reply|Share|Send|See more|Edited|Follow|Top fan|Author|Admin|Moderator|Remove|Hide|Report)$/i.test(
      text,
    ) ||
    RELATIVE_TIME_RE.test(text) ||
    looksLikeTimeText(text);

  const comments = commentElements.map((commentEl, commentIndex) => {
    const ownedByComment = (el) => el.closest('[role="article"]') === commentEl;

    let author = '';
    let authorSource = 'none';
    const ariaLabel = collapse(commentEl.getAttribute('aria-label') || '');
    const labelMatch = /^Comment by\s+(.+)$/i.exec(ariaLabel);

    if (labelMatch) {
      let stripped = labelMatch[1].trim();
      for (let pass = 0; pass < 2; pass += 1) {
        stripped = stripped
          .replace(
            /\s+(?:[·•,]\s*)?(?:(?:Just now)|(?:(?:about|almost|over|around)\s+)?(?:\d+|an?|one)\s*(?:s|m|h|d|w|y|sec|secs|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|mo|mos|month|months|yr|yrs|year|years)(?:\s+ago)?|Edited)$/i,
            '',
          )
          .trim();
      }
      if (stripped) {
        author = stripped;
        authorSource = 'aria-label';
      }
    }

    if (!author) {
      const anchors = [...commentEl.querySelectorAll('a[href], a[role="link"]')].filter(
        (el) => ownedByComment(el) && isVisible(el),
      );
      for (const anchor of anchors) {
        const text = collapse(anchor.innerText);
        const href = anchor.getAttribute('href') || '';
        if (
          !text ||
          text.length > 80 ||
          isActionOrTimeLabel(text) ||
          /comment_id=|\/comments\//.test(href)
        ) {
          continue;
        }
        author = text;
        authorSource = 'author-link';
        break;
      }
    }

    const timestampCandidates = [];
    const seenCandidates = new Set();
    const addCandidate = (source, value) => {
      const text = collapse(value);
      if (!text || text.length > 160 || seenCandidates.has(text) || !looksLikeTimeText(text)) {
        return;
      }
      seenCandidates.add(text);
      timestampCandidates.push({ source, value: text });
    };

    const ownedNodes = [commentEl, ...commentEl.querySelectorAll('*')].filter(
      (el) => el === commentEl || ownedByComment(el),
    );

    for (const el of ownedNodes) {
      const datetime = el.getAttribute('datetime');
      if (datetime) {
        addCandidate('datetime', datetime);
      }
      for (const attr of ['data-tooltip-content', 'title', 'aria-label']) {
        const value = el.getAttribute(attr);
        if (value) {
          addCandidate(attr, value);
        }
      }
      const describedBy = el.getAttribute('aria-describedby');
      if (describedBy) {
        for (const id of describedBy.split(/\s+/)) {
          const described = id ? document.getElementById(id) : null;
          if (described) {
            addCandidate('aria-describedby', described.textContent || described.innerText || '');
          }
        }
      }
    }

    const timestampLike = [];
    const seenTimestampEls = new Set();
    const interactive = [...commentEl.querySelectorAll('a, [role="link"], [role="button"]')].filter(
      (el) => ownedByComment(el) && isVisible(el),
    );

    for (const el of interactive) {
      const text = collapse(el.innerText);
      const aria = collapse(el.getAttribute('aria-label') || '');
      const value = looksLikeTimeText(text) ? text : looksLikeTimeText(aria) ? aria : '';
      if (value && !seenTimestampEls.has(el)) {
        seenTimestampEls.add(el);
        timestampLike.push({ el, value });
      }
    }

    if (timestampLike.length === 0) {
      const spans = [...commentEl.querySelectorAll('span')].filter(
        (el) =>
          ownedByComment(el) &&
          isVisible(el) &&
          el.querySelector('span') === null &&
          !el.closest('a, [role="link"], [role="button"]') &&
          looksLikeTimeText(el.innerText),
      );
      for (const el of spans) {
        if (!seenTimestampEls.has(el)) {
          seenTimestampEls.add(el);
          timestampLike.push({ el, value: collapse(el.innerText) });
        }
      }
    }

    const textBlocks = [...commentEl.querySelectorAll('div[dir="auto"], span[dir="auto"]')]
      .filter((el) => ownedByComment(el) && isVisible(el))
      .map((el) => cleanText(el.innerText))
      .filter(
        (text) =>
          text &&
          text !== author &&
          text !== ariaLabel &&
          !looksLikeTimeText(text) &&
          !isActionOrTimeLabel(text),
      );
    const commentText = [...new Set(textBlocks)].join(' ').trim();

    const hoverAnchors = [];
    for (const item of timestampLike) {
      addCandidate('text', item.value);
      if (hoverAnchors.length >= 2) {
        continue;
      }
      const token = `${commentIndex}:${hoverAnchors.length}`;
      item.el.setAttribute('data-ac-reader-ts', token);
      hoverAnchors.push({ token, text: item.value });
    }

    return {
      index: commentIndex,
      author,
      authorSource,
      text: commentText,
      timestampCandidates,
      hoverAnchors,
    };
  });

  const declaredCountSet = new Set();
  const expanderLabels = new Set();
  let emptyMarker = false;

  const interactiveElements = [
    ...postRoot.querySelectorAll('button, a, [role="button"], [role="link"]'),
  ].filter(isVisible);

  for (const el of interactiveElements) {
    const texts = [collapse(el.innerText), collapse(el.getAttribute('aria-label') || '')];
    for (const text of texts) {
      if (text && text.length <= 80 && EXPAND_RE.test(text)) {
        expanderLabels.add(text);
      }
    }
  }

  const uiElements = [
    ...postRoot.querySelectorAll(
      'button, a, [role="button"], [role="link"], [role="heading"], span, div',
    ),
  ].filter((el) => isVisible(el) && ownedByPostUi(el));

  for (const el of uiElements) {
    const texts = [collapse(el.innerText), collapse(el.getAttribute('aria-label') || '')];

    for (const text of texts) {
      if (!text || text.length > 80) {
        continue;
      }

      for (const pattern of COUNT_RES) {
        const match = pattern.exec(text);
        if (match) {
          const count = Number(match[1].replace(/,/g, ''));
          if (Number.isInteger(count) && count >= 0) {
            declaredCountSet.add(count);
          }
        }
      }

      if (EMPTY_RE.test(text)) {
        emptyMarker = true;
      }
    }
  }

  const relevanceDisclaimer = /some comments may have been filtered out|Most relevant is selected,? so some comments/i.test(
    cleanText(postRoot.innerText),
  );

  const composerSelectors = '[contenteditable="true"], textarea, input[type="text"], [role="textbox"]';
  const composerElements = [...postRoot.querySelectorAll(composerSelectors)].filter(
    (el) => isVisible(el) && ownedByPostUi(el) && !el.closest('[role="search"]'),
  );
  const commentLabelled = [...postRoot.querySelectorAll('[aria-label], [placeholder]')].filter(
    (el) =>
      isVisible(el) &&
      ownedByPostUi(el) &&
      !el.closest('[role="search"]') &&
      /comment/i.test(`${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`),
  );

  return {
    unavailable,
    mainFound: true,
    postRootFound: Boolean(postRoot),
    postText: message.text,
    messageSource: message.source,
    comments,
    declaredCommentCounts: [...declaredCountSet].sort((left, right) => left - right),
    remainingExpanders: [...expanderLabels],
    relevanceDisclaimer,
    emptyMarker,
    composerPresent: composerElements.length > 0 || commentLabelled.length > 0,
  };
}
