const { createHash } = require('node:crypto');
const { key } = require('../extension/manifest.json');

// Chromium encodes the first 128 bits of the public key hash with letters a–p.
module.exports = createHash('sha256')
  .update(Buffer.from(key, 'base64'))
  .digest('hex')
  .slice(0, 32)
  .replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
