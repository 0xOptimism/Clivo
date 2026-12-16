const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const { homedir } = require('node:os');
const { join } = require('node:path');

// Brave looks outside its temporary profile for native hosts on macOS.
// Give each fixture its own registration and force its helper onto the test socket.
function browserFixture(directory, { social = false } = {}) {
  const root = join(__dirname, '..');
  const extension = join(directory, 'extension');
  fs.cpSync(join(root, 'extension'), extension, { recursive: true });
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert(!manifest.host_permissions);
  if (social) {
    manifest.host_permissions = manifest.optional_host_permissions;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  }
  const id = require('../scripts/extension-id.cjs');
  const name = 'com.melie.test_' + randomBytes(12).toString('hex');
  const background = join(extension, 'background.js');
  const script = fs.readFileSync(background, 'utf8');
  assert.equal(
    script.split('com.clivo.capture').length,
    2,
    'Expected one native host in the built extension',
  );
  fs.writeFileSync(background, script.replace('com.clivo.capture', name));
  const launcher = join(directory, 'test-host');
  fs.copyFileSync(join(root, 'native', 'melie-host'), join(directory, 'melie-host'));
  fs.writeFileSync(
    launcher,
    '#!/bin/sh\nexport MELIE_TEST_MODE=1\nexec "${0%/*}/melie-host" "$@"\n',
    { mode: 0o700 },
  );
  const native = {
    name,
    description: 'Melie browser fixture',
    type: 'stdio',
    path: launcher,
    allowed_origins: [`chrome-extension://${id}/`],
  };
  const registrations = [];
  function cleanup() {
    for (const file of registrations) fs.rmSync(file, { force: true });
  }
  const support = join(homedir(), 'Library/Application Support');
  // Depending on its version, Brave uses its own directory or Chrome's fallback.
  try {
    for (const folder of [
      join(support, 'BraveSoftware/Brave-Browser'),
      join(support, 'Google/Chrome'),
      join(directory, 'brave'),
    ]) {
      const hosts = join(folder, 'NativeMessagingHosts');
      fs.mkdirSync(hosts, { recursive: true });
      const file = join(hosts, name + '.json');
      fs.writeFileSync(file, JSON.stringify(native), { mode: 0o600, flag: 'wx' });
      registrations.push(file);
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  return { extension, id, hostName: name, cleanup };
}
module.exports = { browserFixture };
