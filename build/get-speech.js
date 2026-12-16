'use strict';
// Collects the speech engine for every system the installers are made for. npm only installs the
// one for this computer, so the others are fetched here and checked against package-lock.json.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = path.join(__dirname, '..'), lock = require('../package-lock.json').packages, win = process.platform === 'win32';
for (const [to, name] of [['mac-arm64', 'sherpa-onnx-darwin-arm64'], ['mac-x64', 'sherpa-onnx-darwin-x64'], ['win-x64', 'sherpa-onnx-win-x64']]) {
  const { version, integrity } = lock['node_modules/' + name], dir = path.join(root, 'speech', to), mark = path.join(dir, 'version.txt');
  if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === integrity) continue;
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, execFileSync(win ? 'npm.cmd' : 'npm', ['pack', `${name}@${version}`, '--silent', '--pack-destination', dir], { cwd: root, shell: win }).toString().trim().split('\n').pop());
  if ('sha512-' + createHash('sha512').update(fs.readFileSync(file)).digest('base64') !== integrity) throw new Error(name + ' does not match package-lock.json');
  execFileSync('tar', ['-xzf', path.basename(file), '--strip-components', '1'], { cwd: dir });
  fs.rmSync(file); for (const f of ['README.md', 'index.js', 'package.json']) fs.rmSync(path.join(dir, f), { force: true });
  fs.writeFileSync(mark, integrity); console.log(to, fs.readdirSync(dir).join(' '));
}
