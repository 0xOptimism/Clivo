const { _electron, chromium } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { browserFixture } = require('./browser-fixture.cjs');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'),
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'melie-social-test-')),
  dataDir = path.join(temp, 'library'),
  profile = path.join(temp, 'brave');
let desktop, browser, fixture;
const results = [];
const packaged = process.argv.includes('--packaged');
const layout = (body) =>
  `<!doctype html><meta charset="utf-8"><title>Melie integration fixture</title><style>body{font:16px -apple-system;background:#171719;color:#eee;max-width:650px;margin:40px auto}article,shreddit-post,.thing{display:block;border:1px solid #554b65;border-radius:15px;padding:24px;margin-bottom:20px}a{color:#bda6ff}button{padding:8px}div[dir=auto]{white-space:pre-wrap;margin:18px 0}[role=group]{display:flex;gap:20px}h1{font-size:18px}footer{font-size:12px;color:#999}</style><h1>Melie integration fixture · local synthetic posts</h1>${body}<footer>Automated test data. No post was published.</footer>`;
const modern = (id, text, extra = '') =>
  `<article><a href="/builder">@builder</a><span><a data-base-ui-tooltip-trigger href="/builder/status/${id}">Oct 23</a></span><div dir="auto" class="whitespace-pre-wrap">${text}</div>${extra}<div class="flex justify-between"><div><a aria-label="Reply" href="/compose/post">Reply</a></div><div><button aria-label="Share">Share</button></div></div></article>`;
// A tab can outlive the content script that installed these shadow hosts.
const staleButton = (brand, key) =>
  `<span data-${brand}-post="${key}"><template shadowrootmode="open"><button type="button">Old button</button></template></span>`;
