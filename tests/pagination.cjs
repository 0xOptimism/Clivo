const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const project = resolve(__dirname, '..');
const dataDir = mkdtempSync(join(tmpdir(), 'melie-pagination-'));
const packaged = process.argv.includes('--packaged');
execFileSync(
  require('electron'),
  [join(project, 'dist-tests/seed.cjs'), join(dataDir, 'melie.sqlite'), '105', '53'],
  { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
);
let app;
(async () => {
  app = await _electron.launch({
    ...(packaged
      ? {
          executablePath: join(
            project,
            'release/Melie-darwin-arm64/Melie.app/Contents/MacOS/Melie',
          ),
          args: [],
        }
      : { args: [project] }),
    env: { ...process.env, MELIE_DATA_DIR: dataDir },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 40);
  assert.equal(await page.locator('.capture-row h2').first().textContent(), 'Benchmark source 104');
  await page.getByRole('button', { name: 'Load more captures', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 80);
  await page.getByRole('button', { name: 'Load more captures', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 105);
  assert.equal(
    await page.getByRole('button', { name: 'Load more captures', exact: true }).count(),
    0,
  );
  assert.equal(new Set(await page.locator('.capture-row h2').allTextContents()).size, 105);
  await page.locator('.capture-row').first().click();
  await page.getByLabel('Your note', { exact: true }).waitFor();
  assert.equal(
    await page.getByLabel('Your note', { exact: true }).textContent(),
    'A note explaining why this matters. '.repeat(20),
  );
  assert(
    (await page.locator('.reader').innerText()).includes(
      'A source paragraph with useful detail. '.repeat(10),
    ),
  );
  await page.locator('#search').fill('missing');
  await page.locator('#search').fill('Benchmark source 104');
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.capture-row').length === 1 &&
      document.querySelector('.capture-row h2')?.textContent === 'Benchmark source 104',
  );
  // Start another query, then change scope while a request may still be in flight.
  await page.locator('#search').fill('source');
  await page.waitForTimeout(150);
  await page.locator('#search').fill('missing');
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 0);
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.capture-row').count(), 0);
  await page.locator('#search').fill('');
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 40);
  await page.locator('.capture-row').nth(0).click();
  await page.locator('.capture-row').nth(1).click();
  await page.locator('.reader h1').getByText('Benchmark source 103', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Exports', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.export-row').length === 40);
  await page.getByRole('button', { name: 'Load more exports', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.export-row').length === 53);
  assert.equal(
    await page.getByRole('button', { name: 'Load more exports', exact: true }).count(),
    0,
  );
  assert.deepEqual(errors, []);
  mkdirSync(join(project, 'screenshots'), { recursive: true });
  const report = {
    testedAt: new Date().toISOString(),
    packaged,
    isolatedLibrary: true,
    results: [
      '105 captures traversed without omissions or duplicate rows',
      'Full source and note loaded on selection',
      'Rapid search and selection retained the latest requested result',
      '53 export summaries traversed in independent pages',
      'No renderer exceptions',
    ],
    notionLiveDeliveryTested: false,
  };
  writeFileSync(
    join(project, 'screenshots/pagination-report.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
  await app.close();
})().catch(async (error) => {
  console.error(error);
  if (app) await app.close().catch(() => {});
  process.exitCode = 1;
});
