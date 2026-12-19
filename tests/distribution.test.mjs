import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { developerID, finishNotarization, waitForAcceptance } from '../scripts/distribute.mjs';
import { signingOptions } from '../scripts/package.mjs';

const fingerprint = 'A'.repeat(40);
const second = 'B'.repeat(40);
const identities = [
  '  1) ' + second + ' "Apple Development: Example (1234567890)"',
  '  2) ' + fingerprint + ' "Developer ID Application: Example (1234567890)"',
  '  3) ' + second + ' "Developer ID Installer: Example (1234567890)"',
].join('\n');

test('only a valid Developer ID Application identity can sign a release', () => {
  assert.equal(developerID(identities), fingerprint);
  assert.throws(() => developerID('0 valid identities found'), /No valid/);
  assert.throws(() => developerID(identities.replace('Application', 'Installer')), /No valid/);
  assert.throws(() => developerID(identities, '-'), /MELIE_SIGN_IDENTITY/);
  assert.throws(() => developerID(identities, second), /MELIE_SIGN_IDENTITY/);
});

test('multiple certificates require an explicit fingerprint, never a partial name', () => {
  const multiple = identities.replace('Installer', 'Application');
  assert.throws(() => developerID(multiple), /MELIE_SIGN_IDENTITY/);
  assert.throws(() => developerID(multiple, 'Example'), /MELIE_SIGN_IDENTITY/);
  assert.equal(developerID(multiple, second.toLowerCase()), second);
});

test('Developer ID signing keeps hardened runtime, timestamps and minimal entitlements', () => {
  const release = signingOptions(fingerprint);
  assert.equal(release.identity, fingerprint);
  assert.equal(release.identityValidation, true);
  assert.equal(release.continueOnError, false);
  assert.equal(release.preEmbedProvisioningProfile, false);
  const ignored = (file) => release.ignore.some((skip) => skip(file));
  assert.equal(ignored('Resources/fr.lproj/locale.pak'), true);
  assert.equal(ignored('Resources/app/native/melie-host'), false);
  assert.equal(ignored('prebuilds/darwin-arm64.node'), false);
  for (const file of [
    'Melie.app',
    'Melie Helper (Renderer).app',
    'melie-host',
    'darwin-arm64.node',
  ]) {
    const options = release.optionsForFile(file);
    assert.equal(options.hardenedRuntime, true);
    assert.equal(options.timestamp, undefined);
    assert.deepEqual(
      options.entitlements,
      file.endsWith('.app') ? ['com.apple.security.cs.allow-jit'] : [],
    );
  }
  const local = signingOptions('-').optionsForFile('Melie.app');
  assert.equal(local.hardenedRuntime, false);
  assert.equal(local.timestamp, 'none');
});

const id = '11111111-2222-3333-4444-555555555555';
test('resuming waits on the original submission without submitting again', () => {
  const calls = [];
  waitForAcceptance(id, (...args) => {
    calls.push(args);
    return { id, status: 'Accepted' };
  });
  assert.deepEqual(calls, [['wait', id, '--timeout', '30m']]);
});

test('only acceptance of the submitted image allows stapling', () => {
  for (const status of ['Invalid', 'Rejected', 'In Progress', undefined]) {
    assert.throws(() => waitForAcceptance(id, () => ({ id, status })), /notarytool log/);
  }
  assert.throws(() => waitForAcceptance('--help', () => assert.fail()), /Invalid Apple/);
  assert.throws(
    () => waitForAcceptance(id, () => ({ id: 'another', status: 'Accepted' })),
    /mismatch/,
  );
  assert.throws(
    () =>
      waitForAcceptance(id, () => {
        throw new Error('timeout');
      }),
    /timeout/,
  );
});
function submission(t) {
  const dir = mkdtempSync(join(tmpdir(), 'melie-notary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const digest = createHash('sha256').update('signed').digest('hex');
  writeFileSync(join(dir, 'pending.dmg'), 'signed');
  writeFileSync(join(dir, 'submission.json'), JSON.stringify({ id, digest }));
  return dir;
}

test('resume refuses a modified image before contacting Apple', async (t) => {
  const dir = submission(t);
  appendFileSync(join(dir, 'pending.dmg'), 'changed');
  await assert.rejects(
    finishNotarization(dir, fingerprint, { request: () => assert.fail(), execute: () => {} }),
    /has changed/,
  );
});

test('a Gatekeeper failure preserves the original and a retry hashes the stapled copy', async (t) => {
  const dir = submission(t);
  let deny = true;
  const calls = [];
  const tools = {
    request: (operation, submissionID) => {
      assert.equal(operation, 'wait');
      return { id: submissionID, status: 'Accepted' };
    },
    execute: (tool, ...args) => {
      calls.push(tool === 'xcrun' ? args[1] : tool);
      if (tool === 'codesign') assert.ok(args.includes(`=certificate leaf = H"${fingerprint}"`));
      if (tool === 'xcrun' && args[1] === 'staple') appendFileSync(args.at(-1), '-ticket');
      if (tool === 'spctl' && deny) throw new Error('Gatekeeper rejected');
    },
  };
  await assert.rejects(finishNotarization(dir, fingerprint, tools), /Gatekeeper rejected/);
  assert.deepEqual(calls, ['codesign', 'staple', 'validate', 'codesign', 'spctl']);
  assert.equal(readFileSync(join(dir, 'pending.dmg'), 'utf8'), 'signed');
  deny = false;
  const final = await finishNotarization(dir, fingerprint, tools);
  assert.equal(readFileSync(final, 'utf8'), 'signed-ticket');
  const expected = createHash('sha256').update('signed-ticket').digest('hex');
  assert.equal(readFileSync(final + '.sha256', 'utf8'), `${expected}  ${basename(final)}\n`);
  assert.equal(existsSync(join(dir, 'stapling.dmg')), false);
  await assert.rejects(finishNotarization(dir, fingerprint, tools), /Already completed/);
});
