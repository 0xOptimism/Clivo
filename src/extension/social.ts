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
type Control = { key: string; host: HTMLElement; button: HTMLButtonElement; state: string };
(() => {
  const global = globalThis as typeof globalThis & { __clivoSocial?: boolean };
  if (global.__clivoSocial) return;
  global.__clivoSocial = true;
  const isX = ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(location.hostname);
  const selector = isX
    ? 'article'
    : 'shreddit-post,.thing.link[data-fullname],div[data-testid="post-container"]';
  const controls = new Map<Element, Control>();
  const known = new Map<string, string>();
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
  function appearance(c: Control, state: string) {
    c.state = state;
    c.button.disabled = state === 'saving' || state === 'existing';
    if (state === 'existing') {
      c.button.textContent = '✓ Already in Clivo';
      c.button.setAttribute('aria-label', 'Already in Clivo');
      c.button.title = 'Open the desktop library to edit this capture.';
      return;
    }
    c.button.className = state === 'saved' ? 'success' : state === 'queued' ? 'waiting' : '';
    c.button.textContent =
      state === 'saved'
        ? '✓ Saved · Edit'
        : state === 'queued'
          ? '… Waiting · Retry'
          : state === 'saving'
            ? 'Saving…'
            : '+ Clivo';
    c.button.setAttribute(
      'aria-label',
      state === 'saved'
        ? 'Edit Clivo capture'
        : state === 'queued'
          ? 'Retry Clivo capture'
          : 'Save to Clivo',
    );
  }
  async function editor(post: Post, control: Control) {
    const host = document.createElement('span');
    host.dataset.clivoEditor = 'true';
    document.documentElement.append(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${style}</style><dialog><h2>Edit capture</h2><p class="hint"></p><form><label>Your note<textarea maxlength="5000" rows="4"></textarea></label><label>Collection<select aria-label="Collection"><option value="">Inbox</option></select></label><p class="status" role="status">Loading…</p><div class="actions"><button type="button">Cancel</button><button type="submit" class="primary" disabled>Save note</button></div></form></dialog>`;
    const dialog = shadow.querySelector('dialog')!;
    const status = shadow.querySelector<HTMLElement>('.status')!;
    const note = shadow.querySelector('textarea')!;
    const collection = shadow.querySelector('select')!;
    const save = shadow.querySelector<HTMLButtonElement>('[type="submit"]')!;
    shadow.querySelector('.hint')!.textContent = post.title;
    note.disabled = true;
    collection.disabled = true;
    const close = () => {
      dialog.close();
      host.remove();
      control.button.focus();
    };
    shadow.querySelector('[type="button"]')!.addEventListener('click', close);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    dialog.showModal();
    let revision: number;
    try {
      const result = await send({ type: 'social.editor', key: post.key });
      revision = result.revision;
      note.value = result.note;
      for (const col of result.collections) {
        const option = new Option(col.name, col.id);
        collection.add(option);
      }
      collection.value = result.collectionId || '';
      status.textContent = 'Your original post text stays unchanged.';
      save.disabled = false;
      note.disabled = false;
      collection.disabled = false;
      note.focus();
    } catch (error) {
      status.textContent = (error as Error).message;
    }
    shadow.querySelector('form')!.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!event.isTrusted || save.disabled) return;
      save.disabled = true;
      try {
        await send({
          type: 'social.annotate',
          key: post.key,
          note: note.value,
          collectionId: collection.value || null,
          revision,
        });
        close();
      } catch (error) {
        status.textContent = (error as Error).message;
        save.disabled = false;
      }
    });
  }
  function add(root: Element, post: Post) {
    const old = controls.get(root);
    if (old?.key === post.key && old.host.isConnected) return;
    if (old) {
      old.host.remove();
      controls.delete(root);
    }
    const host = document.createElement('span');
    host.dataset.clivoPost = post.key;
    host.style.cssText =
      'display:inline-flex;align-items:center;margin:4px 8px;position:relative;vertical-align:middle';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${style}</style><button type="button">+ Clivo</button>`;
    const button = shadow.querySelector('button')!;
    const control = { key: post.key, host, button, state: 'new' };
    controls.set(root, control);
    appearance(control, known.get(post.key) || 'new');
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
      if (control.state === 'saved') {
        await editor(current, control);
        return;
      }
      if (current.partial) {
        button.textContent = 'Expand the post first';
        button.title = 'Show the full text in the page, then save it.';
        return;
      }
      if (current.excerpt.length > 20000) {
        button.textContent = 'Post exceeds 20,000 characters';
        return;
      }
      appearance(control, 'saving');
      try {
        const result = await send({
          type: 'social.save',
          capture: {
            title: current.title,
            url: current.url,
            excerpt: current.excerpt,
            source: current.source,
          },
        });
        known.set(current.key, result.receipt.state);
        appearance(control, result.receipt.state);
        if (result.receipt.state === 'existing') return;
        button.title =
          result.receipt.state === 'queued'
            ? result.error || 'Saved in this browser. Waiting for Clivo.'
            : 'Saved on your Mac. Click to add a note or choose a collection.';
      } catch (error) {
        appearance(control, 'error');
        button.textContent = 'Retry Clivo';
        button.title = (error as Error).message;
      }
    });
  }
  async function scan() {
    if (stopped) return;
    for (const [root, c] of controls)
      if (!root.isConnected) {
        c.host.remove();
        controls.delete(root);
      }
    const keys: string[] = [];
    const nearby = [...document.querySelectorAll(selector)]
      .filter((root) => {
        const r = root.getBoundingClientRect();
        return r.bottom >= -innerHeight * 2 && r.top <= innerHeight * 3;
      })
      .slice(0, 200);
    for (const root of nearby) {
      const post = extract(root);
      if (post) {
        add(root, post);
        keys.push(post.key);
      }
    }
    if (keys.length) {
      try {
        const result = await send({ type: 'social.lookup', keys: [...new Set(keys)] });
        for (const receipt of result.receipts) {
          known.set(receipt.key, receipt.state);
          for (const c of controls.values())
            if (c.key === receipt.key && c.state !== 'saving') appearance(c, receipt.state);
        }
      } catch {}
    }
  }
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void scan(), 180);
  };
  const observer = new MutationObserver((records) => {
    if (
      records.every((r) => (r.target as Element).closest?.('[data-clivo-post],[data-clivo-editor]'))
    )
      return;
    schedule();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['href', 'permalink', 'post-title', 'author', 'created-timestamp'],
  });
  const interval = setInterval(() => void scan(), 15000);
  addEventListener('scroll', schedule, { passive: true });
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'clivo.disable') {
      stopped = true;
      observer.disconnect();
      clearInterval(interval);
      clearTimeout(timer);
      removeEventListener('scroll', schedule);
      for (const c of controls.values()) c.host.remove();
      for (const editor of document.querySelectorAll('[data-clivo-editor]')) editor.remove();
      controls.clear();
      global.__clivoSocial = false;
    }
  });
  void scan();
})();
