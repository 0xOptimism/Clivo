const $ = (id) => document.getElementById(id);
const captureId = crypto.randomUUID();
let url = '';
let editing = null;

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

function status(text, tone = 'info') {
  $('status').dataset.tone = tone;
  $('status').textContent = text;
}

function report(error) {
  status(error.message, 'error');
}

async function permissions() {
  for (const [site, origins] of Object.entries(sites)) {
    const button = $('enable-' + site);
    const enabled = await chrome.permissions.contains({ origins });
    button.textContent =
      (enabled ? 'Disable ' : 'Enable ') + (site === 'x' ? 'X' : 'Reddit') + ' buttons';
    button.dataset.enabled = String(enabled);
    button.disabled = false;
  }
}

for (const [site, origins] of Object.entries(sites)) {
  const button = $('enable-' + site);
  button.addEventListener('click', async () => {
    const enabled = button.dataset.enabled === 'true';
    button.disabled = true;
    try {
      const changed = enabled
        ? await chrome.permissions.remove({ origins })
        : await chrome.permissions.request({ origins });
      await send({ type: 'sites.sync' });
      await permissions();
      if (!changed) {
        status(
          enabled
            ? 'Site access could not be removed.'
            : 'Access was not granted. You can still clip text manually.',
        );
      } else {
        status(
          enabled ? 'Post buttons disabled.' : 'Post buttons enabled. Reload the page if needed.',
          'success',
        );
      }
    } catch (error) {
      report(error);
    } finally {
      button.disabled = false;
    }
  });
}

function tab(recent) {
  $('capture').hidden = recent;
  $('recent').hidden = !recent;
  $('tab-capture').setAttribute('aria-pressed', String(!recent));
  $('tab-recent').setAttribute('aria-pressed', String(recent));
  status('');
  if (recent && !editing) void recentList();
  if (!recent) validateDraft();
}
$('tab-capture').addEventListener('click', () => tab(false));
$('tab-recent').addEventListener('click', () => tab(true));

const sourceNames = { tweet: 'Tweet', reddit: 'Reddit', web: 'Web page' };
const receiptStates = {
  saved: 'Saved on your Mac',
  existing: 'Already saved · Edit on your Mac',
  deleted: 'Deleted on your Mac',
  queued: 'Waiting for your Mac',
};

function receiptRow(receipt) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'receipt';
  button.dataset.state = receipt.state;
  const title = document.createElement('strong');
  title.dir = 'auto';
  title.textContent = receipt.title;
  const detail = document.createElement('small');
  detail.textContent = sourceNames[receipt.kind] + ' · ' + receiptStates[receipt.state];
  button.append(title, detail);
  button.disabled = receipt.state !== 'saved';
  button.addEventListener('click', () => void edit(receipt.key));
  return button;
}

async function recentList() {
  try {
    const { receipts } = await send({ type: 'recent' });
    $('recent-list').replaceChildren(...receipts.map(receiptRow));
    $('empty').hidden = receipts.length > 0;
  } catch (error) {
    $('empty').hidden = true;
    $('recent-list').textContent = 'Could not load recent captures. ' + error.message;
  }
}

async function edit(key) {
  if (editing) return;
  editing = { key };
  tab(true);
  $('recent-list').hidden = true;
  $('empty').hidden = true;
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
    status('');
  } catch (error) {
    closeEditor();
    report(error);
  }
}

function closeEditor() {
  $('editor').hidden = true;
  $('recent-list').hidden = false;
  editing = null;
  if (!$('recent').hidden) $('tab-recent').focus();
  void recentList();
}
$('edit-cancel').addEventListener('click', () => {
  closeEditor();
  status('');
});

$('editor').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (editing?.revision == null || $('edit-save').disabled) return;
  for (const field of $('editor').elements) field.disabled = true;
  try {
    await send({
      type: 'annotate',
      ...editing,
      note: $('edit-note').value,
      collectionId: $('edit-collection').value || null,
    });
    closeEditor();
    status('Note saved on your Mac.', 'success');
  } catch (error) {
    report(error);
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
  $('source').title = url;
  validateDraft();
  try {
    const response = await send({ type: 'collections' });
    for (const collection of response?.data || [])
      $('collection').add(new Option(collection.name, collection.id));
  } catch {
    // The local queue can accept a capture even when the Mac app is unavailable.
  }
}

