const { _electron, chromium } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { browserFixture } = require('./browser-fixture.cjs');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'),
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'clivo-social-test-')),
  dataDir = path.join(temp, 'library'),
  profile = path.join(temp, 'brave');
let desktop, browser, fixture;
const results = [];
const packaged = process.argv.includes('--packaged');
const layout = (body) =>
  `<!doctype html><meta charset="utf-8"><title>Clivo integration fixture</title><style>body{font:16px -apple-system;background:#171719;color:#eee;max-width:650px;margin:40px auto}article,shreddit-post,.thing{display:block;border:1px solid #554b65;border-radius:15px;padding:24px;margin-bottom:20px}a{color:#bda6ff}button{padding:8px}div[dir=auto]{white-space:pre-wrap;margin:18px 0}[role=group]{display:flex;gap:20px}h1{font-size:18px}footer{font-size:12px;color:#999}</style><h1>Clivo integration fixture · local synthetic posts</h1>${body}<footer>Automated test data. No post was published.</footer>`;
const modern = (id, text, extra = '') =>
  `<article><a href="/builder">@builder</a><span><a data-base-ui-tooltip-trigger href="/builder/status/${id}">Oct 23</a></span><div dir="auto" class="whitespace-pre-wrap">${text}</div>${extra}<div class="flex justify-between"><div><a aria-label="Reply" href="/compose/post">Reply</a></div><div><button aria-label="Share">Share</button></div></div></article>`;
