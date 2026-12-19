const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const extensionId = require('../scripts/extension-id.cjs');

const packagedBundle =
  process.env.MELIE_TEST_BUNDLE || join(__dirname, '../release/Melie-darwin-arm64/Melie.app');

function testHost({ launchConfig, packaged = false } = {}) {
  const helper = packaged
    ? join(packagedBundle, 'Contents/Resources/app/native/melie-host')
    : join(__dirname, '../native/melie-host');
  const env = { ...process.env, MELIE_TEST_MODE: '1' };
  if (launchConfig) env.MELIE_LAUNCH_CONFIG = launchConfig;
  else delete env.MELIE_LAUNCH_CONFIG;

  return (message, authorized = true) =>
    new Promise((resolve, reject) => {
      const origin = `chrome-extension://${authorized ? extensionId : 'invalid'}/`;
      const child = execFile(
        helper,
        [origin],
        { env, encoding: 'buffer', timeout: 20000 },
        (error, output) => {
          try {
            // The helper can return a framed error and a nonzero exit code.
            if (error && !output.length) throw error;
            assert(output.length >= 4, 'Native host returned no framed response');
            assert.equal(output.readUInt32LE(), output.length - 4, 'Incomplete native response');
            resolve(JSON.parse(output.subarray(4).toString()));
          } catch (e) {
            reject(e);
          }
        },
      );
      const data = Buffer.from(JSON.stringify(message));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(data.length);
      child.stdin.on('error', () => {});
      child.stdin.end(Buffer.concat([header, data]));
    });
}
module.exports = { testHost, packagedBundle };