function validateDraft() {
  if ($('save').dataset.state) return;
  let problem = '';
  if (!/^https?:\/\//i.test(url)) problem = 'Open a web page to capture a source.';
  else if ($('excerpt').value.length > 20000)
    problem = 'This selection exceeds 20,000 characters. Shorten it before saving.';
  else if (!$('title').value.trim()) problem = 'Give this capture a title.';
  else if ($('title').value.length > 500) problem = 'Shorten the title to 500 characters.';
  $('save').disabled = !!problem;
  if (!$('capture').hidden) status(problem, 'error');
}
$('excerpt').addEventListener('input', validateDraft);
$('title').addEventListener('input', validateDraft);

function saveState(state) {
  $('save').dataset.state = state;
  $('save').querySelector('span').textContent = {
    draft: 'Save capture',
    saving: 'Saving…',
    saved: 'Saved on your Mac',
    queued: 'Saved in browser',
    existing: 'Already saved',
    deleted: 'Deleted on your Mac',
  }[state];
  const locked = state !== 'draft';
  for (const field of [$('title'), $('excerpt'), $('note')]) field.readOnly = locked;
  $('collection').disabled = locked;
  $('save').disabled = locked;
  if (!locked) delete $('save').dataset.state;
}

$('capture').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('save').disabled) return;
  saveState('saving');
  status('');
  try {
    const r = await send({
      type: 'save',
      capture: {
        id: captureId,
        title: $('title').value,
        url,
        excerpt: $('excerpt').value,
        note: $('note').value,
        collectionId: $('collection').value || null,
      },
    });
    saveState(r.receipt.state);
    $('extras').open = false;
    $('extras').hidden = true;
    if (r.receipt.state === 'deleted') {
      status('This capture was deleted. Reopen Melie to save it again.');
    } else if (r.receipt.state === 'queued') {
      status(r.error || 'Open Melie on your Mac to finish saving.', 'waiting');
    } else if (r.receipt.state === 'existing') {
      status('This source is already in your library. Edit it on your Mac.');
    } else {
      status('You can edit your note in Recent captures.', 'success');
    }
  } catch (error) {
    saveState('draft');
    report(error);
  }
});

$('retry').addEventListener('click', async () => {
  $('retry').disabled = true;
  try {
    const queued = $('save').dataset.state === 'queued';
    const r = await send(queued ? { type: 'retry', captureId } : { type: 'retry' });
    const delivered = queued && (!r.waiting || r.capturePending === false);
    if (delivered) saveState(r.captureDeleted ? 'deleted' : 'saved');
    if ((r.deleted || r.captureDeleted) && !r.waiting) {
      status('Retry complete. Previously deleted captures stayed deleted.');
    } else if (delivered && r.waiting) {
      const remaining = r.waiting === 1 ? '1 other capture is' : `${r.waiting} other captures are`;
      status(`${remaining} still waiting for your Mac.`, 'waiting');
    } else if (r.waiting) {
      status(r.error || `${r.waiting} still waiting for your Mac.`, 'waiting');
    } else {
      status('All waiting captures saved on your Mac.', 'success');
    }
    if (!$('recent').hidden && !editing) await recentList();
  } catch (error) {
    report(error);
  } finally {
    $('retry').disabled = false;
  }
});

$('open').addEventListener('click', async () => {
  try {
    const r = await send({ type: 'open' });
    if (r?.ok) status('Library opened on your Mac.', 'success');
    else status(r?.error || 'Open Melie from its app folder.', 'error');
  } catch (error) {
    report(error);
  }
});

function startCapture() {
  void loadCapture().catch(() => status('Open a web page to capture a source.', 'error'));
}

void permissions().catch(report);
const editKey = new URLSearchParams(location.hash.slice(1)).get('edit');
if (editKey) {
  // Opening a note must not read the active tab or consume a pending selection.
  $('tab-capture').addEventListener('click', startCapture, { once: true });
  void edit(editKey);
} else {
  startCapture();
}