const xHTML = layout(
  modern(
    '9001',
    'Exact modern X post text. Keep this source.',
    '<a href="/quoted/status/9999"><div dir="auto" class="whitespace-pre-wrap">Quoted post must stay separate.</div></a>',
  ) +
    '<article data-testid="tweet"><a href="/legacy/status/9002"><time datetime="2026-10-23T09:00:00.000Z">Oct 23</time></a><div data-testid="tweetText">Exact legacy tweet text.</div><div role="group"><button>Reply</button><button>Share</button></div></article>',
);
const redditHTML = layout(
  '<shreddit-post post-title="A useful Reddit discussion" permalink="/r/programming/comments/abc123/a_useful_discussion/" author="developer" subreddit-prefixed-name="r/programming" created-timestamp="2026-10-23T09:30:00.000Z"><h2 slot="title">A useful Reddit discussion</h2><div slot="text-body">The exact Reddit post body, without comments.</div><shreddit-comment><div class="usertext-body">Comment text</div></shreddit-comment><div slot="text-body" hidden>Hidden text</div></shreddit-post>',
);
async function launch() {
  desktop = await _electron.launch({
    ...(packaged
      ? {
          executablePath: path.join(
            root,
            'release/Clivo-darwin-arm64/Clivo.app/Contents/MacOS/Clivo',
          ),
          args: [],
        }
      : { args: [root] }),
    env: { ...process.env, CLIVO_DATA_DIR: dataDir },
  });
  const p = await desktop.firstWindow();
  p.setDefaultTimeout(15000);
  await p.getByRole('heading', { name: 'Select a capture', exact: true }).waitFor();
  return p;
}
async function list(p, kind = 'all') {
  return p.evaluate((kind) => window.clivo.call('capture.list', { kind }), kind);
}
async function detail(p, id) {
  return p.evaluate((id) => window.clivo.call('capture.get', { id }), id);
}
(async () => {
  fixture = browserFixture(temp, { social: true });
  const { extension, id } = fixture;
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  let appPage = await launch();
  const collectionId = await appPage.evaluate(() =>
    window.clivo.call('collection.create', { name: 'Social QA' }),
  );
  browser = await chromium.launchPersistentContext(profile, {
    headless: false,
    executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    env: { ...process.env, CLIVO_TEST_MODE: '1' },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await browser.route('https://x.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: xHTML }),
  );
  await browser.route('https://www.reddit.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: redditHTML }),
  );
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'sites.sync' }));
  const x = await browser.newPage();
  x.setDefaultTimeout(15000);
  const errors = [];
  x.on('pageerror', (e) => errors.push(e.message));
  await x.goto('https://x.com/builder/status/9001');
  const modernButton = x.locator('[data-clivo-post="tweet:9001"]').getByRole('button');
  await modernButton.waitFor();
  await modernButton.evaluate((button) => button.click());
  assert.equal((await list(appPage, 'tweet')).total, 0);
  await modernButton.click();
  await x
    .locator('[data-clivo-post="tweet:9001"]')
    .getByRole('button', { name: 'Edit Clivo capture' })
    .waitFor();
  let tweets = await list(appPage, 'tweet');
  assert.equal(tweets.total, 1);
  let capture = (await detail(appPage, tweets.items[0].id)).capture;
  assert.equal(capture.excerpt, 'Exact modern X post text. Keep this source.');
  assert.equal(capture.source.author, '@builder');
  assert.equal(capture.source.publishedLabel, 'Oct 23');
  assert(!capture.excerpt.includes('Quoted'));
  results.push('Modern X markup and canonical tweet provenance; quoted post excluded');
  await modernButton.click();
  const editor = x.locator('[data-clivo-editor]');
  await editor.getByLabel('Your note', { exact: true }).fill('A thought saved after the source.');
  await editor.getByLabel('Collection', { exact: true }).selectOption(collectionId);
  await x.screenshot({ path: path.join(root, 'screenshots/social-note.png') });
  await editor.getByRole('button', { name: 'Save note', exact: true }).click();
  await editor.waitFor({ state: 'detached' });
  capture = (await detail(appPage, tweets.items[0].id)).capture;
  assert.equal(capture.note, 'A thought saved after the source.');
  assert.equal(capture.collectionId, collectionId);
  assert.equal(capture.revision, 2);
  results.push('Post-capture note and collection saved through a revision-checked browser receipt');
  await x.reload();
  await x
    .locator('[data-clivo-post="tweet:9001"]')
    .getByRole('button', { name: 'Edit Clivo capture' })
    .waitFor();
  assert.equal((await list(appPage, 'tweet')).total, 1);
  await x
    .locator('[data-clivo-post="tweet:9002"]')
    .getByRole('button', { name: 'Save to Clivo' })
    .click();
  await x
    .locator('[data-clivo-post="tweet:9002"]')
    .getByRole('button', { name: 'Edit Clivo capture' })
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
  const partial = x.locator('[data-clivo-post="tweet:9003"]').getByRole('button');
  await partial.click();
  await x.getByText('Expand the post first', { exact: true }).waitFor();
  assert.equal((await list(appPage, 'tweet')).total, 2);
  results.push(
    'Legacy X layout, dynamic cards, saved state after reload and collapsed-text protection',
  );
  await x.screenshot({ path: path.join(root, 'screenshots/social-x.png') });
  const reddit = await browser.newPage();
  reddit.setDefaultTimeout(15000);
  reddit.on('pageerror', (e) => errors.push(e.message));
  await reddit.goto('https://www.reddit.com/r/programming/comments/abc123/a_useful_discussion/');
  await reddit.getByRole('button', { name: 'Save to Clivo' }).click();
  await reddit.getByRole('button', { name: 'Edit Clivo capture' }).waitFor();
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
  await desktop.close();
  desktop = null;
  await x.evaluate(
    (html) => document.body.insertAdjacentHTML('beforeend', html),
    modern('9004', 'Queued while the desktop is fully quit.'),
  );
  const queued = x.locator('[data-clivo-post="tweet:9004"]').getByRole('button');
  await queued.click();
  await x.getByText('… Waiting · Retry', { exact: true }).waitFor();
  appPage = await launch();
  await popup.getByRole('button', { name: 'Retry waiting captures', exact: true }).click();
  await popup.getByText('All waiting captures delivered to Clivo.', { exact: true }).waitFor();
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
