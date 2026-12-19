import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { mkdir, readFile, writeFile, copyFile, cp } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import id from './extension-id.cjs';
import metadata from '../package.json' with { type: 'json' };
await mkdir('dist/renderer', { recursive: true });
await mkdir('dist-tests', { recursive: true });
const nodeBundle = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'better-sqlite3'],
  outExtension: { '.js': '.cjs' },
};
await build({
  ...nodeBundle,
  entryPoints: ['src/main.ts', 'src/db-worker.ts', 'src/preload.ts'],
  outdir: 'dist',
  sourcemap: true,
  define: { MELIE_EXTENSION_ID: JSON.stringify(id) },
});
await build({
  entryPoints: ['src/renderer/App.tsx'],
  outfile: 'dist/renderer/app.js',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  target: 'chrome130',
  external: ['./brand/*'],
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
});
await cp('assets/melie', 'dist/renderer/brand', { recursive: true });
await copyFile('src/renderer/index.html', 'dist/renderer/index.html');
for (const sheet of ['tokens.css', 'fonts.css']) {
  await copyFile(`src/renderer/${sheet}`, `extension/${sheet}`);
}
await cp('assets/melie', 'extension/brand', {
  recursive: true,
  filter: (path) => !path.endsWith('.png'),
});
await build({
  entryPoints: { background: 'src/extension/background.ts', social: 'src/extension/social.ts' },
  outdir: 'extension',
  loader: { '.css': 'text', '.png': 'dataurl' },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome130',
  minify: true,
});
const source = (await readFile('native/Host.swift', 'utf8'))
  .replaceAll('__EXTENSION_ID__', id)
  .replaceAll('__MAC_BUNDLE_ID__', metadata.macBundleId);
await writeFile('dist/Host.swift', source);
execFileSync(
  '/usr/bin/xcrun',
  [
    'swiftc',
    '-target',
    'arm64-apple-macosx13.0',
    '-O',
    '-module-cache-path',
    join(tmpdir(), 'melie-swift-cache'),
    'dist/Host.swift',
    '-o',
    'native/melie-host',
  ],
  {
    stdio: 'inherit',
    // Swift appends these flags after -target, which can override the app's minimum macOS.
    env: { ...process.env, ADDITIONAL_SWIFT_DRIVER_FLAGS: undefined },
  },
);
await build({
  ...nodeBundle,
  entryPoints: ['tests/tests.ts', 'tests/performance.ts', 'tests/seed.ts'],
  outdir: 'dist-tests',
});
console.log('Built desktop, renderer, native bridge and tests. Extension ID: ' + id);
