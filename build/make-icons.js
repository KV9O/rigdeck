'use strict';
// Makes icon.icns (Mac) and icon.ico (Windows) from the two drawings.
// The simpler one is for 16 and 24 pixels, where the full tower blurs.
// Run on a Mac after changing a drawing: node build/make-icons.js
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigdeck-icons-')), here = (f) => path.join(__dirname, f);
const sips = (...a) => execFileSync('sips', a, { stdio: 'ignore' });
for (const f of ['icon', 'icon-small']) sips('-s', 'format', 'png', here(`${f}.svg`), '--out', path.join(tmp, `${f}.png`));
const draw = (size, out, type = 'png') => { sips('-s', 'format', type, '-z', size, size, path.join(tmp, size < 32 ? 'icon-small.png' : 'icon.png'), '--out', out); return out; };

const set = path.join(tmp, 'icon.iconset');
fs.mkdirSync(set);
for (const s of [16, 32, 128, 256, 512]) { draw(s, path.join(set, `icon_${s}x${s}.png`)); draw(s * 2, path.join(set, `icon_${s}x${s}@2x.png`)); }
execFileSync('iconutil', ['-c', 'icns', set, '-o', here('icon.icns')]);

const sizes = [16, 24, 32, 48, 64, 128, 256], images = sizes.map((s) => fs.readFileSync(draw(s, path.join(tmp, `${s}.png`))));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  head[e] = head[e + 1] = s % 256; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(images[i].length, e + 8); head.writeUInt32LE(at, e + 12); at += images[i].length;
});
fs.writeFileSync(here('icon.ico'), Buffer.concat([head, ...images]));
fs.rmSync(tmp, { recursive: true });
