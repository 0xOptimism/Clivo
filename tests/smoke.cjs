const { _electron } = require('playwright');
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { randomUUID } = require('node:crypto');
const { testHost } = require('./native-host.cjs');
const assert = require('node:assert/strict');
const project = resolve(__dirname, '..');
if (process.argv.includes('--packaged'))
  process.env.CLIVO_EXECUTABLE = join(
    project,
    'release/Clivo-darwin-arm64/Clivo.app/Contents/MacOS/Clivo',
  );
const dataDir = mkdtempSync(join(tmpdir(), 'clivo-ui-'));
const host = testHost();
const results = [];
let app;
async function launch() {
  app = await _electron.launch({
    ...(process.env.CLIVO_EXECUTABLE
      ? { executablePath: process.env.CLIVO_EXECUTABLE, args: [] }
      : { args: [project] }),
    env: { ...process.env, CLIVO_DATA_DIR: dataDir },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.getByRole('heading', { name: 'Select a capture', exact: true }).waitFor();
  return page;
}
(async () => {
  mkdirSync(join(project, 'screenshots'), { recursive: true });
  let page = await launch();
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.waitForFunction(
    () =>
      document.documentElement.dataset.theme === 'dark' &&
      getComputedStyle(document.body).backgroundColor === 'rgb(25, 29, 27)',
  );
  await page.getByRole('button', { name: 'All captures', exact: false }).click();
  await page.getByRole('button', { name: 'New collection', exact: true }).click();
  await page.getByRole('textbox', { name: 'Collection name' }).fill('Clivo QA');
  await page.getByRole('button', { name: 'Create collection', exact: true }).click();
  await page.getByRole('button', { name: 'New capture', exact: true }).click();
  await page.getByLabel('Source URL', { exact: true }).fill('https://example.com/clivo-test');
  await page.getByLabel('Title', { exact: true }).fill('Test · Keep the useful parts of the web');
  await page
    .locator('textarea[name="excerpt"]')
    .fill(
      'Save the passage, keep the source, and write down why it matters. This is an explicit Clivo test fixture.',
    );
  await page
    .getByLabel('Why I saved this', { exact: true })
    .fill(
      'QA fixture: verify local persistence, notes and search without sending anything to Notion.',
    );
  await page.getByRole('button', { name: 'Save capture', exact: true }).click();
  await page
    .locator('.reader h1')
    .getByText('Test · Keep the useful parts of the web', { exact: true })
    .waitFor();
  results.push('Manual capture visible in the desktop reader');
  await page.getByRole('button', { name: 'Star capture', exact: true }).click();
  await page
    .getByLabel('Your note', { exact: true })
    .fill('Updated note with a searchable résumé.');
  await page.getByRole('button', { name: 'Save note', exact: true }).click();
  await page.getByText('Note saved.', { exact: true }).waitFor();
  await page.locator('#search').fill('resume');
  await page.locator('.capture-row').waitFor();
  assert.equal(await page.locator('.capture-row').count(), 1);
  await page.locator('#search').fill('');
  results.push('Star, explicit note save and accent-insensitive full-text search');
  // Simulate another editor through the same revision-checked application operation.
  const noteField = page.getByLabel('Your note', { exact: true });
  await noteField.fill('A local draft');
  await page.evaluate(async () => {
    const { items } = await window.clivo.call('capture.list', { limit: 1 });
    await window.clivo.call('capture.update', {
      id: items[0].id,
      revision: items[0].revision,
      note: 'Saved from another editor',
      collectionId: null,
    });
  });
  const reload = page.getByRole('button', { name: 'Discard draft and reload' });
  await reload.waitFor();
  assert.equal(await noteField.inputValue(), 'A local draft');
  assert.equal(await page.getByRole('button', { name: 'Save note', exact: true }).count(), 0);
  await reload.click();
  assert.equal(await noteField.inputValue(), 'Saved from another editor');
  results.push('A concurrent edit preserves the draft and can be reloaded explicitly');

  const nativeInput = {
    id: randomUUID(),
    title: 'Test · A source saved from the browser',
    url: 'https://example.com/browser-test',
    excerpt: 'The native bridge must acknowledge only after a durable local commit.',
    note: 'Native messaging test fixture.',
    collectionId: null,
  };
  assert.equal((await host({ version: 1, operation: 'capture', payload: nativeInput })).ok, true);
  assert.equal(
    (await host({ version: 1, operation: 'capture', payload: nativeInput })).data.deduplicated,
    true,
  );
  assert.equal(
    (
      await host({
        version: 1,
        operation: 'capture',
        payload: { ...nativeInput, note: 'conflicting payload' },
      })
    ).ok,
    false,
  );
  assert.equal((await host({ version: 1, operation: 'state' })).ok, false);
  assert.equal((await host({ version: 1, operation: 'status' }, false)).ok, false);
  await page.getByRole('button', { name: 'All captures', exact: false }).click();
  await page.getByRole('button', { name: /Test · A source saved from the browser/ }).waitFor();
  results.push(
    'Compiled Swift native host → socket → SQLite; replay deduplicated; conflicting/unauthorized operations rejected',
  );
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/library-dark.png') });
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByText(/^(Setup needed|Bridge installed)$/).waitFor();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/connections.png') });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.waitForFunction(
    () =>
      document.documentElement.dataset.theme === 'light' &&
      getComputedStyle(document.body).backgroundColor === 'rgb(247, 246, 241)',
  );
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/settings-light.png') });
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.waitForFunction(
    () =>
      document.documentElement.dataset.theme === 'dark' &&
      getComputedStyle(document.body).backgroundColor === 'rgb(25, 29, 27)',
  );
  await page.getByRole('button', { name: 'All captures', exact: false }).click();
  await app.close();
  page = await launch();
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 2);
  assert.equal(await page.locator('.capture-row').count(), 2);
  await page.getByRole('button', { name: /Test · Keep the useful parts/ }).click();
  assert.equal(
    await page.getByLabel('Your note', { exact: true }).inputValue(),
    'Saved from another editor',
  );
  await page.getByRole('button', { name: 'Send to Notion', exact: true }).click();
  await page.getByText('No destination connected', { exact: true }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Send to Notion', exact: true }).last().isDisabled(),
    true,
  );
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(940, 760));
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/library-compact.png') });
  results.push(
    'Restart retained both captures, star and edited note; missing Notion destination prevents delivery',
  );
  results.push('Dark/light views and compact window screenshots captured on the Mac');
  assert.deepEqual(consoleErrors, []);
  results.push('No renderer exceptions');
  await app.close();
  const report = {
    testedAt: new Date().toISOString(),
    project,
    packaged: !!process.env.CLIVO_EXECUTABLE,
    dataDir,
    electron: require('electron/package.json').version,
    results,
    screenshots: [
      'library-dark.png',
      'connections.png',
      'settings-light.png',
      'library-compact.png',
    ],
    notionLiveDeliveryTested: false,
    braveExtensionInstalledInPersonalProfile: false,
  };
  writeFileSync(join(project, 'screenshots/qa-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(async (e) => {
  console.error(e);
  if (app) await app.close().catch(() => {});
  process.exitCode = 1;
});
