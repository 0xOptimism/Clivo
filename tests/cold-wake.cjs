const { testHost, packagedBundle } = require('./native-host.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'),
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'melie-cold-wake-')),
  config = path.join(directory, 'launch.json');
fs.writeFileSync(
  config,
  JSON.stringify({
    bundlePath: packagedBundle,
    testDataDir: path.join(directory, 'library'),
  }),
);
const host = testHost({ launchConfig: config, packaged: true });
let pid;
(async () => {
  assert.equal((await host({ version: 1, operation: 'state', wake: true })).ok, false);
  assert.equal((await host({ version: 1, operation: 'capture', wake: true }, false)).ok, false);
  const id = crypto.randomUUID(),
    token = crypto.randomUUID();
  const payload = {
    id,
    title: 'Cold-start capture fixture',
    url: 'https://x.com/melie_test/status/123459876',
    excerpt: 'Save locally without opening the desktop window.',
    note: '',
    collectionId: null,
    source: {
      kind: 'tweet',
      postId: '123459876',
      author: '@melie_test',
      publishedAt: null,
      community: null,
      contentScope: 'visible',
    },
  };
  const start = performance.now();
  const capture = await host({
    version: 1,
    operation: 'capture',
    payload,
    receiptToken: token,
    wake: true,
  });
  assert.equal(capture.ok, true, capture.error);
  const duration = performance.now() - start;
  const status = await host({ version: 1, operation: 'status' });
  pid = status.data?.testPid;
  assert(Number.isInteger(pid) && pid > 1);
  assert.equal(
    status.data.background,
    true,
    'Cold capture must not create or show a BrowserWindow.',
  );
  const again = await host({
    version: 1,
    operation: 'capture',
    payload: { ...payload, id: crypto.randomUUID() },
    receiptToken: crypto.randomUUID(),
    wake: true,
  });
  assert.equal(again.data.capture.id, capture.data.capture.id);
  assert.equal(again.data.deduplicated, true);
  const edit = await host({
    version: 1,
    operation: 'annotate',
    wake: true,
    payload: {
      receiptId: id,
      token,
      revision: 1,
      note: 'A note added from the browser.',
      collectionId: null,
    },
  });
  assert.equal(edit.ok, true, edit.error);
  assert.equal(edit.data.revision, 2);
  const context = await host({
    version: 1,
    operation: 'context',
    payload: { receiptId: id, token },
  });
  assert.equal(context.ok, true, context.error);
  assert.equal(context.data.note, 'A note added from the browser.');
  assert(!('excerpt' in context.data));
  assert.equal((await host({ version: 1, operation: 'status' })).data.background, true);
  assert.equal((await host({ version: 1, operation: 'open', wake: true })).ok, true);
  assert.equal((await host({ version: 1, operation: 'status' })).data.background, false);
  const report = {
    testedAt: new Date().toISOString(),
    packaged: true,
    isolatedLibrary: true,
    coldCaptureDurationMs: duration,
    results: [
      'Unsupported or unauthorized messages cannot wake Melie',
      'Compiled native helper cold-started the packaged app through NSWorkspace',
      'Capture committed with no BrowserWindow created or shown',
      'Canonical post retry did not duplicate the capture',
      'Receipt-authorized annotation preserved the source while backgrounded',
      'Only explicit Open library showed a window',
    ],
    personalLibraryModified: false,
    notionLiveDeliveryTested: false,
  };
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'screenshots/cold-wake-report.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (!pid) {
      const status = await host({ version: 1, operation: 'status' });
      pid = status.data?.testPid;
    }
    if (Number.isInteger(pid) && pid > 1) process.kill(pid, 'SIGTERM');
  });
