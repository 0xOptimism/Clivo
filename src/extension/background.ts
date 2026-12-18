import { HOST_NAME, captureSchema, socialIdentity, type CaptureInput } from '../shared';
import { z } from 'zod';
const sites = {
  tweet: [
    'https://x.com/*',
    'https://www.x.com/*',
    'https://twitter.com/*',
    'https://www.twitter.com/*',
  ],
  reddit: [
    'https://reddit.com/*',
    'https://www.reddit.com/*',
    'https://old.reddit.com/*',
    'https://new.reddit.com/*',
  ],
};
type Receipt = {
  key: string;
  receiptId: string;
  token: string;
  title: string;
  kind: 'web' | 'tweet' | 'reddit';
  state: 'queued' | 'saved' | 'existing' | 'deleted';
  createdAt: string;
  previous?: { receiptId: string; token: string };
};
type OutboxItem = CaptureInput & { _key?: string; _receiptToken?: string };
let chain = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const result = chain.then(fn, fn);
  chain = result.then(
    () => {},
    () => {},
  );
  return result;
}
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('clivo-outbox', 3);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains('captures'))
        r.result.createObjectStore('captures', { keyPath: 'id' });
      if (!r.result.objectStoreNames.contains('receipts'))
        r.result.createObjectStore('receipts', { keyPath: 'key' });
      else {
        // Version 2 kept a second copy of the full passage and note in each receipt.
        const cursor = r.transaction!.objectStore('receipts').openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          const { key, receiptId, token, capture, state, createdAt } = row.value;
          row.update({
            key,
            receiptId,
            token,
            title: capture.title,
            kind: capture.source?.kind ?? 'web',
            state,
            createdAt,
          });
          row.continue();
        };
      }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function record<T = unknown>(
  store: string,
  action: 'list' | 'keys' | 'get' | 'delete',
  item = '',
): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, action === 'delete' ? 'readwrite' : 'readonly');
      const s = tx.objectStore(store);
      let r: IDBRequest;
      if (action === 'list') r = s.getAll();
      else if (action === 'keys') r = s.getAllKeys();
      else if (action === 'get') r = s.get(item);
      else r = s.delete(item);
      let result: T;
      r.onsuccess = () => {
        result = r.result;
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () =>
        reject(tx.error || new Error('Could not save in this browser.'));
    });
  } finally {
    db.close();
  }
}
// Commit the receipt and its outbox entry together, including on acknowledgement.
async function writeOutbox(item: OutboxItem | string, receipt?: Receipt) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['captures', 'receipts'], 'readwrite');
      const captures = tx.objectStore('captures');
      if (typeof item === 'string') captures.delete(item);
      else captures.put(item);
      if (receipt) tx.objectStore('receipts').put(receipt);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () =>
        reject(tx.error || new Error('Could not update the browser queue.'));
    });
  } finally {
    db.close();
  }
}
const native = (
  operation: string,
  payload?: unknown,
  wake = false,
  receiptToken?: string,
  queuedAt?: string | null,
) =>
  chrome.runtime.sendNativeMessage(HOST_NAME, {
    version: 1,
    operation,
    payload,
    wake,
    receiptToken,
    queuedAt,
  });
