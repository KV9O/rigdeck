'use strict';
// Collects the speech engine for every system the installers are made for. npm only installs the
// one for this computer, so the others are fetched here and checked against package-lock.json.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
// The model that tells voices apart is small enough to come with the app.
const VOICES = ['https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx', 'c4947caf150b8502fdd75bbe4089b971ab1ec42e90ee3ba547faca2cde44d9ee'];
async function voices() {
  const to = path.join(root, 'speech', 'voices.onnx'), sum = (b) => createHash('sha256').update(b).digest('hex');
  if (fs.existsSync(to) && sum(fs.readFileSync(to)) === VOICES[1]) return;
  const r = await fetch(VOICES[0]), b = Buffer.from(await r.arrayBuffer());
  if (!r.ok || sum(b) !== VOICES[1]) throw new Error('The voice model could not be downloaded, or it does not match');
  fs.writeFileSync(to, b); console.log('voices.onnx', b.length);
}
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
voices().catch((e) => { console.error(e.message); process.exit(1); });
