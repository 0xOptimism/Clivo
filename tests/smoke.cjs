const { _electron } = require('playwright');
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { randomUUID } = require('node:crypto');
const { testHost, packagedBundle } = require('./native-host.cjs');
const assert = require('node:assert/strict');
const project = resolve(__dirname, '..');
const packaged = process.argv.includes('--packaged');
if (packaged) process.env.MELIE_EXECUTABLE = join(packagedBundle, 'Contents/MacOS/Melie');
const dataDir = mkdtempSync(join(tmpdir(), 'melie-ui-'));
const host = testHost({ packaged });
const results = [];
let app;
async function launch() {
  app = await _electron.launch({
    ...(process.env.MELIE_EXECUTABLE
      ? { executablePath: process.env.MELIE_EXECUTABLE, args: [] }
      : { args: [project] }),
    env: { ...process.env, MELIE_DATA_DIR: dataDir },
  });
  const page = await app.firstWindow();
  assert.equal(await app.evaluate(({ app }) => app.getName()), 'Melie');
  await page.waitForFunction(() => document.title === 'Melie');
  page.setDefaultTimeout(12000);
  await page.getByRole('button', { name: 'New capture', exact: true }).waitFor();
  return page;
}
async function checkWelcome(page) {
  for (const font of ['14px "DM Sans"', 'italic 28px "Newsreader"']) {
    const loaded = await page.evaluate(async (value) => {
      const faces = await document.fonts.load(value);
      return faces.some((face) => face.status === 'loaded');
    }, font);
    assert(loaded, `Missing bundled font: ${font}`);
  }
  for (const selector of ['.title-brand img', '.reader-welcome img']) {
    const image = page.locator(selector);
    await image.waitFor();
    await image.evaluate((img) => img.decode());
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const welcome = page.locator('.reader-welcome');
  await welcome.hover();
  const moving = await welcome.evaluate((element) =>
    element.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running'),
  );
  assert.equal(moving, false, 'Welcome animation ignored reduced motion');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const scene = page.getByRole('button', { name: 'Make the paper moths fly' });
  await scene.waitFor();
  await scene.evaluate((el) => {
    for (const animation of el.getAnimations({ subtree: true })) animation.finish();
  });
  await page.locator('.flight:not(.flying)').waitFor();
  await scene.press('Enter');
  assert(await scene.evaluate((el) => el.getAnimations({ subtree: true }).length > 0));
  await page.emulateMedia({ reducedMotion: null });
}
async function setTheme(page, label) {
  const background = label === 'Dark' ? 'rgb(25, 28, 41)' : 'rgb(255, 252, 245)';
  await page.getByRole('button', { name: label, exact: true }).click();
  await page.waitForFunction(
    ({ theme, color }) =>
      document.documentElement.dataset.theme === theme &&
      getComputedStyle(document.body).backgroundColor === color,
    { theme: label.toLowerCase(), color: background },
  );
  const logo = page.locator('.title-brand img');
  await logo.evaluate((img) => img.decode());
  const asset = label === 'Dark' ? 'melie-night.svg' : 'melie-color.svg';
  assert.equal(await logo.evaluate((img) => img.currentSrc.split('/').pop()), asset);
}
async function checkReader(page, excerpt) {
  const source = page.locator('.source-quote');
  await source.waitFor();
  assert.equal(await source.textContent(), excerpt);
  assert.equal(await source.evaluate((element) => element.isContentEditable), false);
  await source.selectText();
  assert.equal(await page.evaluate(() => window.getSelection().toString()), excerpt);
  await page.evaluate(() => window.getSelection().removeAllRanges());
  const overflow = await page
    .locator('.app-shell, .workspace, .reader, .reader-content, .reader-footer')
    .evaluateAll((elements) =>
      elements.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.className),
    );
  assert.deepEqual(overflow, [], 'Reader layout overflows horizontally');
}
async function replaceNote(page, editor, text) {
  await editor.click();
  await page.keyboard.press('Meta+a');
  await page.keyboard.insertText(text);
}

