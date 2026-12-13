'use strict';
// macOS ties its local network permission to the LC_UUID of the main program.
// Every stock Electron app shares one, so permissions get mixed up between them.
// Give this app its own, the same in every version. Runs before signing.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

module.exports = async ({ electronPlatformName, appOutDir, arch, packager }) => {
  if (electronPlatformName !== 'darwin') return;
  const name = packager.appInfo.productFilename;
  const file = path.join(appOutDir, `${name}.app`, 'Contents', 'MacOS', name);
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0xfeedfacf) throw new Error('Expected a 64-bit Mach-O program');
  let at = 32, found = false;
  for (let i = b.readUInt32LE(16); i > 0; i--) {
    if (b.readUInt32LE(at) === 0x1b) {
      const id = createHash('sha256').update(`${packager.appInfo.id} ${arch}`).digest().subarray(0, 16);
      id[6] = (id[6] & 0x0f) | 0x40;
      id[8] = (id[8] & 0x3f) | 0x80;
      id.copy(b, at + 8);
      found = true;
    }
    at += b.readUInt32LE(at + 4);
  }
  if (!found) throw new Error('No LC_UUID in the program');
  fs.writeFileSync(file, b);
};