const xHTML = layout(
  modern(
    '9001',
    'Exact modern X post text. Keep this source.',
    '<a href="/quoted/status/9999"><div dir="auto" class="whitespace-pre-wrap">Quoted post must stay separate.</div></a>' +
      staleButton('clivo', 'tweet:9001'),
  ) +
    '<article data-testid="tweet"><a href="/legacy/status/9002"><time datetime="2026-10-23T09:00:00.000Z">Oct 23</time></a><div data-testid="tweetText">Exact legacy tweet text.</div><div role="group"><button>Reply</button><button>Share</button></div></article>',
);
const redditHTML = layout(
  '<shreddit-post post-title="A useful Reddit discussion" permalink="/r/programming/comments/abc123/a_useful_discussion/" author="developer" subreddit-prefixed-name="r/programming" created-timestamp="2026-10-23T09:30:00.000Z"><h2 slot="title">A useful Reddit discussion</h2><div slot="text-body">The exact Reddit post body, without comments.</div><shreddit-comment><div class="usertext-body">Comment text</div></shreddit-comment><div slot="text-body" hidden>Hidden text</div></shreddit-post>' +
    staleButton('melie', 'reddit:abc123'),
);
async function launch() {
  desktop = await _electron.launch({
    ...(packaged
      ? {
          executablePath: path.join(
            root,
            'release/Melie-darwin-arm64/Melie.app/Contents/MacOS/Melie',
          ),
          args: [],
        }
      : { args: [root] }),
    env: { ...process.env, MELIE_DATA_DIR: dataDir },
  });
  const p = await desktop.firstWindow();
  p.setDefaultTimeout(15000);
  await p.getByRole('button', { name: 'New capture', exact: true }).waitFor();
  return p;
}
async function list(p, kind = 'all') {
  return p.evaluate((kind) => window.melie.call('capture.list', { kind }), kind);
}
async function detail(p, id) {
  return p.evaluate((id) => window.melie.call('capture.get', { id }), id);
}
async function checkPageBoundary(popup, page, key) {
  // Probe the real service worker from an isolated-world content script on our fixture.
  const replies = await popup.evaluate(
    async ({ url, key }) => {
      const [tab] = await chrome.tabs.query({ url });
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [key],
        func: (key) =>
          Promise.all(
            [
              'social.editor',
              'social.annotate',
              'social.lookup',
              'editor',
              'annotate',
              'collections',
              'recent',
            ].map((type) =>
              chrome.runtime.sendMessage({
                type,
                key,
                keys: [key],
                revision: 1,
                note: 'Rejected',
                collectionId: null,
              }),
            ),
          ),
      });
      return injection.result;
    },
    { url: page.url(), key },
  );
  for (const reply of replies) {
    assert.equal(reply.failed, true);
    assert.deepEqual(Object.keys(reply).sort(), ['error', 'failed']);
  }
  assert.equal(await page.locator('[data-melie-editor], textarea, select').count(), 0);
}
(async () => {
  fixture = browserFixture(temp, { social: true });
  const { extension, id } = fixture;
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  let appPage = await launch();
  const collectionId = await appPage.evaluate(() =>
    window.melie.call('collection.create', { name: 'Social QA' }),
  );
  browser = await chromium.launchPersistentContext(profile, {
    headless: false,
    executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    env: { ...process.env, MELIE_TEST_MODE: '1' },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await browser.route('https://x.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: xHTML }),
  );
  await browser.route('https://www.reddit.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: redditHTML }),
  );
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html?unexpected=1`);
  const denied = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'recent' }));
  assert.equal(denied.failed, true);
  assert(!('receipts' in denied));
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'sites.sync' }));
  const x = await browser.newPage();
  x.setDefaultTimeout(15000);
  await x.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const errors = [];
  x.on('pageerror', (e) => errors.push(e.message));
  await x.goto('https://x.com/builder/status/9001');
  const modernButton = x.locator('[data-melie-post="tweet:9001"]').getByRole('button');
  await modernButton.waitFor();
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'sites.sync' }));
  assert.equal(await x.locator('[data-clivo-post]').count(), 0);
  assert.equal(await modernButton.count(), 1);
  // An old observer may still add controls to the live feed after reinjection.
  await x.evaluate(() => {
    const host = document.createElement('span');
    host.dataset.clivoPost = 'tweet:9002';
    const button = document.createElement('button');
    button.textContent = 'Old button';
    host.attachShadow({ mode: 'open' }).append(button);
    document.querySelector('[role="group"]').append(host);
  });
  assert.equal(await x.getByRole('button', { name: 'Old button' }).count(), 0);
  assert.equal(await modernButton.textContent(), 'Save to Melie');
  const light = await modernButton.evaluate((button) => ({
    background: getComputedStyle(button).backgroundColor,
    icon: getComputedStyle(button, '::before').backgroundImage,
    height: button.offsetHeight,
    width: button.offsetWidth,
  }));
  assert.match(light.icon, /^url\("data:image\/png/);
  assert(light.height <= 32 && light.width <= 128);
  await x.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const dark = await modernButton.evaluate((button) => getComputedStyle(button).backgroundColor);
  assert.notEqual(dark, light.background);
  results.push('Compact Melie control with a local icon and distinct light and dark colors');
  await modernButton.evaluate((button) => button.click());
  assert.equal((await list(appPage, 'tweet')).total, 0);
  await modernButton.click();
  await x
    .locator('[data-melie-post="tweet:9001"]')
    .getByRole('button', { name: 'Edit Melie capture' })
    .waitFor();
  const tweets = await list(appPage, 'tweet');
  assert.equal(tweets.total, 1);
  let capture = (await detail(appPage, tweets.items[0].id)).capture;
  assert.equal(capture.excerpt, 'Exact modern X post text. Keep this source.');
  assert.equal(capture.source.author, '@builder');
  assert.equal(capture.source.publishedLabel, 'Oct 23');
  assert(!capture.excerpt.includes('Quoted'));
  results.push('Modern X markup and canonical tweet provenance; quoted post excluded');
  await checkPageBoundary(popup, x, 'tweet:9001');
  const editorFields = await popup.evaluate(async () => {
    const context = await chrome.runtime.sendMessage({ type: 'editor', key: 'tweet:9001' });
    return Object.keys(context).sort();
  });
  assert.deepEqual(editorFields, ['collectionId', 'collections', 'note', 'revision', 'title']);
  await popup.evaluate(() => chrome.storage.session.set({ draft: { title: 'Pending selection' } }));
  // Switch tabs after the click, while the worker is preparing the tab-specific popup.
  const worker = browser
    .serviceWorkers()
    .find((w) => w.url().startsWith(`chrome-extension://${id}/`));
  const otherTabId = await popup.evaluate(async () => (await chrome.tabs.getCurrent()).id);
  await worker.evaluate((otherTabId) => {
    const setPopup = chrome.action.setPopup.bind(chrome.action);
    chrome.action.setPopup = async (options) => {
      chrome.action.setPopup = setPopup;
      await setPopup(options);
      await chrome.tabs.update(otherTabId, { active: true });
    };
  }, otherTabId);
  await x.bringToFront();
  await modernButton.click();
  await x.getByRole('button', { name: 'Open Melie → Recent captures' }).waitFor({ timeout: 5000 });
  const interrupted = await popup.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    const { draft } = await chrome.storage.session.get('draft');
    return {
      active: tab.active,
      views: chrome.extension.getViews({ type: 'popup' }).length,
      url: await chrome.action.getPopup({ tabId: tab.id }),
      draft,
    };
  }, x.url());
  assert.deepEqual(interrupted, {
    active: false,
    views: 0,
    url: popup.url(),
    draft: { title: 'Pending selection' },
  });
  await x.bringToFront();
  await modernButton.click();
  // Brave's toolbar popup is a separate extension view, outside the site's document.
  await popup.waitForFunction(
    () => {
      const [view] = chrome.extension.getViews({ type: 'popup' });
      return view?.document.querySelector('#editor')?.hidden === false;
    },
    undefined,
    { timeout: 8000 },
  );
  assert.equal(await x.locator('[data-melie-editor], textarea, select').count(), 0);
  await x
    .locator('[data-melie-post="tweet:9001"]')
    .getByRole('button', { name: 'Edit Melie capture' })
    .waitFor();
  assert.equal(await modernButton.textContent(), 'Saved · Edit');
  results.push(
    'A tab switch cancels editing without consuming the draft and retry restores the button',
  );
  const title = await popup.evaluate((collectionId) => {
    const [view] = chrome.extension.getViews({ type: 'popup' });
    const doc = view.document;
    doc.querySelector('#edit-note').value = 'A thought saved after the source.';
    doc.querySelector('#edit-collection').value = collectionId;
    doc.querySelector('#edit-save').click();
    return doc.querySelector('#edit-title').textContent;
  }, collectionId);
  assert.equal(title, capture.title);
  await popup.waitForFunction(
    () =>
      chrome.extension.getViews({ type: 'popup' })[0]?.document.querySelector('#editor')?.hidden,
  );
  const nextPopup = await popup.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    const { draft } = await chrome.storage.session.get('draft');
    chrome.extension.getViews({ type: 'popup' })[0].close();
    return { url: await chrome.action.getPopup({ tabId: tab.id }), draft };
  }, x.url());
  assert.deepEqual(nextPopup, { url: popup.url(), draft: { title: 'Pending selection' } });
  capture = (await detail(appPage, tweets.items[0].id)).capture;
  assert.equal(capture.note, 'A thought saved after the source.');
  assert.equal(capture.collectionId, collectionId);
  assert.equal(capture.revision, 2);
  assert.equal(capture.excerpt, 'Exact modern X post text. Keep this source.');
  results.push(
    'A trusted click opens the extension popup for that post, with no editor or private messages in the page',
  );
  await x.reload();
  await x
    .locator('[data-melie-post="tweet:9001"]')
    .getByRole('button', { name: 'Save to Melie' })
    .click();
  await x
    .locator('[data-melie-post="tweet:9001"]')
    .getByRole('button', { name: 'Edit Melie capture' })
    .waitFor();
  assert.equal((await detail(appPage, capture.id)).capture.note, capture.note);
  assert.equal((await list(appPage, 'tweet')).total, 1);
  const live = await popup.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'editor', key: 'tweet:9001' }),
  );
  assert.equal(live.note, capture.note);
  await appPage.evaluate(async ({ id, revision }) => {
    await window.melie.call('capture.flag', { id, field: 'archived', value: true });
    await window.melie.call('archive.delete', { scope: 'one', id, revision });
  }, capture);
  await x.reload();
  await x
    .locator('[data-melie-post="tweet:9001"]')
    .getByRole('button', { name: 'Save to Melie' })
    .click();
  await x
    .locator('[data-melie-post="tweet:9001"]')
    .getByRole('button', { name: 'Edit Melie capture' })
    .waitFor();
  const resaved = await list(appPage, 'tweet');
  assert.equal(resaved.total, 1);
  assert.notEqual(resaved.items[0].id, capture.id);
  const fresh = await popup.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'editor', key: 'tweet:9001' }),
  );
  assert.equal(fresh.note, '');
  assert.equal(fresh.revision, 1);
  results.push(
    'A second save preserves live editing and replaces a deleted post with a new editable capture',
  );
  await x
    .locator('[data-melie-post="tweet:9002"]')
    .getByRole('button', { name: 'Save to Melie' })
    .click();
  await x
    .locator('[data-melie-post="tweet:9002"]')
    .getByRole('button', { name: 'Edit Melie capture' })
    .waitFor();
  assert.equal((await list(appPage, 'tweet')).total, 2);
  await x.evaluate(
    (html) => document.body.insertAdjacentHTML('beforeend', html),
    modern(
      '9003',
      'A truncated post.',
      '<button data-testid="tweet-text-show-more-link">Show more</button>',
    ),
  );
  const partial = x.locator('[data-melie-post="tweet:9003"]').getByRole('button');
  await partial.click();
  await x.getByRole('button', { name: 'Expand post first', exact: true }).waitFor();
  assert.equal((await list(appPage, 'tweet')).total, 2);
  results.push(
    'Legacy X layout, dynamic cards, private history and deduplication after reload and collapsed-text protection',
  );
  await x.screenshot({ path: path.join(root, 'screenshots/social-x.png') });
  const reddit = await browser.newPage();
  reddit.setDefaultTimeout(15000);
  reddit.on('pageerror', (e) => errors.push(e.message));
  await reddit.goto('https://www.reddit.com/r/programming/comments/abc123/a_useful_discussion/');
  await reddit.getByRole('button', { name: 'Save to Melie' }).click();
  assert.equal(await reddit.locator('[data-melie-post="reddit:abc123"]').count(), 1);
  results.push('Reinjection replaces stale post controls on X and Reddit without duplicates');
  await reddit.getByRole('button', { name: 'Edit Melie capture' }).waitFor();
  await checkPageBoundary(popup, reddit, 'reddit:abc123');
  const posts = await list(appPage, 'reddit');
  assert.equal(posts.total, 1);
  const post = (await detail(appPage, posts.items[0].id)).capture;
  assert.equal(post.source.community, 'r/programming');
  assert.equal(post.source.author, 'u/developer');
  assert.equal(post.excerpt, 'The exact Reddit post body, without comments.');
  await reddit.screenshot({ path: path.join(root, 'screenshots/social-reddit.png') });
  results.push('Reddit card body, author, subreddit, date and independent source filter');
  await appPage.getByLabel('Source type', { exact: true }).selectOption('tweet');
  await appPage.waitForFunction(() => document.querySelectorAll('.capture-row').length === 2);
  await appPage.getByLabel('Source type', { exact: true }).selectOption('reddit');
  await appPage.waitForFunction(() => document.querySelectorAll('.capture-row').length === 1);
  results.push('Desktop source filters preserve paged list behavior');
  await popup.reload();
  await popup.getByRole('button', { name: 'Recent captures', exact: true }).click();
  await popup.locator('.receipt').first().waitFor();
  assert.equal(await popup.locator('.receipt').count(), 3);
  await popup.screenshot({ path: path.join(root, 'screenshots/social-popup.png') });
  await popup.locator('.receipt').filter({ hasText: post.title }).click();
  await popup.locator('#edit-note').fill('Note from the popup.');
  await popup.locator('#edit-collection').selectOption(collectionId);
  await popup.locator('body').screenshot({ path: path.join(root, 'screenshots/social-note.png') });
  // Fail just the list refresh in this popup. The annotation still goes to the test library.
  await popup.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    let refreshes = 0;
    chrome.runtime.sendMessage = async (message) => {
      if (message.type === 'recent')
        return { failed: true, error: `Refresh ${++refreshes} failed.` };
      return send(message);
    };
  });
  await popup.locator('#edit-save').click();
  await popup.locator('#editor').waitFor({ state: 'hidden' });
  const recentList = popup.locator('#recent-list');
  await recentList.filter({ hasText: 'Refresh 1 failed.' }).waitFor();
  assert.equal(await popup.locator('#status').textContent(), 'Note saved on your Mac.');
  const annotated = (await detail(appPage, post.id)).capture;
  assert.equal(annotated.note, 'Note from the popup.');
  assert.equal(annotated.collectionId, collectionId);
  assert.equal(annotated.excerpt, post.excerpt);
  await checkPageBoundary(popup, reddit, 'reddit:abc123');
  results.push('Recent captures edits Reddit notes and collections only in the popup');
  // A missing receipt fails the editor load before the same failing refresh.
  await popup.evaluate(() => edit('tweet:999999'));
  await recentList.filter({ hasText: 'Refresh 2 failed.' }).waitFor();
  assert.match(await popup.locator('#status').textContent(), /Wait for your Mac to confirm/);
  await popup.reload();
  await popup.locator('#tab-recent').click();
  await popup.locator('.receipt').first().waitFor();
  results.push('List refresh errors preserve both save confirmation and editor load errors');
  // Simulate an older desktop that matched a duplicate but never logged its ID or replied.
  await worker.evaluate(async () => {
    await chrome.alarms.clear('clivo-retry');
    const send = chrome.runtime.sendNativeMessage.bind(chrome.runtime);
    chrome.runtime.sendNativeMessage = async (host, message) => {
      if (message.operation === 'capture') {
        chrome.runtime.sendNativeMessage = send;
        return { ok: false, error: 'Lost reply' };
      }
      return send(host, message);
    };
  });
  await reddit.reload();
  await reddit.getByRole('button', { name: 'Save to Melie' }).click();
  await reddit.getByText('Waiting · Retry', { exact: true }).waitFor();
  await appPage.evaluate(async (id) => {
    await window.melie.call('capture.flag', { id, field: 'archived', value: true });
    const snapshot = await window.melie.call('archive.snapshot');
    await window.melie.call('archive.delete', { scope: 'all', ...snapshot });
  }, post.id);
  await popup.locator('#retry').click();
  await popup.getByText(/Previously deleted captures stayed deleted/).waitFor();
  assert.equal((await list(appPage, 'reddit')).total, 0);
  await popup.locator('.receipt[data-state="deleted"]').waitFor();
  await reddit.getByText('Waiting · Retry', { exact: true }).click();
  await reddit.getByRole('button', { name: 'Save again' }).waitFor();
  assert.equal((await list(appPage, 'reddit')).total, 0);
  await reddit.reload();
  await reddit.getByRole('button', { name: 'Save to Melie' }).click();
  await reddit.getByRole('button', { name: 'Edit Melie capture' }).waitFor();
  const replacement = await list(appPage, 'reddit');
  assert.equal(replacement.total, 1);
  assert.notEqual(replacement.items[0].id, post.id);
  results.push('A pre-deletion Reddit retry stays deleted and a fresh click saves the post again');
  await desktop.close();
  desktop = null;
  await x.evaluate(
    (html) => document.body.insertAdjacentHTML('beforeend', html),
    modern('9004', 'Queued while the desktop is fully quit.'),
  );
  const queued = x.locator('[data-melie-post="tweet:9004"]').getByRole('button');
  await queued.click();
  await x.getByText('Waiting · Retry', { exact: true }).waitFor();
  appPage = await launch();
  await popup.getByRole('button', { name: 'Retry waiting captures', exact: true }).click();
  await popup.getByText('All waiting captures saved on your Mac.', { exact: true }).waitFor();
  assert.equal((await list(appPage, 'tweet')).total, 3);
  results.push('Unavailable-app capture remains durable in the outbox and delivers on retry');
  assert.deepEqual(errors, []);
  const report = {
    testedAt: new Date().toISOString(),
    packaged,
    fixtureOnly: true,
    isolatedProfile: true,
    testCopyGrantsSitePermissions: true,
    productionSitePermissionsOptional: true,
    results,
    personalBrowserProfileModified: false,
    isolatedNativeRegistration: true,
    notionLiveDeliveryTested: false,
  };
  fs.writeFileSync(
    path.join(root, 'screenshots/social-report.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
})()
  .catch(async (e) => {
    console.error(e);
    if (browser) {
      const page = browser.pages().find((p) => p.url().startsWith('https://x.com'));
      if (page) {
        await page.screenshot({ path: path.join(root, 'screenshots/social-failure.png') });
        console.error(await page.locator('body').innerText());
      }
      const w = browser.serviceWorkers()[0];
      if (w)
        console.error(
          await w.evaluate(async () => ({
            scripts: await chrome.scripting.getRegisteredContentScripts(),
            permissions: await chrome.permissions.getAll(),
          })),
        );
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close().catch(() => {});
    if (desktop) await desktop.close().catch(() => {});
    fixture?.cleanup();
  });
