import { packager } from '@electron/packager';
import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buildMacIcon } from './icons.mjs';
import metadata from '../package.json' with { type: 'json' };

// The installed native host checks this identifier before launching Melie.
export const bundleId = metadata.macBundleId;
const version = JSON.parse(readFileSync('node_modules/electron/package.json')).version;
const archive = `electron-v${version}-darwin-arm64.zip`;
const cache = join(homedir(), 'Library/Caches/electron');
let electronZipDir;
if (existsSync(cache)) {
  for (const dir of [
    cache,
    ...readdirSync(cache, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(cache, e.name)),
  ]) {
    if (existsSync(join(dir, archive))) {
      electronZipDir = dir;
      break;
    }
  }
}

export function signingOptions(identity) {
  const local = identity === '-';
  return {
    identity,
    identityValidation: !local,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    continueOnError: false,
    // These are sealed as bundle resources. Signing them individually adds hundreds
    // of unnecessary timestamp requests and fragile extended attributes.
    ignore: [(file) => /\.(?:pak|dat|bin|icns|nib|png|webp|woff2)$/i.test(file)],
    // Only the Electron apps run V8. The Swift host and SQLite need no entitlements.
    optionsForFile: (file) => ({
      entitlements: file.endsWith('.app') ? ['com.apple.security.cs.allow-jit'] : [],
      hardenedRuntime: !local,
      // osx-sign passes --timestamp by default for Developer ID.
      ...(local && { timestamp: 'none' }),
    }),
  };
}

export async function packageMac(out, identity) {
  await buildMacIcon();
  const [directory] = await packager({
    dir: '.',
    name: 'Melie',
    platform: 'darwin',
    arch: 'arm64',
    electronVersion: version,
    icon: 'dist/Melie.icns',
    out,
    overwrite: true,
    prune: true,
    asar: false,
    // Release builds use the packager's checksum-verified Electron download.
    electronZipDir: identity === '-' ? electronZipDir : undefined,
    osxSign: signingOptions(identity),
    appBundleId: bundleId,
    appCategoryType: 'public.app-category.productivity',
    afterExtract: [
      ({ buildPath }) => {
        // Keep the license notices with the installed app when copied off the DMG.
        const resources = join(buildPath, 'Electron.app/Contents/Resources');
        renameSync(join(buildPath, 'LICENSE'), join(resources, 'LICENSE.electron.txt'));
        renameSync(
          join(buildPath, 'LICENSES.chromium.html'),
          join(resources, 'LICENSES.chromium.html'),
        );
      },
    ],
    ignore: [
      /^\/(?!(?:dist|extension|native|node_modules)(?:\/|$)|(?:LICENSE|package\.json)$).+/,
      /^\/dist\/(?!(?:renderer(?:\/|$)|(?:main|preload|db-worker)\.cjs$)).+/,
      /^\/dist\/renderer\/(?!(?:brand(?:\/|$)|index\.html$|app\.(?:css|js)$))/,
      /^\/native\/(?!melie-host$).+/,
      /^\/extension\/(?!(?:(?:icons|brand)(?:\/|$)|manifest\.json$|(?:background|social|popup)\.js$|popup\.html$|(?:tokens|fonts|popup)\.css$)).+/,
      // esbuild bundles JS dependencies. Keep their notices and the native SQLite runtime.
      /^\/node_modules\/(?:react|react-dom|scheduler|lucide-react|zod|node-addon-api)\/(?!LICENSE(?:\.\w+)?$|package\.json$)/i,
      /^\/node_modules\/better-sqlite3\/(?!(?:lib|prebuilds)(?:\/|$)|(?:LICENSE|package\.json)$)/,
      /^\/node_modules\/better-sqlite3\/prebuilds\/(?!darwin-arm64\.node$)/,
      /(?:^|\/)(?:\.env(?:\..*)?|[^/]+\.(?:sqlite[^/]*|db|pem|p12|pfx|p8|key|cer|certSigningRequest|mobileprovision|provisionprofile|keychain-db))$/i,
    ],
  });
  return join(directory, 'Melie.app');
}

if (import.meta.main) {
  console.log('Packaged:', await packageMac('release', '-'));
}
