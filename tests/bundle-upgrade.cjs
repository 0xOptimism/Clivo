const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { _electron } = require('playwright');
const { testHost } = require('./native-host.cjs');
const extensionId = require('../scripts/extension-id.cjs');

const current = resolve(__dirname, '../release/Melie-darwin-arm64/Melie.app');
const previous = process.env.MELIE_PREVIOUS_BUNDLE;
const config = {
  dataSourceId: randomUUID(),
  label: 'Upgrade fixture',
  mapping: { title: 'title', exportId: 'ref' },
};

async function runApp(bundle, dataDir, check) {
  const desktop = await _electron.launch({
    executablePath: join(bundle, 'Contents/MacOS/Melie'),
    args: ['--use-mock-keychain'],
    env: { ...process.env, MELIE_DATA_DIR: dataDir },
  });
  try {
    const page = await desktop.firstWindow();
    await page.getByRole('button', { name: 'New capture', exact: true }).waitFor();
    assert.equal(await desktop.evaluate(({ app }) => app.getName()), 'Melie');
    assert(await desktop.evaluate(({ app }) => app.commandLine.hasSwitch('use-mock-keychain')));
    await check(desktop, page);
  } finally {
    await desktop.close();
  }
}

test('the previous packaged Melie library, receipt and encrypted token survive an upgrade', async (t) => {
  assert(previous, 'Set MELIE_PREVIOUS_BUNDLE to the pre-migration Melie.app');
  assert.equal(extensionId, 'egagnnamdnfambonoafaoidnobgaahal');
  const key = (bundle) =>
    JSON.parse(readFileSync(join(bundle, 'Contents/Resources/app/extension/manifest.json'), 'utf8'))
      .key;
  assert.equal(key(current), key(previous));
  for (const [bundle, id] of [
    [previous, 'app.clivo.desktop'],
    [current, 'app.melie.desktop'],
  ]) {
    const plist = join(bundle, 'Contents/Info.plist');
    assert.equal(
      execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist], {
        encoding: 'utf8',
      }).trim(),
      id,
    );
  }
  const dir = mkdtempSync(join(tmpdir(), 'melie-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Model an existing installation that still uses the original database filename.
  const db = join(dir, 'clivo.sqlite');
  writeFileSync(db, '');
  const token = randomUUID();
  const host = testHost();
  const receiptToken = randomUUID();
  const payload = {
    id: randomUUID(),
    url: 'https://example.test/upgrade',
    title: 'A saved source',
    excerpt: 'A passage from the earlier build.',
    note: 'Retain the note.',
    collectionId: null,
  };
  await runApp(previous, dir, async (desktop, page) => {
    assert((await host({ version: 1, operation: 'capture', payload, receiptToken })).ok);
    // Only the destination inspection runs. No live workspace or export is involved.
    await desktop.evaluate((_, id) => {
      globalThis.fetch = async () =>
        Response.json({
          id,
          properties: {
            title: { id: 'title', name: 'Title', type: 'title' },
            ref: { id: 'ref', name: 'Melie export ID', type: 'rich_text' },
          },
        });
    }, config.dataSourceId);
    await page.evaluate((input) => window.melie.call('notion.save', input), { token, config });
  });
  const ciphertext = () =>
    JSON.parse(
      execFileSync(
        'sqlite3',
        [`${pathToFileURL(db)}?immutable=1`, "SELECT value FROM settings WHERE key='notionSecret'"],
        { encoding: 'utf8' },
      ),
    );
  const saved = ciphertext();
  assert(saved && saved !== token);
  await runApp(current, dir, async (desktop, page) => {
    const info = await page.evaluate(() => window.melie.call('app.info'));
    assert.equal(info.counters.all, 1);
    assert.deepEqual(info.config, config);
    assert(info.hasToken && !info.notionLocked);
    assert(!existsSync(join(dir, 'melie.sqlite')));
    const { capture } = await page.evaluate(
      (id) => window.melie.call('capture.get', { id }),
      payload.id,
    );
    assert.equal(capture.excerpt, payload.excerpt);
    const context = await host({
      version: 1,
      operation: 'context',
      payload: { receiptId: payload.id, token: receiptToken },
    });
    assert.equal(context.data.note, payload.note);
    assert(
      await desktop.evaluate(
        async ({ safeStorage }, { saved, token }) =>
          (await safeStorage.decryptStringAsync(Buffer.from(saved, 'base64'))).result === token,
        { saved, token },
      ),
    );
    // Simulate a denied access prompt. Keep the saved credential and pending snapshot.
    await desktop.evaluate(({ safeStorage }) => {
      globalThis.fetch = async () => {
        throw new Error('No network in upgrade tests');
      };
      safeStorage.decryptStringAsync = async () => {
        throw new Error('Access denied');
      };
    });
    await page.evaluate(
      ({ id, revision }) => window.melie.call('export.send', { id, revision }),
      capture,
    );
    await page.waitForFunction(
      async () => (await window.melie.call('app.info')).notionLocked,
      null,
      { timeout: 5000 },
    );
    const exports = await page.evaluate(() => window.melie.call('export.list'));
    assert.equal(exports.items[0].state, 'queued');
    assert.deepEqual((await page.evaluate(() => window.melie.call('app.info'))).config, config);
    await page.getByRole('button', { name: 'Connections', exact: true }).click();
    await page.getByText('Access needed', { exact: true }).waitFor({ timeout: 5000 });
  });
  assert.equal(ciphertext(), saved);
});