async function checkNotes(page) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1260, 850));
  await page.locator('.sidebar').getByText('All captures', { exact: true }).click();
  await page.keyboard.press('Meta+Shift+n');
  const dialog = page.getByRole('dialog', { name: 'New note' });
  await dialog.getByLabel('Title', { exact: true }).fill('The garden at dusk');
  assert.equal(await dialog.getByLabel('Source URL').count(), 0);
  const editor = dialog.getByRole('textbox', { name: 'Note body' });
  await page.keyboard.press('Enter');
  assert(await editor.evaluate((el) => el === document.activeElement));
  await page.keyboard.type('# The night shift');
  await editor.locator('h1').getByText('The night shift').waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Watch the ');
  await dialog.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.keyboard.type('hawkmoths');
  await page.keyboard.press('Meta+b');
  await page.keyboard.type(' just after sunset.');
  await editor.locator('strong').getByText('hawkmoths', { exact: true }).waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await dialog.getByRole('listbox').waitFor();
  await page.keyboard.press('ArrowDown');
  await dialog
    .getByRole('listbox')
    .getByRole('option', { name: /Heading 1/, selected: true })
    .waitFor();
  await page.screenshot({
    animations: 'disabled',
    scale: 'css',
    path: join(project, 'screenshots/note-blocks.png'),
  });
  await page.keyboard.press('Escape');
  await dialog.getByRole('listbox').waitFor({ state: 'detached' });
  await page.keyboard.press('Backspace');
  await page.keyboard.type('/h2');
  await dialog
    .getByRole('listbox')
    .getByRole('option', { name: /Heading 2/ })
    .waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Field kit');
  await editor.locator('h2').getByText('Field kit').waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.type('- A pocket notebook');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A red torch');
  assert.equal(await editor.locator('li').count(), 2);
  await page.screenshot({ scale: 'css', path: join(project, 'screenshots/new-note.png') });
  await page.keyboard.press('Meta+s');
  const reader = page.getByLabel('Your note', { exact: true });
  await reader.locator('h1').getByText('The night shift').waitFor();
  assert.equal(await button('Open original').count(), 0);
  await page.getByLabel('Note title').fill('Evening field notes');
  await reader.locator('h2').click();
  await page.getByLabel('Text style').selectOption('h3');
  await reader.locator('h3').getByText('Field kit').waitFor();
  await page.keyboard.press('Meta+s');
  await page.locator('.capture-row').getByText('Evening field notes').waitFor();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'Your note',
  );
  await page.keyboard.press('Meta+z');
  await reader.locator('h2').getByText('Field kit').waitFor();
  await page.keyboard.press('Meta+Shift+z');
  await reader.locator('h3').getByText('Field kit').waitFor();
  await page.getByLabel('Source type').selectOption('note');
  await page.locator('#search').fill('hawkmoths');
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 1);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await setTheme(page, 'Light');
  await page.locator('.sidebar').getByText('All captures', { exact: true }).click();
  await page.locator('.capture-row').getByText('Evening field notes').click();
  await reader.locator('h3').getByText('Field kit').waitFor();
  assert.equal(await reader.locator('strong').innerText(), 'hawkmoths');
  assert.equal(await reader.locator('li').count(), 2);
  await page.mouse.move(0, 0);
  await page.getByText('Loading captures…').waitFor({ state: 'hidden' });
  await page.getByText('Note saved.', { exact: true }).waitFor({ state: 'hidden' });
  await page.screenshot({ scale: 'css', path: join(project, 'screenshots/standalone-note.png') });
  await replaceNote(page, reader, 'a'.repeat(5001));
  await page.getByText(/Remove 1 character/).waitFor();
  assert(await button('Save note').isDisabled());
  await page.keyboard.press('Meta+z');
  await reader.locator('h3').getByText('Field kit').waitFor();
  await button('New note').click();
  await dialog.getByLabel('Note body').click();
  await page.keyboard.type('/h1');
  await dialog
    .getByRole('listbox')
    .getByRole('option', { name: /Heading 1/ })
    .click();
  await page.keyboard.type('Unfinished');
  await dialog.locator('h1').getByText('Unfinished').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Discard this draft?' }).waitFor();
  await button('Keep writing').click();
  assert.equal(await dialog.locator('h1').innerText(), 'Unfinished');
  await button('Cancel').click();
  await button('Discard draft').click();
  await dialog.waitFor({ state: 'detached' });
}

