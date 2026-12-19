import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  bridgeStatus,
  browserManifests,
  installBridge,
  refreshInstalledBridge,
} from '../src/nativeBridge';

test('the compiled browser helper targets macOS 13 on Apple silicon', () => {
  const build = execFileSync(
    '/usr/bin/xcrun',
    ['vtool', '-arch', 'arm64', '-show-build', 'native/melie-host'],
    { encoding: 'utf8' },
  );
  assert.match(build, /^\s*platform\s+MACOS\s*$/m);
  assert.match(build, /^\s*minos\s+13\.0(?:\.0)?\s*$/m);
});

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'melie-upgrade-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const directory = join(home, 'Clivo', 'native');
  const bridge = {
    directory,
    bundledHelper: join(home, 'helper'),
    manifests: browserManifests(home),
    extensionId: 'egagnnamdnfambonoafaoidnobgaahal',
    bundlePath: join(home, 'Applications/Melie.app'),
  };
  await writeFile(bridge.bundledHelper, 'before');
  await installBridge(bridge);
  await writeFile(bridge.bundledHelper, 'after!');
  return { bridge, target: join(directory, 'melie-host'), launch: join(directory, 'launch.json') };
}

test('an in-place update refreshes the installed helper once and leaves both browser registrations intact', async (t) => {
  const { bridge, target, launch } = await fixture(t);
  const files = [...bridge.manifests, launch];
  const contents = () => Promise.all(files.map((file) => readFile(file, 'utf8')));
  const before = await contents();
  for (const file of before.slice(0, 2)) {
    const manifest = JSON.parse(file);
    assert.equal(manifest.name, 'com.clivo.capture');
    assert.equal(manifest.path, target);
    assert.deepEqual(manifest.allowed_origins, [`chrome-extension://${bridge.extensionId}/`]);
  }
  const old = await stat(target);
  await refreshInstalledBridge(bridge);
  const updated = await stat(target);
  assert.notEqual(updated.ino, old.ino);
  assert.equal(updated.mode & 0o777, 0o700);
  assert.equal(await readFile(target, 'utf8'), 'after!');
  await refreshInstalledBridge(bridge);
  assert.equal((await stat(target)).ino, updated.ino);
  assert.deepEqual(await contents(), before);
});

test('a Brave registration needs repair when its helper is missing', async (t) => {
  const { bridge, target } = await fixture(t);
  const [chrome, brave] = bridge.manifests;
  await rm(chrome);
  assert.equal(await bridgeStatus(bridge), 'installed');

  await rm(target);
  await refreshInstalledBridge(bridge);
  assert.equal(await bridgeStatus(bridge), 'repair');
  await assert.rejects(readFile(target), { code: 'ENOENT' });
  await rm(brave);
  assert.equal(await bridgeStatus(bridge), 'missing');

  await installBridge(bridge);
  assert.equal(await bridgeStatus(bridge), 'installed');
});

test('a Chrome-only registration must match the extension and point to an executable', async (t) => {
  const { bridge, target } = await fixture(t);
  const [chrome, brave] = bridge.manifests;
  await rm(brave);
  assert.equal(await bridgeStatus(bridge), 'installed');
  assert.equal(await bridgeStatus({ ...bridge, extensionId: 'other' }), 'repair');
  await chmod(target, 0o600);
  assert.equal(await bridgeStatus(bridge), 'repair');
  await chmod(target, 0o700);
  await writeFile(chrome, '{');
  assert.equal(await bridgeStatus(bridge), 'repair');
});

test('only packaged apps require a matching launch configuration', async (t) => {
  const { bridge, launch } = await fixture(t);
  assert.equal(await bridgeStatus({ ...bridge, bundlePath: '/Downloads/Melie.app' }), 'repair');
  await rm(launch);
  assert.equal(await bridgeStatus(bridge), 'repair');
  assert.equal(await bridgeStatus({ ...bridge, bundlePath: undefined }), 'installed');
});

test('a Brave-only legacy host is refreshed without registering Chrome', async (t) => {
  const { bridge, target } = await fixture(t);
  const [chrome, brave] = bridge.manifests;
  await rm(chrome);
  const legacy = join(bridge.directory, 'clivo-host');
  await rename(target, legacy);
  const manifest = JSON.parse(await readFile(brave, 'utf8'));
  await writeFile(brave, JSON.stringify({ ...manifest, path: legacy }));
  await refreshInstalledBridge(bridge);
  assert.equal(await readFile(legacy, 'utf8'), 'after!');
  assert.equal(await bridgeStatus(bridge), 'installed');
  await assert.rejects(readFile(chrome), { code: 'ENOENT' });
});

test('development builds, other app copies and unrecognized registrations cannot claim a bridge', async (t) => {
  const { bridge, target, launch } = await fixture(t);
  await refreshInstalledBridge({ ...bridge, bundlePath: undefined });
  await refreshInstalledBridge({ ...bridge, bundlePath: '/Downloads/Melie.app' });
  await refreshInstalledBridge({ ...bridge, extensionId: 'other' });
  await refreshInstalledBridge({ ...bridge, manifests: [] });
  await writeFile(launch, '{');
  await refreshInstalledBridge(bridge);
  assert.equal(await readFile(target, 'utf8'), 'before');
});

test('a failed copy keeps the working helper and never follows a linked executable', async (t) => {
  const { bridge, target } = await fixture(t);
  await assert.rejects(
    installBridge({ ...bridge, bundledHelper: join(bridge.directory, 'missing') }),
  );
  assert.equal(await readFile(target, 'utf8'), 'before');
  assert.deepEqual((await readdir(bridge.directory)).sort(), ['launch.json', 'melie-host']);
  const other = join(bridge.directory, 'other');
  await rename(target, other);
  await symlink(other, target);
  await refreshInstalledBridge(bridge);
  assert.equal(await readFile(other, 'utf8'), 'before');
  assert.equal(await bridgeStatus(bridge), 'repair');
});
