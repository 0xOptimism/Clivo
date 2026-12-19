import { buildMacIcon } from './icons.mjs';
import metadata from '../package.json' with { type: 'json' };
import { packager } from '@electron/packager';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
await buildMacIcon();
const output = await packager({
  dir: '.',
  name: 'Melie',
  platform: 'darwin',
  arch: 'arm64',
  electronVersion: version,
  icon: 'dist/Melie.icns',
  out: 'release',
  overwrite: true,
  prune: true,
  asar: false,
  electronZipDir,
  // Seal the local bundle without a developer account or a timestamp service.
  osxSign: {
    identity: '-',
    identityValidation: false,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    continueOnError: false,
    // Ad hoc signatures have no Apple team ID for the bundled Electron framework.
    optionsForFile: () => ({ hardenedRuntime: false, timestamp: 'none' }),
  },
  appBundleId: metadata.macBundleId,
  appCategoryType: 'public.app-category.productivity',
  ignore: [
    /^\/(?!(?:dist|extension|native|node_modules)(?:\/|$)|(?:LICENSE|package\.json)$).+/,
    /^\/dist\/(?!(?:renderer(?:\/|$)|(?:main|preload|db-worker)\.cjs$)).+/,
    /^\/native\/(?!melie-host$).+/,
    /^\/extension\/(?!(?:(?:icons|brand)(?:\/|$)|manifest\.json$|(?:background|social|popup)\.js$|popup\.html$|(?:tokens|fonts|popup)\.css$)).+/,
    /(?:^|\/)(?:\.env(?:\..*)?|[^/]+\.(?:sqlite[^/]*|db|pem|p12))$/i,
  ],
});
console.log('Packaged: ' + output.join(', '));
