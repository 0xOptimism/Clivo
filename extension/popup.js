const $ = (id) => document.getElementById(id);
let url = '',
  id = crypto.randomUUID(),
  blocked = false,
  editing = null;
const sites = {
  x: [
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
async function send(message) {
  const r = await chrome.runtime.sendMessage(message);
  if (r?.failed) throw new Error(r.error);
  return r;
}
const status = (text) => ($('status').textContent = text);
async function permissions() {
  for (const site of Object.keys(sites)) {
    const enabled = await chrome.permissions.contains({ origins: sites[site] });
    $('enable-' + site).textContent =
      (enabled ? 'Disable ' : 'Enable ') + (site === 'x' ? 'X' : 'Reddit') + ' buttons';
    $('enable-' + site).dataset.enabled = String(enabled);
  }
}
for (const site of Object.keys(sites))
  $('enable-' + site).addEventListener('click', async () => {
    try {
      const enabled = $('enable-' + site).dataset.enabled === 'true';
      const allowed = enabled
        ? await chrome.permissions.remove({ origins: sites[site] })
        : await chrome.permissions.request({ origins: sites[site] });
      await send({ type: 'sites.sync' });
      await permissions();
      status(
        enabled
          ? 'Buttons disabled on this site.'
          : allowed
            ? 'Clivo buttons enabled. Existing pages are ready; reload a page if needed.'
            : 'Site access was not granted. Manual capture still works.',
      );
    } catch (e) {
      status(e.message);
    }
  });
function tab(recent) {
  $('capture').hidden = recent;
  $('recent').hidden = !recent;
  $('tab-capture').classList.toggle('active', !recent);
  $('tab-recent').classList.toggle('active', recent);
}
$('tab-capture').addEventListener('click', () => tab(false));
$('tab-recent').addEventListener('click', () => {
  tab(true);
  if (!$('recent-list').hidden) void recentList();
});
async function recentList() {
  try {
    const r = await send({ type: 'recent' });
    $('recent-list').replaceChildren();
    if (!r.receipts.length)
      $('recent-list').textContent = 'Your captures from this browser will appear here.';
    for (const receipt of r.receipts) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'receipt';
      const title = document.createElement('strong');
      title.textContent = receipt.title;
      const detail = document.createElement('small');
      detail.textContent =
        (receipt.kind === 'tweet' ? 'Tweet' : receipt.kind === 'reddit' ? 'Reddit' : 'Web page') +
        ' · ' +
        (receipt.state === 'saved'
          ? 'Saved on your Mac · Edit'
          : receipt.state === 'existing'
            ? 'Already in Clivo · Edit on your Mac'
            : 'Saved in browser · Waiting');
      button.append(title, detail);
      button.disabled = receipt.state !== 'saved';
      button.addEventListener('click', () => void edit(receipt.key));
      $('recent-list').append(button);
    }
  } catch (e) {
    $('recent-list').textContent = 'Could not load recent captures. ' + e.message;
  }
}
async function edit(key) {
  if (editing) return;
  editing = { key };
  tab(true);
  $('recent-list').hidden = true;
  status('Loading note…');
  try {
    const r = await send({ type: 'editor', key });
    editing.revision = r.revision;
    $('edit-title').textContent = r.title;
    $('edit-note').value = r.note;
    $('edit-collection').replaceChildren(new Option('Inbox', ''));
    for (const c of r.collections) $('edit-collection').add(new Option(c.name, c.id));
    $('edit-collection').value = r.collectionId || '';
    $('editor').hidden = false;
    $('edit-note').focus();
    status('The original post text stays unchanged.');
  } catch (e) {
    hideEditor();
    status(e.message);
    void recentList();
  }
}
function hideEditor() {
  $('editor').hidden = true;
  $('recent-list').hidden = false;
  editing = null;
}
$('edit-cancel').addEventListener('click', () => {
  hideEditor();
  status('');
  void recentList();
});
$('editor').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!editing?.revision || $('edit-save').disabled) return;
  for (const field of $('editor').elements) field.disabled = true;
  try {
    await send({
      type: 'annotate',
      key: editing.key,
      revision: editing.revision,
      note: $('edit-note').value,
      collectionId: $('edit-collection').value || null,
    });
    hideEditor();
    status('Note saved on your Mac.');
    void recentList();
  } catch (e) {
    status(e.message);
  } finally {
    for (const field of $('editor').elements) field.disabled = false;
  }
});
async function loadCapture() {
  const stored = await chrome.storage.session.get('draft');
  let draft = stored.draft;
  await chrome.storage.session.remove('draft');
  if (!draft) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    draft = { title: tab?.title || '', url: tab?.url || '', excerpt: '' };
    try {
      const [selection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const e = document.activeElement;
          if (e && (e.matches('input,textarea') || e.isContentEditable)) return '';
          return window.getSelection()?.toString() || '';
        },
      });
      draft.excerpt = selection?.result || '';
    } catch {}
  }
  url = draft.url || '';
  $('title').value = draft.title || '';
  $('excerpt').value = draft.excerpt || '';
  $('source').textContent = url;
  if (!/^https?:\/\//i.test(url)) {
    blocked = true;
    status('Open a web page to capture a source.');
    $('save').disabled = true;
  }
  if ((draft.excerpt || '').length > 20000) {
    blocked = true;
    status('This selection is longer than 20,000 characters. Shorten it before saving.');
    $('save').disabled = true;
  }
  try {
    const response = await send({ type: 'collections' });
    for (const collection of response?.data || [])
      $('collection').add(new Option(collection.name, collection.id));
  } catch {}
}
$('excerpt').addEventListener('input', () => {
  if (/^https?:\/\//i.test(url)) {
    blocked = false;
    $('save').disabled = false;
  }
});
$('capture').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (blocked) return;
  $('save').disabled = true;
  status('Saving…');
  try {
    const r = await send({
      type: 'save',
      capture: {
        id,
        title: $('title').value,
        url,
        excerpt: $('excerpt').value,
        note: $('note').value,
        collectionId: $('collection').value || null,
      },
    });
    const waiting = r.receipt.state !== 'saved';
    status(
      waiting
        ? r.error || 'Saved in browser — waiting for Clivo.'
        : 'Saved to Clivo. Your original excerpt is preserved.',
    );
    $('save').textContent = waiting ? 'Saved in browser' : 'Saved to Clivo';
  } catch (e) {
    status(e.message);
    $('save').disabled = false;
  }
});
$('retry').addEventListener('click', async () => {
  try {
    const r = await send({ type: 'retry' });
    status(
      r.waiting
        ? r.error || `${r.waiting} captures waiting.`
        : 'All waiting captures delivered to Clivo.',
    );
    if (!$('recent').hidden) await recentList();
  } catch (e) {
    status(e.message);
  }
});
$('open').addEventListener('click', async () => {
  try {
    const r = await send({ type: 'open' });
    status(r?.ok ? 'Clivo is open.' : r?.error || 'Open Clivo from its app folder.');
  } catch (e) {
    status(e.message);
  }
});
function startCapture() {
  loadCapture().catch(() =>
    status('Clivo could not read this page. Manual capture is still available.'),
  );
}
permissions().catch(() => status('Clivo could not check site permissions.'));
const editKey = new URLSearchParams(location.hash.slice(1)).get('edit');
if (editKey) {
  // Don't read the active page or consume a pending capture draft when editing.
  $('tab-capture').addEventListener('click', startCapture, { once: true });
  void edit(editKey);
} else {
  startCapture();
}
