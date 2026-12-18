import icon from '../../assets/melie/mark.png';
import tokens from '../renderer/tokens.css';
import style from './social.css';
import type { SocialSource } from '../shared';

type Post = {
  key: string;
  title: string;
  url: string;
  excerpt: string;
  source: SocialSource;
  partial: boolean;
};
const labels = {
  new: { text: 'Save to Melie', hint: 'Save the visible text of this post.' },
  saving: { text: 'Saving…', hint: 'Saving to Melie…' },
  saved: {
    text: 'Saved · Edit',
    name: 'Edit Melie capture',
    hint: 'Edit your note and collection in the Melie extension popup.',
  },
  popupBlocked: {
    text: 'Open Melie',
    name: 'Open Melie → Recent captures',
    hint: 'Try again or open Recent captures in the Melie extension.',
  },
  existing: { text: 'Already in Melie', hint: 'Open the desktop library to edit this capture.' },
  deleted: {
    text: 'Save again',
    hint: 'The previous capture was deleted. Click to save it again.',
  },
  queued: {
    text: 'Waiting · Retry',
    name: 'Retry Melie capture',
    hint: 'Saved in this browser. Waiting for your Mac.',
  },
  partial: { text: 'Expand post first', hint: 'Show the full text in the page, then save it.' },
  oversized: { text: 'Post too long', hint: 'This post exceeds 20,000 characters.' },
  error: { text: 'Retry save', name: 'Retry Melie capture', hint: 'Could not save this post.' },
};
type State = keyof typeof labels;
type Control = { key: string; host: HTMLElement; button: HTMLButtonElement; state?: State };
(() => {
  const global = globalThis as typeof globalThis & { __melieSocial?: boolean };
  if (global.__melieSocial) return;
  global.__melieSocial = true;
  const isX = ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(location.hostname);
  const selector = isX
    ? 'article'
    : 'shreddit-post,.thing.link[data-fullname],div[data-testid="post-container"]';
  const controls = new Map<Element, Control>();
  // Parse the shared palette and bookmark once, even on a long feed.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`${tokens.replaceAll(':root', '.melie')}
    .melie { --bookmark: url("${icon}"); }
    ${style}`);
  const postHost = 'span[data-clivo-post], span[data-melie-post]';
  function retireStaleButton(host: HTMLSpanElement) {
    const shadow = host.shadowRoot;
    if (!shadow || shadow.adoptedStyleSheets.includes(sheet) || !shadow.querySelector('button'))
      return;
    // Older observers recreate a disconnected host. Keep it connected but inert.
    shadow.replaceChildren();
    host.style.display = 'none';
    delete host.dataset.clivoPost;
    delete host.dataset.meliePost;
  }
  for (const host of document.querySelectorAll<HTMLSpanElement>(postHost)) retireStaleButton(host);

  function attach(host: HTMLElement) {
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.adoptedStyleSheets = [sheet];
    return shadow;
  }
  let stopped = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  function owned<T extends Element>(root: Element, query: string): T[] {
    return [...root.querySelectorAll<T>(query)].filter((n) => {
      if (n.closest(selector) !== root) return false;
      if (!isX) return !n.closest('shreddit-comment, .thing.comment, [data-testid="comment"]');
      const card = n.closest('div[role="link"]');
      if (card && root.contains(card)) return false;
      const quote = n.closest('a[href*="/status/"]');
      return !(
        quote &&
        quote !== n &&
        quote.querySelector('[data-testid="tweetText"],div[dir="auto"]')
      );
    });
  }
  function text(root: Element, query: string) {
    return owned<HTMLElement>(root, query)
      .filter((e) => e.checkVisibility({ visibilityProperty: true }))
      .map((e) => e.innerText)
      .join('\n')
      .trim();
  }
  function published(value: string | null) {
    if (!value) return null;
    const d = new Date(/^\d+$/.test(value) ? Number(value) * 1000 : value);
    return Number.isFinite(d.valueOf()) ? d.toISOString() : null;
  }
  function extract(root: Element): Post | null {
    if (isX) {
      const time = owned<HTMLTimeElement>(root, 'time').find((e) =>
        e
          .closest('a')
          ?.getAttribute('href')
          ?.match(/\/status\/\d+/),
      );
      const permalink =
        time?.closest('a') ||
        owned<HTMLAnchorElement>(
          root,
          'a[data-base-ui-tooltip-trigger][href*="/status/"],a[href*="/status/"]',
        ).find(
          (a) =>
            !a.querySelector('[data-testid="tweetText"],div[dir="auto"]') &&
            !/views$/i.test(a.textContent?.trim() || ''),
        );
      const href = permalink?.getAttribute('href');
      if (!href) return null;
      const postUrl = URL.parse(href, location.href);
      if (
        !postUrl ||
        postUrl.protocol !== 'https:' ||
        !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(postUrl.host)
      )
        return null;
      const match = postUrl.pathname.match(
        /^\/([A-Za-z0-9_]+)\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?$/,
      );
      if (!match) return null;
      const body = owned<HTMLElement>(
        root,
        '[data-testid="tweetText"],div[dir="auto"][class*="whitespace-pre-wrap"]',
      ).find(
        (e) =>
          !e.classList.contains('text-secondary') &&
          e.checkVisibility({ visibilityProperty: true }),
      );
      const excerpt = body?.innerText.trim() ?? '';
      const author = '@' + match[1];
      const partial =
        owned(root, '[data-testid="tweet-text-show-more-link"]').length > 0 ||
        owned<HTMLElement>(root, 'button,a').some((e) =>
          /^(show more|read more|afficher plus)$/i.test(e.innerText?.trim() || ''),
        );
      return {
        key: 'tweet:' + match[2],
        url: `https://x.com/${match[1]}/status/${match[2]}`,
        title: `${author} · ${Array.from(excerpt).slice(0, 180).join('') || 'Tweet'}`,
        excerpt,
        partial,
        source: {
          kind: 'tweet',
          postId: match[2],
          author,
          publishedAt: published(time?.getAttribute('datetime') || null),
          publishedLabel: permalink?.textContent?.trim().slice(0, 120) || '',
          community: null,
          contentScope: 'visible',
        },
      };
    }
    const permalink =
      root.getAttribute('permalink') ||
      owned<HTMLAnchorElement>(
        root,
        'a[data-click-id="timestamp"],a.comments,a[href*="/comments/"]',
      )
        .map((a) => a.getAttribute('href'))
        .find(Boolean);
    if (!permalink) return null;
    const url = URL.parse(permalink, location.href);
    if (!url) return null;
    const match = url.pathname.match(/^\/(?:r\/([^/]+)\/)?comments\/([a-z0-9]+)(?:\/[^/]+)?\/?$/i);
    if (!match) return null;
    const title =
      root.getAttribute('post-title') || text(root, '[slot="title"],a.title,h3') || 'Reddit post';
    const body = text(root, '[slot="text-body"],.usertext-body,[data-click-id="text"]');
    const author = root.getAttribute('author') || text(root, 'a.author,a[href^="/user/"]') || '';
    const community =
      root.getAttribute('subreddit-prefixed-name') || (match[1] ? 'r/' + match[1] : null);
    const date =
      root.getAttribute('created-timestamp') ||
      owned(root, 'time')[0]?.getAttribute('datetime') ||
      null;
    return {
      key: 'reddit:' + match[2].toLowerCase(),
      url: url.href,
      title,
      excerpt: body || title,
      partial: !!root.querySelector(
        '[slot="text-body"] [aria-expanded="false"],button[data-testid="read-more-button"]',
      ),
      source: {
        kind: 'reddit',
        postId: match[2].toLowerCase(),
        author: author.startsWith('u/') ? author : author ? 'u/' + author : '',
        community,
        publishedAt: published(date),
        contentScope: 'visible',
      },
    };
  }
  async function send(message: unknown) {
    const r = await chrome.runtime.sendMessage(message);
    if (r?.failed) throw new Error(r.error);
    return r;
  }
  function appearance(c: Control, state: State, detail?: string) {
    if (c.state === state && !detail) return;
    c.state = state;
    const { button } = c;
    const label = labels[state];
    button.dataset.state = state;
    button.disabled = state === 'saving' || state === 'existing';
    button.textContent = label.text;
    button.setAttribute('aria-label', 'name' in label ? label.name : label.text);
    button.title = detail || label.hint;
  }
  function add(root: Element, post: Post) {
    const old = controls.get(root);
    if (old?.key === post.key && old.host.isConnected) return;
    if (old) {
      old.host.remove();
      controls.delete(root);
    }
    const host = document.createElement('span');
    host.dataset.meliePost = post.key;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'melie';
    attach(host).append(button);
    const control: Control = { key: post.key, host, button };
    controls.set(root, control);
    appearance(control, 'new');
    if (isX) {
      const share = owned(root, '[aria-label="Share"]')[0];
      const actions = owned(root, '[role="group"]').at(-1) || share?.parentElement?.parentElement;
      (actions && root.contains(actions) ? actions : root).append(host);
    } else root.insertAdjacentElement('afterend', host);
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted || control.state === 'saving') return;
      const current = extract(root);
      if (!current || current.key !== control.key) return;
      if (control.state === 'saved' || control.state === 'popupBlocked') {
        try {
          await send({ type: 'social.openPopup', key: current.key });
          appearance(control, 'saved');
        } catch {
          appearance(control, 'popupBlocked');
        }
        return;
      }
      if (current.partial) {
        appearance(control, 'partial');
        return;
      }
      if (current.excerpt.length > 20000) {
        appearance(control, 'oversized');
        return;
      }
      const retry = control.state === 'queued';
      appearance(control, 'saving');
      try {
        const result = await send({
          type: 'social.save',
          retry,
          capture: {
            title: current.title,
            url: current.url,
            excerpt: current.excerpt,
            source: current.source,
          },
        });
        appearance(control, result.state);
      } catch (error) {
        appearance(control, 'error', (error as Error).message);
      }
    });
  }
  function scan() {
    if (stopped) return;
    if (!chrome.runtime?.id) return stop();
    for (const [root, c] of controls)
      if (!root.isConnected) {
        c.host.remove();
        controls.delete(root);
      }
    const nearby = [...document.querySelectorAll(selector)]
      .filter((root) => {
        const r = root.getBoundingClientRect();
        return r.bottom >= -innerHeight * 2 && r.top <= innerHeight * 3;
      })
      .slice(0, 200);
    for (const root of nearby) {
      const post = extract(root);
      if (post) add(root, post);
    }
  }
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(scan, 180);
  };
  const observer = new MutationObserver((records) => {
    if (!chrome.runtime?.id) return stop();
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLSpanElement && node.matches(postHost)) retireStaleButton(node);
      }
    }
    if (records.every((r) => (r.target as Element).closest?.('[data-melie-post]'))) return;
    schedule();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['href', 'permalink', 'post-title', 'author', 'created-timestamp'],
  });
  const interval = setInterval(scan, 15000);
  addEventListener('scroll', schedule, { passive: true });
  function stop() {
    stopped = true;
    observer.disconnect();
    clearInterval(interval);
    clearTimeout(timer);
    removeEventListener('scroll', schedule);
    for (const c of controls.values()) c.host.remove();
    controls.clear();
    global.__melieSocial = false;
  }
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'melie.disable') stop();
  });
  scan();
})();
