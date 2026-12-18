const assert = require('node:assert/strict');
const { join } = require('node:path');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');
const { optional_host_permissions: hosts } = require('../extension/manifest.json');

const source = {
  title: 'A <b>garden</b> after dark',
  url: 'https://example.test/garden',
  excerpt: 'Moths visit <em>night flowers</em>.',
};
const collection = { id: '00000000-0000-4000-8000-000000000001', name: 'Field notes' };
const receipt = { key: 'capture:fixture', title: source.title, kind: 'web', state: 'saved' };

let browser;
before(async () => {
  const executablePath = process.env.POPUP_BROWSER;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
});
after(() => browser?.close());

// Only the browser APIs are simulated. The popup and all its assets come from extension/.
function installChrome({ draft, replies }) {
  const grants = new Set();
  window.calls = [];
  function change(type, origins) {
    window.calls.push({ type, origins });
    for (const origin of origins) {
      if (type === 'request') grants.add(origin);
      else grants.delete(origin);
    }
    return true;
  }
  window.chrome = {
    storage: { session: { get: async () => ({ draft }), remove: async () => {} } },
    permissions: {
      contains: ({ origins }) => origins.every((origin) => grants.has(origin)),
      request: ({ origins }) => change('request', origins),
      remove: ({ origins }) => change('remove', origins),
    },
    runtime: {
      async sendMessage(message) {
        window.calls.push(message);
        return replies[message.type]?.shift();
      },
    },
  };
}