async function checkCapsLockSave(page) {
  // Caps Lock produces an uppercase key without Shift. Leave the Mac's keyboard state alone.
  const capsLockS = { key: 'S', code: 'KeyS', modifierCapsLock: true, shiftKey: false };
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  const body = page.getByLabel('Note body', { exact: true });
  await body.fill('Saved with Command');
  await body.dispatchEvent('keydown', { ...capsLockS, metaKey: true });
  const reader = page.getByLabel('Your note', { exact: true });
  await reader.getByText('Saved with Command', { exact: true }).waitFor();

  await replaceNote(page, reader, 'Updated with Control');
  await reader.dispatchEvent('keydown', { ...capsLockS, ctrlKey: true });
  await page.locator('.capture-row').getByText('Updated with Control', { exact: true }).waitFor();
}

async function checkArchiveDeletion(page) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Delete permanently' });
  const empty = button('Empty archive');
  const remove = button('Delete permanently');
  await page.locator('#search').fill('');
  await page.locator('.sidebar').getByText('Archive', { exact: true }).click();
  await page.locator('.capture-row').getByText('Who visits a flower at midnight?').waitFor();
  assert.equal(await empty.count(), 0);
  await page.getByLabel('Source type').selectOption('all');
  await empty.waitFor();
  await page.locator('#search').fill('midnight');
  assert.equal(await empty.count(), 0);
  await page.locator('.capture-row').getByText('Who visits a flower at midnight?').click();
  const note = page.getByLabel('Your note', { exact: true });
  const saved = await note.innerText();
  await replaceNote(page, note, 'Unsaved draft');
  assert(await remove.isDisabled());
  await replaceNote(page, note, saved);
  await remove.click();
  await dialog.getByText(/Who visits a flower at midnight/).waitFor();
  await page.keyboard.press('Escape');
  await remove.click();
  await confirm.click();
  await page.getByText('No matching captures', { exact: true }).waitFor();
  await page.locator('#search').fill('');
  await page.getByText('Archive is empty', { exact: true }).waitFor();
  await page.evaluate(async () => {
    for (const title of ['First archive', 'Second archive']) {
      const { id } = await window.melie.call('capture.create', {
        id: crypto.randomUUID(),
        title,
        url: 'https://example.org',
      });
      await window.melie.call('capture.flag', { id, field: 'archived', value: true });
    }
  });
  await empty.click();
  await dialog.getByText(/all 2 archived captures/).waitFor();
  await button('Cancel').click();
  await empty.click();
  await dialog.getByText(/all 2 archived captures/).waitFor();
  await confirm.click();
  await page.getByText('Archive is empty', { exact: true }).waitFor();
  assert.equal(await empty.count(), 0);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(await page.evaluate(async () => (await window.melie.call('capture.list')).total), 3);
}
async function checkRelatedCaptures(page) {
  await page.getByRole('button', { name: 'Back to captures', exact: true }).click();
  await page.evaluate(async () => {
    await window.melie.call('capture.create', {
      id: crypto.randomUUID(),
      title: 'The orchard after dark',
      url: 'https://garden.example/orchard',
      excerpt: 'A camera follows moths as they carry pollen between apple blossoms.',
      note: 'Look for nocturnal pollinators closer to home.',
    });
  });
  await page.getByLabel('Source type').selectOption('web');
  await page.locator('#search').fill('orchard');
  await page.locator('.capture-row').getByText('The orchard after dark').click();
  const note = page.getByLabel('Your note', { exact: true });
  await replaceNote(page, note, 'Keep this draft');
  // A new connection can arrive while a different capture is open for editing.
  const target = await page.evaluate(async () => {
    const collectionId = await window.melie.call('collection.create', { name: 'Field reports' });
    return window.melie.call('capture.create', {
      id: crypto.randomUUID(),
      collectionId,
      title: 'Who visits a flower at midnight?',
      url: 'https://fieldnotes.example/midnight',
      excerpt: 'Nocturnal pollinators account for many visits missed by daytime surveys.',
      note: 'Track moths on warm evenings.',
    });
  });
  const summary = page.locator('.related summary');
  await summary.press('Enter');
  const match = page.getByRole('button', { name: /Who visits a flower at midnight/ });
  await match.getByText(/nocturnal pollinators/).waitFor();
  await page.evaluate(() => {
    window.confirm = () => false;
  });
  await match.click();
  assert.equal(await note.innerText(), 'Keep this draft');
  await replaceNote(page, note, 'Look for nocturnal pollinators closer to home.');
  await page.mouse.move(0, 0);
  await note.blur();
  await page
    .locator('.related')
    .screenshot({ path: join(project, 'screenshots/related-captures.png') });
  await match.click();
  await page.locator('.reader h1').getByText('Who visits a flower at midnight?').waitFor();
  const back = page.getByRole('button', { name: 'Back to previous capture' });
  await replaceNote(page, note, 'Keep this second draft');
  await back.click();
  assert.equal(await note.innerText(), 'Keep this second draft');
  await replaceNote(page, note, target.note);
  await page.evaluate(() => {
    delete window.confirm;
  });
  await back.click();
  await page.locator('.reader h1').getByText('The orchard after dark').waitFor();
  await summary.waitFor();
  await page.evaluate(
    (id) => window.melie.call('capture.flag', { id, field: 'archived', value: true }),
    target.id,
  );
  await summary.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Back to captures', exact: true }).click();
  assert.equal(await page.locator('#search').inputValue(), 'orchard');
  assert.equal(await page.getByLabel('Source type').inputValue(), 'web');
  assert.equal(await page.locator('.capture-row').count(), 1);
}
(async () => {
  mkdirSync(join(project, 'screenshots'), { recursive: true });
  let page = await launch();
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  await checkWelcome(page);
  await page.screenshot({
    scale: 'css',
    animations: 'disabled',
    path: join(project, 'screenshots/notes-welcome.png'),
  });
  await page.getByRole('button', { name: 'Write your first note' }).click();
  await page.getByLabel('Note body').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save a link or passage' }).click();
  await page.getByLabel('Source URL', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
  results.push('Bundled fonts and artwork load, and the welcome view respects reduced motion');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await setTheme(page, 'Dark');
  await page.getByRole('button', { name: 'All captures', exact: false }).click();
  await page.getByRole('button', { name: 'New collection', exact: true }).click();
  await page.getByRole('textbox', { name: 'Collection name' }).fill('Melie QA');
  await page.getByRole('button', { name: 'Create collection', exact: true }).click();
  await page.getByRole('heading', { name: 'Melie QA', exact: true }).waitFor();
  await page.getByRole('button', { name: 'New collection', exact: true }).click();
  await page.getByLabel('Collection name').fill('Melie QA');
  await page.getByRole('button', { name: 'Create collection', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('alert')
    .getByText(/already have/)
    .waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('alert').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'New capture', exact: true }).click();
  await page.getByLabel('Source URL', { exact: true }).fill('https://example.com/melie-test');
  await page.getByLabel('Title', { exact: true }).fill('Test · Keep the useful parts of the web');
  const excerpt =
    'Save the passage, keep the source, and write down why it matters. This is an explicit Melie test fixture.';
  await page.locator('textarea[name="excerpt"]').fill(excerpt);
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
  const noteField = page.getByLabel('Your note', { exact: true });
  const editedNote = 'Updated note with a searchable résumé.';
  await replaceNote(page, noteField, editedNote);
  await page.getByRole('button', { name: 'Save note', exact: true }).click();
  await page.getByText('Note saved.', { exact: true }).waitFor();
  assert.equal(await noteField.innerText(), editedNote);
  await checkReader(page, excerpt);
  await page.locator('#search').fill('resume');
  await page.locator('.capture-row').waitFor();
  assert.equal(await page.locator('.capture-row').count(), 1);
  await page.locator('#search').fill('');
  results.push('Star, explicit note save and accent-insensitive full-text search');
  // Simulate another editor through the same revision-checked application operation.
  await replaceNote(page, noteField, 'A local draft');
  await page.evaluate(async () => {
    const { items } = await window.melie.call('capture.list', { limit: 1 });
    await window.melie.call('capture.update', {
      id: items[0].id,
      revision: items[0].revision,
      note: 'Saved from another editor',
      collectionId: null,
    });
  });
  const reload = page.getByRole('button', { name: 'Discard draft and reload' });
  await reload.waitFor();
  assert.equal(await noteField.innerText(), 'A local draft');
  assert.equal(await page.getByRole('button', { name: 'Save note', exact: true }).count(), 0);
  await reload.click();
  assert.equal(await noteField.innerText(), 'Saved from another editor');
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
  for (const operation of ['archive.snapshot', 'archive.delete']) {
    const response = await host({
      version: 1,
      operation,
      payload: { scope: 'one', id: nativeInput.id, revision: 1 },
    });
    assert.equal(response.ok, false);
    assert.match(response.error, /not available to the browser/);
  }
  assert.equal(
    (await host({ version: 1, operation: 'capture.related', payload: { id: nativeInput.id } })).ok,
    false,
  );
  assert.equal((await host({ version: 1, operation: 'status' }, false)).ok, false);
  await page.getByRole('button', { name: 'All captures', exact: false }).click();
  await page.getByRole('button', { name: /Test · A source saved from the browser/ }).waitFor();
  results.push(
    'Compiled Swift native host → socket → SQLite; replay deduplicated; conflicting/unauthorized operations rejected',
  );
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/library-dark.png') });
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByText('Setup needed', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Install local bridge', exact: true }).waitFor();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/connections.png') });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await setTheme(page, 'Light');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/settings-light.png') });
  await setTheme(page, 'Dark');
  await page.getByRole('button', { name: 'All captures', exact: false }).click();
  await app.close();
  page = await launch();
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  await page.waitForFunction(() => document.querySelectorAll('.capture-row').length === 2);
  assert.equal(await page.locator('.capture-row').count(), 2);
  await page.getByRole('button', { name: /Test · Keep the useful parts/ }).click();
  assert.equal(
    await page.getByLabel('Your note', { exact: true }).innerText(),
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
  await page.getByRole('button', { name: 'Back to captures', exact: true }).waitFor();
  await checkReader(page, excerpt);
  results.push(
    'Full and compact readers fit without horizontal scrolling and preserve selectable source text',
  );
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(project, 'screenshots/library-compact.png') });
  results.push(
    'Restart retained both captures, star and edited note; missing Notion destination prevents delivery',
  );
  results.push('Dark/light views and compact window screenshots captured on the Mac');
  await checkRelatedCaptures(page);
  results.push(
    'Related captures refresh during editing, protect drafts and preserve filtered results',
  );
  await checkArchiveDeletion(page);
  results.push(
    'Archive deletion protects drafts and filtered views, supports cancellation and preserves active captures',
  );
  await checkNotes(page);
  results.push(
    'Standalone notes, formatting, slash commands, persistence, search, undo and draft protection',
  );
  await checkCapsLockSave(page);
  results.push('Caps Lock preserves Command+S on creation and Control+S when editing');
  assert.deepEqual(consoleErrors, []);
  results.push('No renderer exceptions');
  await app.close();
  const report = {
    testedAt: new Date().toISOString(),
    project,
    packaged: !!process.env.MELIE_EXECUTABLE,
    dataDir,
    electron: require('electron/package.json').version,
    results,
    screenshots: [
      'library-dark.png',
      'connections.png',
      'settings-light.png',
      'new-note.png',
      'standalone-note.png',
      'note-blocks.png',
      'notes-welcome.png',
      'library-compact.png',
      'related-captures.png',
    ],
    notionLiveDeliveryTested: false,
    braveExtensionInstalledInPersonalProfile: false,
  };
  writeFileSync(join(project, 'screenshots/qa-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(async (e) => {
  console.error(e);
  if (app)
    await app
      .windows()[0]
      ?.screenshot({ scale: 'css', path: join(project, 'screenshots/failed-note.png') })
      .catch(() => {});
  if (app) {
    await app
      .evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.destroy();
      })
      .catch(() => {});
    await app.close().catch(() => {});
  }
  process.exitCode = 1;
});
