const { _electron, chromium } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { browserFixture } = require('./browser-fixture.cjs');
const http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'melie-browser-'));
const profile = path.join(temp, 'brave');
const dataDir = path.join(temp, 'library');
let desktop, browser, server, fixture;
async function launch() {
  desktop = await _electron.launch({
    args: [root],
    env: { ...process.env, MELIE_DATA_DIR: dataDir },
  });
  const p = await desktop.firstWindow();
  await p.getByRole('button', { name: 'New capture', exact: true }).waitFor();
  return p;
}
(async () => {
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  fixture = browserFixture(temp);
  const { extension, id } = fixture;
  let appPage = await launch();
  server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><title>Melie browser integration test</title><h1>Melie test page</h1><p id="passage">An exact browser passage, preserved locally with its source.</p>',
    );
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/source`;
  browser = await chromium.launchPersistentContext(profile, {
    headless: false,
    executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    env: { ...process.env, MELIE_TEST_MODE: '1' },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  let worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'));
  const status = await worker.evaluate(
    (host) => chrome.runtime.sendNativeMessage(host, { version: 1, operation: 'status' }),
    fixture.hostName,
  );
  assert(
    status.ok && Number.isInteger(status.data.testPid),
    'Expected the isolated Melie instance: ' + JSON.stringify(status),
  );
  const article = await browser.newPage();
  await article.goto(url);
  const draft = await article.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('#passage'));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return { title: document.title, url: location.href, excerpt: selection.toString() };
  });
  // Seed the same session draft as the browser context-menu handler. Use a test profile only.
  await worker.evaluate((draft) => chrome.storage.session.set({ draft }), draft);
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.getByLabel('Title', { exact: true }).waitFor();
  await popup.locator('#extras summary').click();
  await popup
    .getByLabel('Why I saved this', { exact: true })
    .fill('Isolated Brave profile integration test.');
  await popup.getByRole('button', { name: 'Save capture', exact: true }).click();
  await popup.locator('#save[data-state="saved"]').waitFor();
  assert.match(await popup.locator('#save').textContent(), /Saved on your Mac/);
  await appPage.getByRole('button', { name: /Melie browser integration test/ }).waitFor();
  await popup
    .locator('body')
    .screenshot({ path: path.join(root, 'screenshots/browser-popup.png') });
  await popup.getByRole('button', { name: 'Recent captures', exact: true }).click();
  await popup.locator('.receipt').click();
  const note = popup.getByLabel('Your note', { exact: true });
  await note.waitFor();
  assert.equal(await note.inputValue(), 'Isolated Brave profile integration test.');
  await note.fill('Updated from Recent captures.');
  await popup.getByRole('button', { name: 'Save note', exact: true }).click();
  await popup.locator('#editor').waitFor({ state: 'hidden' });
  const updated = await appPage.evaluate(async () => {
    const { items } = await window.melie.call('capture.list', { limit: 1 });
    const { capture } = await window.melie.call('capture.get', { id: items[0].id });
    return capture;
  });
  assert.equal(updated.note, 'Updated from Recent captures.');
  assert.equal(updated.revision, 2);
  assert.equal(updated.excerpt, draft.excerpt);
  assert.equal(updated.url, draft.url);
  await desktop.close();
  await worker.evaluate(
    (draft) =>
      chrome.storage.session.set({
        draft: { ...draft, title: 'Melie browser queued while app is quit' },
      }),
    draft,
  );
  await popup.reload();
  await popup.getByRole('button', { name: 'Save capture', exact: true }).click();
  await popup.locator('#save[data-state="queued"]').waitFor();
  assert.match(await popup.locator('#save').textContent(), /Saved in browser/);
  // Keep the periodic retry from racing the two manual attempts.
  await worker.evaluate(() => chrome.alarms.clear('clivo-retry'));
  // IndexedDB delivers by key. Put a second item after the popup's random UUID.
  const secondId = 'ffffffff-ffff-7fff-bfff-ffffffffffff';
  const second = await popup.evaluate(
    (capture) => chrome.runtime.sendMessage({ type: 'save', capture }),
    { ...draft, title: 'Second queued capture', id: secondId, note: '', collectionId: null },
  );
  assert.equal(second.waiting, 2);
  await worker.evaluate((id) => {
    const send = chrome.runtime.sendNativeMessage.bind(chrome.runtime);
    chrome.runtime.sendNativeMessage = async (host, message) => {
      if (message.operation === 'capture' && message.payload.id === id) {
        chrome.runtime.sendNativeMessage = send;
        return { ok: false, error: 'Second delivery interrupted.' };
      }
      return send(host, message);
    };
  }, secondId);
  appPage = await launch();
  const retry = popup.getByRole('button', { name: 'Retry waiting captures', exact: true });
  await retry.click();
  await popup.locator('#save[data-state="saved"]').waitFor();
  assert.match(await popup.locator('#status').textContent(), /1 other capture/);
  await retry.click();
  await popup.waitForFunction(
    () =>
      document.querySelector('#status').textContent === 'All waiting captures saved on your Mac.',
  );
  await appPage.getByRole('button', { name: /Melie browser queued while app is quit/ }).waitFor();
  await appPage.getByRole('button', { name: /Second queued capture/ }).waitFor();
  assert.equal(await appPage.locator('.capture-row').count(), 3);
  const receiptFields = await popup.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('clivo-outbox');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('receipts').objectStore('receipts').getAll();
        request.onsuccess = () => resolve(request.result.map((r) => Object.keys(r).sort()));
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
  assert.equal(receiptFields.length, 3);
  for (const fields of receiptFields)
    assert.deepEqual(fields, ['createdAt', 'key', 'kind', 'receiptId', 'state', 'title', 'token']);
  const report = {
    testedAt: new Date().toISOString(),
    profile,
    dataDir,
    extensionId: id,
    results: [
      'Delivered receipts omit excerpts and private notes',
      'Actual Brave test profile loaded the unpacked MV3 extension',
      'A selected DOM passage passed through the extension context-menu draft and popup',
      'Native messaging committed a capture to Electron SQLite',
      'Editing the note from Recent captures preserved the original passage and URL',
      'Quitting Melie retained the next capture in extension IndexedDB',
      'A partial retry marked the delivered capture as saved and kept the next item queued',
    ],
    personalBrowserProfileModified: false,
    isolatedNativeRegistration: true,
  };
  fs.writeFileSync(
    path.join(root, 'screenshots/browser-report.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close().catch(() => {});
    if (desktop) await desktop.close().catch(() => {});
    if (server) server.close();
    fixture?.cleanup();
  });
