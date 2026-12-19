import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { bundleId, packageMac } from './package.mjs';

const profile = 'melie-notary';
const { version } = JSON.parse(readFileSync('package.json'));
const name = `Melie-${version}-arm64`;
const directory = join('release', name);

function run(command, ...args) {
  execFileSync(command, args, { stdio: 'inherit' });
}

export function developerID(list, fingerprint) {
  const identities = [
    ...list.matchAll(/^\s*\d+\) ([A-Fa-f0-9]{40}) "Developer ID Application: [^"]+"\s*$/gm),
  ].map((match) => match[1].toUpperCase());
  if (!identities.length)
    throw new Error('No valid Developer ID Application identity. See docs/distribution.md.');
  if (fingerprint && identities.includes(fingerprint.toUpperCase()))
    return fingerprint.toUpperCase();
  if (fingerprint || identities.length > 1)
    throw new Error(
      'Set MELIE_SIGN_IDENTITY to the exact SHA-1 fingerprint of a valid Developer ID Application certificate.',
    );
  return identities[0];
}

function notary(...args) {
  return JSON.parse(
    execFileSync(
      'xcrun',
      ['notarytool', ...args, '--keychain-profile', profile, '--output-format', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  );
}

function preflight() {
  for (const tool of ['swiftc', 'notarytool', 'stapler']) execFileSync('xcrun', ['--find', tool]);
  const identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8',
  });
  const identity = developerID(identities, process.env.MELIE_SIGN_IDENTITY);
  console.log(`Checking Keychain profile "${profile}" with Apple…`);
  notary('history');
  console.log('Developer ID and notarization credentials are available.');
  return identity;
}

function verifySignature(file, identity, execute = run) {
  const args = ['--verify', '--strict'];
  if (file.endsWith('.app')) args.push('--deep');
  if (identity !== '-') args.push('-R', `=certificate leaf = H"${identity}"`);
  execute('codesign', ...args, file);
}

function verifyApp(app, identity) {
  const identifier = execFileSync(
    'plutil',
    ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Contents/Info.plist')],
    { encoding: 'utf8' },
  ).trim();
  if (identifier !== bundleId) throw new Error('Unexpected Melie bundle identifier.');

  const resources = join(app, 'Contents/Resources/app');
  const host = join(resources, 'native/melie-host');
  const sqlite = join(resources, 'node_modules/better-sqlite3/prebuilds/darwin-arm64.node');
  verifySignature(app, identity);
  for (const binary of [host, sqlite]) {
    run('lipo', binary, '-verify_arch', 'arm64');
    verifySignature(binary, identity);
  }
}

async function buildImage(target, identity) {
  run(process.execPath, 'scripts/build.mjs');
  const staging = mkdtempSync('release/build-');
  let mounted = false;
  try {
    const app = await packageMac(staging, identity);
    const volume = join(staging, 'volume');
    mkdirSync(volume);
    renameSync(app, join(volume, 'Melie.app'));
    symlinkSync('/Applications', join(volume, 'Applications'));
    const image = join(staging, 'Melie.dmg');
    run(
      'hdiutil',
      'create',
      '-volname',
      'Melie',
      '-srcfolder',
      volume,
      '-fs',
      'HFS+',
      '-format',
      'UDZO',
      image,
    );
    if (identity !== '-') {
      run('codesign', '--sign', identity, '--timestamp', '--identifier', bundleId + '.dmg', image);
      verifySignature(image, identity);
    }
    run('hdiutil', 'verify', '-quiet', image);
    const mount = join(staging, 'mounted');
    mkdirSync(mount);
    run('hdiutil', 'attach', '-quiet', '-readonly', '-nobrowse', '-mountpoint', mount, image);
    mounted = true;
    try {
      if (readlinkSync(join(mount, 'Applications')) !== '/Applications')
        throw new Error('Broken Applications link.');
      verifyApp(join(mount, 'Melie.app'), identity);
    } finally {
      run('hdiutil', 'detach', '-quiet', mount);
      mounted = false;
    }
    renameSync(image, target);
  } finally {
    if (!mounted) rmSync(staging, { recursive: true, force: true });
  }
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export function waitForAcceptance(id, request = notary) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id))
    throw new Error('Invalid Apple submission ID.');
  const result = request('wait', id, '--timeout', '30m');
  if (result.id?.toLowerCase() !== id.toLowerCase())
    throw new Error('Apple submission ID mismatch.');
  if (result.status !== 'Accepted') {
    throw new Error(
      `Submission ${id}: ${result.status}. Inspect with xcrun notarytool log ${id} --keychain-profile ${profile}`,
    );
  }
}

export async function finishNotarization(dir, identity, { request = notary, execute = run } = {}) {
  const final = join(dir, `${name}.dmg`);
  const pending = join(dir, 'pending.dmg');
  const receipt = join(dir, 'submission.json');
  if (existsSync(final)) throw new Error(`Already completed: ${final}`);
  const { id, digest } = JSON.parse(readFileSync(receipt));
  verifySignature(pending, identity, execute);
  if ((await sha256(pending)) !== digest) throw new Error('The submitted disk image has changed.');
  waitForAcceptance(id, request);
  // Keep the submitted bytes intact so a failed staple can be retried without uploading.
  const ticketed = join(dir, 'stapling.dmg');
  copyFileSync(pending, ticketed);
  execute('xcrun', 'stapler', 'staple', ticketed);
  execute('xcrun', 'stapler', 'validate', ticketed);
  verifySignature(ticketed, identity, execute);
  execute(
    'spctl',
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    '--verbose=2',
    ticketed,
  );
  const checksum = await sha256(ticketed);
  writeFileSync(final + '.sha256', `${checksum}  ${name}.dmg\n`);
  renameSync(ticketed, final);
  return final;
}

async function main([mode, ...rest]) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw new Error('Use an Apple silicon Mac with native Node.js.');
  if (rest.length || !['check', 'preview', 'release', 'resume'].includes(mode))
    throw new Error('Expected check, preview, release or resume.');
  if (mode === 'check') return preflight();
  mkdirSync('release', { recursive: true });
  if (mode === 'preview') {
    const preview = join('release', name + '-LOCAL.dmg');
    await buildImage(preview, '-');
    console.log(`Local preview only: ${preview} (ad hoc, not notarized)`);
    return;
  }
  const identity = preflight();
  if (mode === 'release') {
    if (existsSync(directory))
      throw new Error(
        `${directory} already exists. Check its submission before retrying. See docs/distribution.md.`,
      );
    mkdirSync(directory);
    const pending = join(directory, 'pending.dmg');
    const receipt = join(directory, 'submission.json');
    await buildImage(pending, identity);
    const digest = await sha256(pending);
    console.log('Submitting the signed DMG to Apple…');
    const { id } = notary('submit', pending, '--no-wait');
    console.log(`Apple submission: ${id}. If interrupted, run npm run dist:mac:resume.`);
    writeFileSync(receipt, JSON.stringify({ id, digest }) + '\n', { flag: 'wx' });
  }
  const file = await finishNotarization(directory, identity);
  console.log(`Notarized disk image: ${file}\nChecksum: ${file}.sha256`);
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
