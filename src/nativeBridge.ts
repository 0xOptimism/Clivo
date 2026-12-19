import { constants } from 'node:fs';
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type BridgeStatus, HOST_NAME } from './shared';

export function browserManifests(home: string) {
  const support = join(home, 'Library/Application Support');
  return ['Google/Chrome', 'BraveSoftware/Brave-Browser'].map((browser) =>
    join(support, browser, 'NativeMessagingHosts', HOST_NAME + '.json'),
  );
}

type Bridge = {
  directory: string;
  bundledHelper: string;
  manifests: string[];
  extensionId: string;
  bundlePath?: string;
};

// A browser can start the installed helper during an upgrade. Never truncate it in place.
async function replaceHelper(source: string, target: string) {
  const staging = await mkdtemp(join(dirname(target), '.bridge-'));
  try {
    const file = join(staging, 'melie-host');
    await copyFile(source, file);
    await chmod(file, 0o700);
    await rename(file, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function installBridge(bridge: Bridge) {
  const { directory, bundledHelper, extensionId, bundlePath } = bridge;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'melie-host');
  await replaceHelper(bundledHelper, path);
  if (bundlePath)
    await writeFile(join(directory, 'launch.json'), JSON.stringify({ bundlePath }), {
      mode: 0o600,
    });
  const manifest = {
    name: HOST_NAME,
    description: 'Melie local capture bridge',
    path,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };
  for (const file of bridge.manifests) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  }
}

async function readConfig(path: string) {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (stat.isFile() && stat.size <= 16384) return JSON.parse(await file.readFile('utf8'));
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
  }
  // An unreadable or malformed registration needs repair, even if it cannot be parsed.
  return null;
}

async function statIfPresent(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function registeredTargets({ directory, manifests, extensionId, bundlePath }: Bridge) {
  const configs = await Promise.all(manifests.map(readConfig));
  const targets: string[] = [];
  const registration = { found: configs.some((config) => config !== undefined), targets };
  if (!registration.found) return registration;
  if (bundlePath) {
    const launch = await readConfig(join(directory, 'launch.json'));
    if (launch?.bundlePath !== bundlePath) return registration;
  }
  if (!(await statIfPresent(directory))?.isDirectory()) return registration;
  const registered = new Set<string>();
  for (const manifest of configs) {
    if (
      manifest?.name === HOST_NAME &&
      manifest.type === 'stdio' &&
      typeof manifest.path === 'string' &&
      Array.isArray(manifest.allowed_origins) &&
      manifest.allowed_origins.length === 1 &&
      manifest.allowed_origins[0] === `chrome-extension://${extensionId}/`
    )
      registered.add(manifest.path);
  }
  // Only inspect fixed, profile-local paths, even if a manifest points elsewhere.
  for (const name of ['melie-host', 'clivo-host']) {
    const target = join(directory, name);
    if (registered.has(target)) targets.push(target);
  }
  return registration;
}

export async function bridgeStatus(bridge: Bridge): Promise<BridgeStatus> {
  const registration = await registeredTargets(bridge).catch(() => null);
  if (!registration) return 'repair';
  if (!registration.found) return 'missing';
  for (const target of registration.targets) {
    try {
      if (!(await lstat(target)).isFile()) continue;
      await access(target, constants.X_OK);
      return 'installed';
    } catch {
      // The other browser may still have a working registration.
    }
  }
  return 'repair';
}

// The pre-migration helper recognizes only the previous bundle ID. Refresh the copy
// already registered for this installation without claiming another app's launch path.
export async function refreshInstalledBridge(bridge: Bridge) {
  const { bundledHelper, bundlePath } = bridge;
  if (!bundlePath) return;
  const { targets } = await registeredTargets(bridge);
  for (const target of targets) {
    const stat = await statIfPresent(target);
    if (!stat?.isFile()) continue;
    const bytes = await readFile(bundledHelper);
    if (stat.size === bytes.length && (await readFile(target)).equals(bytes)) continue;
    await replaceHelper(bundledHelper, target);
  }
}