async function popup(t, replies = {}, draft = source, hash = '') {
  const page = await browser.newPage({
    viewport: { width: 392, height: 580 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://popup.test') return route.abort();
    return route.fulfill({ path: join(__dirname, '../extension', url.pathname) });
  });
  await page.addInitScript(installChrome, {
    draft,
    replies: { collections: [{ ok: true, data: [collection] }], ...replies },
  });
  await page.goto('https://popup.test/popup.html' + hash);
  return page;
}

const calls = (page, type) =>
  page.evaluate((kind) => window.calls.filter((call) => call.type === kind), type);

test('a failed save can be retried with the same ID and exact passage, note and collection', async (t) => {
  const failure = 'Could not save <b>this capture</b>.';
  const page = await popup(t, { save: [{ failed: true, error: failure }, { receipt }] });
  const note = 'Look up <i>pollinators</i> & compare.';
  await page.locator('#extras summary').click();
  await page.locator('#note').fill(note);
  await page.locator('#collection').selectOption(collection.id);
  await page.locator('#save').click();
  assert.equal(await page.locator('#status').textContent(), failure);
  await page.locator('#save').click();
  const saves = await calls(page, 'save');
  assert.equal(saves.length, 2);
  const { id } = saves[0].capture;
  assert.match(id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  assert.deepEqual(saves[0].capture, { id, ...source, note, collectionId: collection.id });
  assert.deepEqual(saves[1], saves[0]);
  assert(await page.locator('#save').isDisabled());
});

test('retry delivers a waiting receipt before it can be edited', async (t) => {
  const queued = { ...receipt, state: 'queued' };
  const page = await popup(t, {
    save: [{ waiting: 1, receipt: queued }],
    recent: [{ receipts: [queued] }, { receipts: [receipt] }],
    retry: [{ waiting: 0 }],
  });
  await page.locator('#save').click();
  await page.getByRole('button', { name: 'Recent captures', exact: true }).click();
  const row = page.locator('#recent-list button');
  assert((await row.textContent()).includes(source.title));
  assert(await row.isDisabled());
  await page.locator('#retry').click();
  const [{ capture }] = await calls(page, 'save');
  assert.deepEqual(await calls(page, 'retry'), [{ type: 'retry', captureId: capture.id }]);
  assert(await row.isEnabled());
});

test('a deleted retry is never reported as a successful save', async (t) => {
  const page = await popup(t, {
    save: [{ receipt: { ...receipt, state: 'queued' } }],
    retry: [{ waiting: 0, deleted: 1, captureDeleted: true, capturePending: false }],
    recent: [{ receipts: [{ ...receipt, state: 'deleted' }] }],
  });
  await page.locator('#save').click();
  await page.locator('#retry').click();
  assert.equal(await page.locator('#save').getAttribute('data-state'), 'deleted');
  assert.match(await page.locator('#status').textContent(), /stayed deleted/);
  await page.locator('#tab-recent').click();
  const row = page.locator('#recent-list button');
  assert.match(await row.textContent(), /Deleted on your Mac/);
  assert(await row.isDisabled());
});
test('partial retries track this capture separately from the rest of the queue', async (t) => {
  const page = await popup(t, {
    save: [{ receipt: { ...receipt, state: 'queued' } }],
    retry: [
      { waiting: 2, capturePending: true },
      { waiting: 1, capturePending: false, error: 'Saved in this browser.' },
    ],
  });
  await page.locator('#save').click();
  await page.locator('#retry').click();
  assert.equal(await page.locator('#save').getAttribute('data-state'), 'queued');
  await page.locator('#retry').click();
  assert.equal(await page.locator('#save').getAttribute('data-state'), 'saved');
  assert.match(await page.locator('#status').textContent(), /1 other capture/);
  assert.equal((await calls(page, 'save')).length, 1);
});

test('editing a receipt sends only its key, revision and annotations', async (t) => {
  const page = await popup(t, {
    recent: [{ receipts: [receipt] }, { receipts: [receipt] }],
    editor: [
      {
        title: receipt.title,
        note: 'First note',
        revision: 7,
        collections: [collection],
        collectionId: collection.id,
      },
    ],
    annotate: [{ saved: true, revision: 8 }],
  });
  await page.locator('#tab-recent').click();
  await page.locator('#recent-list button').click();
  assert.deepEqual(await calls(page, 'editor'), [{ type: 'editor', key: receipt.key }]);
  assert.equal(await page.locator('#edit-note').inputValue(), 'First note');
  assert.equal(await page.locator('#edit-collection').inputValue(), collection.id);
  await page.locator('#edit-note').fill('Revised note');
  await page.locator('#edit-collection').selectOption('');
  await page.locator('#edit-save').click();
  assert.deepEqual(await calls(page, 'annotate'), [
    { type: 'annotate', key: receipt.key, revision: 7, note: 'Revised note', collectionId: null },
  ]);
  assert(await page.locator('#editor').isHidden());
});

test('opening a post starts in the editor and defers the pending selection until Capture', async (t) => {
  const page = await popup(
    t,
    {
      editor: [
        {
          title: 'The original post',
          note: 'My note',
          revision: 3,
          collections: [],
          collectionId: null,
        },
      ],
      recent: [{ receipts: [] }],
    },
    source,
    '#edit=tweet%3A9001',
  );
  assert.deepEqual(await calls(page, 'editor'), [{ type: 'editor', key: 'tweet:9001' }]);
  assert.equal(await page.locator('#tab-recent').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#edit-title').textContent(), 'The original post');
  assert.equal(await page.locator('#edit-note').inputValue(), 'My note');
  assert.equal(await page.locator('#excerpt').inputValue(), '');
  assert.deepEqual(await calls(page, 'collections'), []);
  await page.locator('#edit-cancel').click();
  assert(await page.locator('#empty').isVisible());
  await page.locator('#tab-capture').click();
  assert.equal(await page.locator('#excerpt').inputValue(), source.excerpt);
  await page.locator('#excerpt').fill('Shortened selection');
  await page.locator('#tab-capture').click();
  assert.equal(await page.locator('#excerpt').inputValue(), 'Shortened selection');
  assert.equal((await calls(page, 'collections')).length, 1);
});

test('a revision conflict keeps the note visible and editable', async (t) => {
  const page = await popup(t, {
    recent: [{ receipts: [receipt] }],
    editor: [
      {
        title: receipt.title,
        note: 'First note',
        revision: 1,
        collections: [],
        collectionId: null,
      },
    ],
    annotate: [{ failed: true, error: 'A newer revision is available.' }],
  });
  await page.locator('#tab-recent').click();
  await page.locator('.receipt').click();
  const note = page.locator('#edit-note');
  await note.fill('Keep this draft.');
  await page.locator('#edit-save').click();
  assert.equal(await page.locator('#status').textContent(), 'A newer revision is available.');
  assert.equal(await note.inputValue(), 'Keep this draft.');
  assert(await note.isEditable());
  assert(await page.locator('#edit-cancel').isEnabled());
});

test('a new library shows the local illustration and can return to a link-only draft', async (t) => {
  const page = await popup(
    t,
    { recent: [{ receipts: [] }], save: [{ receipt }] },
    { ...source, excerpt: '' },
  );
  await page.locator('#tab-recent').click();
  const artwork = page.locator('#empty img');
  assert(await artwork.isVisible());
  await artwork.evaluate((image) => image.decode());
  await page.locator('#tab-capture').click();
  await page.locator('#save').click();
  assert.equal((await calls(page, 'save'))[0].capture.excerpt, '');
  assert(await page.locator('#excerpt').evaluate((field) => field.readOnly));
  assert(await page.locator('#extras').isHidden());
});

test('editing a passage cannot make an internal URL capturable', async (t) => {
  const page = await popup(t, {}, { ...source, url: 'chrome://settings/' });
  await page.locator('#excerpt').fill('A different passage');
  assert(await page.locator('#save').isDisabled());
  await page.locator('#capture').evaluate((form) => form.requestSubmit());
  assert.deepEqual(await calls(page, 'save'), []);
});

test('an oversized selection must be shortened before saving', async (t) => {
  const page = await popup(t, { save: [{ receipt }] }, { ...source, excerpt: 'x'.repeat(20001) });
  assert(await page.locator('#save').isDisabled());
  await page.locator('#excerpt').fill('Shortened passage');
  await page.locator('#save').click();
  assert.equal((await calls(page, 'save'))[0].capture.excerpt, 'Shortened passage');
});

test('post buttons request and remove access only for the chosen site', async (t) => {
  const page = await popup(t, { 'sites.sync': Array(4).fill({ ok: true }) });
  await page.locator('#sites summary').click();
  for (const site of ['x', 'reddit']) {
    const toggle = page.locator(`#enable-${site}`);
    await toggle.click();
    await toggle.click();
  }
  const expected = [
    hosts.filter((url) => /\b(x|twitter)\.com\//.test(url)).sort(),
    hosts.filter((url) => /\breddit\.com\//.test(url)).sort(),
  ];
  for (const type of ['request', 'remove']) {
    assert.deepEqual(
      (await calls(page, type)).map((call) => call.origins.sort()),
      expected,
    );
  }
  assert.equal((await calls(page, 'sites.sync')).length, 4);
});

test('the popup fits its viewport, loads local artwork and fonts, and respects OS preferences', async (t) => {
  const page = await popup(t);
  await page.locator('.brand img').evaluate((image) => image.decode());
  for (const font of ['14px "DM Sans"', 'italic 24px "Newsreader"']) {
    assert(
      await page.evaluate(async (value) => (await document.fonts.load(value)).length > 0, font),
      font,
    );
  }
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await background(), 'rgb(255, 252, 245)');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  assert.equal(await background(), 'rgb(25, 28, 41)');
  const passageHeight = () => page.locator('#excerpt').evaluate((el) => el.offsetHeight);
  const originalHeight = await passageHeight();
  await page.locator('#extras summary').click();
  assert((await passageHeight()) < originalHeight);
  await page.locator('#save').hover();
  assert.equal(
    await page.evaluate(() => document.getAnimations().some((a) => a.playState === 'running')),
    false,
  );
  const picker = await page.locator('#collection').boundingBox();
  const button = await page.locator('#save').boundingBox();
  assert(picker.y + picker.height <= button.y);
  const mainFits = () =>
    page.locator('main').evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
  assert(await mainFits(), 'All note fields and Save should be visible together');
  await page.locator('#note').fill('Keep this draft.');
  await page.locator('#sites summary').click();
  assert.equal(
    await passageHeight(),
    originalHeight,
    'Only the note editor should shrink the passage',
  );
  assert(await mainFits(), 'Site permissions should fit with the capture form');
  await page.locator('#extras summary').click();
  assert.equal(await page.locator('#note').inputValue(), 'Keep this draft.');
  const bounds = await page.locator('body').boundingBox();
  assert.equal(bounds.width, 392);
  assert(bounds.height <= 580);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 392);
});
