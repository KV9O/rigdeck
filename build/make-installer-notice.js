// Writes LICENSE-INSTALLER.txt, which the Windows installer shows, from NOTICE.txt and LICENSE.
// Run after changing NOTICE.txt: node build/make-installer-notice.js
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
function text() {
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  // The licenses of the other projects would make it far too long for an installer.
  const top = read('NOTICE.txt').split(/\nLICENSE OF /)[0].replace(/at the end of\s+this file/g, 'in\nNOTICE.txt').trimEnd();
  return (top + '\n\n' + '-'.repeat(72) + '\n\n' + read('LICENSE')).replace(/\r?\n/g, '\r\n');
}
if (require.main === module) fs.writeFileSync(path.join(root, 'LICENSE-INSTALLER.txt'), text());
module.exports = { text };