async function flush(wake = false, captureId?: string) {
  let error = '';
  let deleted = 0;
  let captureDeleted = false;
  for (const item of await record<OutboxItem[]>('captures', 'list')) {
    const { _key, _receiptToken, ...payload } = item;
    try {
      const receipt = _key ? await record<Receipt | undefined>('receipts', 'get', _key) : undefined;
      // Use the original queue time, never the retry time or a newer receipt for the same post.
      const matching = receipt?.receiptId === item.id ? receipt : undefined;
      const response = await native(
        'capture',
        payload,
        wake,
        _receiptToken,
        matching?.createdAt ?? null,
      );
      wake = false;
      if (!response?.ok) {
        error = response?.error || 'Your Mac hasn’t confirmed this capture yet.';
        break;
      }
      if (response.data.deleted) {
        deleted++;
        if (item.id === captureId) captureDeleted = true;
      }
      let confirmed: Receipt | undefined;
      if (matching) {
        // Only reuse edit credentials if the Mac matched the exact original capture.
        const { previous, ...current } = matching;
        const keep = previous && previous.receiptId === response.data.capture.id;
        confirmed = {
          ...current,
          ...(keep ? previous : {}),
          state: response.data.deleted
            ? 'deleted'
            : keep || response.data.editable === true
              ? 'saved'
              : 'existing',
          title: response.data.capture.title,
        };
      }
      await writeOutbox(item.id, confirmed);
    } catch {
      error = 'Saved in this browser. Open Melie on your Mac to finish saving.';
      break;
    }
  }
  const pendingIds = await record<string[]>('captures', 'keys');
  const waiting = pendingIds.length;
  await chrome.action.setBadgeText({ text: waiting ? String(waiting) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#294ee8' });
  const saved = (await record<Receipt[]>('receipts', 'list'))
    .filter((r) => r.state !== 'queued')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const receipt of saved.slice(100)) await record('receipts', 'delete', receipt.key);
  if (captureId && saved.some((r) => r.receiptId === captureId && r.state === 'deleted'))
    captureDeleted = true;
  return {
    waiting,
    deleted,
    captureDeleted,
    error,
    capturePending: captureId === undefined ? undefined : pendingIds.includes(captureId),
  };
}
async function save(input: unknown) {
  const capture = captureSchema.parse(input);
  const key = capture.source
    ? socialIdentity(capture.url, capture.source).key
    : 'capture:' + capture.id;
  const previous = await record<Receipt | undefined>('receipts', 'get', key);
  // A delivered social receipt can outlive a permanent deletion on the Mac.
  if (previous && (!capture.source || previous.state === 'queued')) {
    const result = previous.state === 'queued' ? await flush(true) : { waiting: 0, error: '' };
    return {
      ...result,
      receipt: publicReceipt(await record<Receipt>('receipts', 'get', key)),
      deduplicated: true,
    };
  }
  const list = await record<OutboxItem[]>('captures', 'list');
  if (
    list.length >= 100 ||
    new TextEncoder().encode(JSON.stringify([...list, capture])).length > 10 * 1024 * 1024
  )
    throw new Error('The browser queue is full. Deliver waiting captures first.');
  const token = crypto.randomUUID();
  await writeOutbox(
    { ...capture, _key: key, _receiptToken: token },
    {
      key,
      receiptId: capture.id,
      token,
      title: capture.title,
      kind: capture.source?.kind ?? 'web',
      state: 'queued',
      createdAt: new Date().toISOString(),
      ...(previous?.state === 'saved' && {
        previous: { receiptId: previous.receiptId, token: previous.token },
      }),
    },
  );
  const result = await flush(true);
  return { ...result, receipt: publicReceipt(await record<Receipt>('receipts', 'get', key)) };
}
function publicReceipt(r: Receipt) {
  return {
    key: r.key,
    state: r.state,
    title: r.title,
    kind: r.kind,
    createdAt: r.createdAt,
  };
}
function isPopup(sender: chrome.runtime.MessageSender) {
  if (!sender.url || (sender.frameId !== undefined && sender.frameId !== 0)) return false;
  const url = URL.parse(sender.url);
  if (!url) return false;
  // Only the fragment may vary on the extension's popup document.
  url.hash = '';
  return url.href === chrome.runtime.getURL('popup.html');
}
async function authorizedSite(sender: chrome.runtime.MessageSender) {
  const origin = sender.url && URL.parse(sender.url)?.origin;
  const pattern = `${origin}/*`;
  const kind = sites.tweet.includes(pattern)
    ? 'tweet'
    : sites.reddit.includes(pattern)
      ? 'reddit'
      : null;
  if (
    !kind ||
    sender.frameId !== 0 ||
    !sender.tab ||
    !(await chrome.permissions.contains({ origins: [pattern] }))
  )
    throw new Error('Enable Melie for this site first.');
  return kind;
}
function scopedKey(kind: keyof typeof sites, key: unknown) {
  const pattern = kind === 'tweet' ? /^tweet:[0-9]+$/ : /^reddit:[a-z0-9]+$/;
  if (typeof key !== 'string' || key.length > 80 || !pattern.test(key))
    throw new Error('The post does not belong to this site.');
  return key;
}
async function annotate(key: string, note: unknown, collectionId: unknown, revision: unknown) {
  const r = await record<Receipt | undefined>('receipts', 'get', key);
  if (!r || r.state !== 'saved')
    throw new Error('Wait for your Mac to confirm this capture before editing it.');
  const payload = {
    receiptId: r.receiptId,
    token: r.token,
    note: z.string().max(5000).parse(note),
    collectionId: z.string().uuid().nullable().parse(collectionId),
    revision: z.number().int().positive().parse(revision),
  };
  const response = await native('annotate', payload, true);
  if (!response?.ok) throw new Error(response?.error || 'The note was not saved.');
  return { saved: true, revision: response.data.revision };
}
let siteChain = Promise.resolve();
function syncSites(inject = false) {
  const result = siteChain.then(() => syncSitesImpl(inject));
  siteChain = result.catch(() => {});
  return result;
}
async function editContext(key: string) {
  const r = await record<Receipt | undefined>('receipts', 'get', key);
  if (!r || r.state !== 'saved')
    throw new Error('Wait for your Mac to confirm this capture before editing it.');
  const current = await native('context', { receiptId: r.receiptId, token: r.token }, true);
  if (!current?.ok)
    throw new Error(current?.error || 'Could not load the latest note from your Mac.');
  const collections = await native('collections');
  const { note, revision, collectionId } = current.data;
  return {
    title: r.title,
    note,
    revision,
    collectionId,
    collections: collections.ok ? collections.data : [],
  };
}
async function syncSitesImpl(inject = false) {
  for (const [kind, matches] of Object.entries(sites)) {
    // Stable registration IDs keep upgrades from injecting a second control.
    const id = 'clivo-' + kind;
    const allowed = await chrome.permissions.contains({ origins: matches });
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
    if (allowed && !registered.length)
      await chrome.scripting.registerContentScripts([
        {
          id,
          matches,
          js: ['social.js'],
          runAt: 'document_idle',
          allFrames: false,
          persistAcrossSessions: true,
        },
      ]);
    if (!allowed && registered.length)
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    if (inject || !allowed) {
      for (const tab of await chrome.tabs.query({ url: matches })) {
        if (tab.id === undefined) continue;
        try {
          if (allowed)
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              files: ['social.js'],
            });
          else await chrome.tabs.sendMessage(tab.id, { type: 'melie.disable' });
        } catch {}
      }
    }
  }
}
async function openEditorPopup(tab: chrome.tabs.Tab, key: string) {
  const tabId = tab.id;
  if (tabId === undefined || !tab.active) throw new Error('Open the extension to edit this post.');
  // Only the public post key crosses this handoff. The popup resolves its own receipt.
  await chrome.action.setPopup({ tabId, popup: 'popup.html#edit=' + encodeURIComponent(key) });
  try {
    // openPopup targets the window's active tab, which can change while this request waits.
    const current = await chrome.tabs.get(tabId);
    if (!current.active || current.windowId !== tab.windowId)
      throw new Error('Return to the original tab to edit this post.');
    await chrome.action.openPopup({ windowId: tab.windowId });
    return { opened: true };
  } finally {
    await chrome.action.setPopup({ tabId, popup: 'popup.html' });
  }
}
async function handle(m: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw new Error('Not authorized.');
  if (!isPopup(sender)) {
    const site = await authorizedSite(sender);
    if (m.type === 'social.openPopup' && sender.tab)
      return openEditorPopup(sender.tab, scopedKey(site, m.key));
    if (m.type !== 'social.save') throw new Error('This operation is not available to this page.');
    const capture = captureSchema.parse({
      ...z.record(z.string(), z.unknown()).parse(m.capture),
      id: crypto.randomUUID(),
      note: '',
      collectionId: null,
    });
    if (capture.source?.kind !== site) throw new Error('The post does not belong to this site.');
    // Another tab, the popup or an alarm may already have drained this attempt.
    // A Retry click must never start a second save.
    if (m.retry === true) {
      const key = socialIdentity(capture.url, capture.source).key;
      const current = await record<Receipt | undefined>('receipts', 'get', key);
      if (current?.state !== 'queued') return { state: current?.state ?? 'new' };
    }
    const { receipt } = await save(capture);
    return { state: receipt.state };
  }
  if (m.type === 'save') return save(m.capture);
  if (m.type === 'retry') return flush(true, z.string().uuid().optional().parse(m.captureId));
  if (m.type === 'collections') return native('collections');
  if (m.type === 'recent')
    return {
      receipts: (await record<Receipt[]>('receipts', 'list'))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 20)
        .map(publicReceipt),
    };
  if (m.type === 'editor') return editContext(z.string().max(100).parse(m.key));
  if (m.type === 'annotate')
    return annotate(z.string().max(100).parse(m.key), m.note, m.collectionId, m.revision);
  if (m.type === 'open') return native('open', undefined, true);
  if (m.type === 'sites.sync') {
    await syncSites(true);
    return { ok: true };
  }
  throw new Error('Unknown extension operation.');
}
chrome.runtime.onMessage.addListener((m, sender, respond) => {
  // Keep the tab's setPopup/openPopup/restore sequence together across edit clicks.
  serial(() => handle(m, sender)).then(respond, (error: unknown) =>
    respond({
      failed: true,
      error:
        error instanceof z.ZodError
          ? error.issues[0]?.message
          : error instanceof Error
            ? error.message
            : 'The capture could not be saved.',
    }),
  );
  return true;
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() =>
    chrome.contextMenus.create({
      id: 'melie-save',
      title: 'Save to Melie',
      contexts: ['selection', 'page', 'link'],
    }),
  );
  void chrome.alarms.create('clivo-retry', { periodInMinutes: 1 });
  void syncSites(true).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  void syncSites().catch(() => {});
});
chrome.permissions.onAdded.addListener(() => {
  void syncSites(true).catch(() => {});
});
chrome.permissions.onRemoved.addListener(() => {
  void syncSites().catch(() => {});
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'clivo-retry') void serial(() => flush(false));
});
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'melie-save' || !tab?.id) return;
  await chrome.storage.session.set({
    draft: {
      title: tab.title,
      url: info.linkUrl || info.pageUrl || tab.url,
      excerpt: info.editable ? '' : info.selectionText || '',
    },
  });
  try {
    await chrome.action.openPopup();
  } catch {
    await chrome.action.setBadgeText({ text: '+' });
  }
});
