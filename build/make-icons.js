'use strict';
// Makes icon.icns (Mac) and icon.ico (Windows) from the two drawings.
// The simpler one is for 16 and 24 pixels, where the full tower blurs.
// Run on a Mac after changing a drawing: npx electron build/make-icons.js
// Electron draws them, because the Mac's own converter leaves out the glow.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app, BrowserWindow } = require('electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigdeck-icons-')), here = (f) => path.join(__dirname, f);
app.setPath('userData', path.join(tmp, 'user'));

// Both drawings at every size, as PNG.
async function drawAll(sizes) {
  const w = new BrowserWindow({ show: false }), out = {}; await w.loadURL('about:blank');
  for (const s of sizes) {
    const svg = 'data:image/svg+xml;base64,' + fs.readFileSync(here(s < 32 ? 'icon-small.svg' : 'icon.svg')).toString('base64');
    const png = await w.webContents.executeJavaScript(`(async () => { const i = new Image(); i.src = '${svg}'; await i.decode();
      const c = document.createElement('canvas'); c.width = c.height = ${s}; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, ${s}, ${s}); return c.toDataURL('image/png'); })()`);
    out[s] = Buffer.from(png.split(',')[1], 'base64');
  }
  return out;
}

async function make() {
  const pics = await drawAll([16, 24, 32, 48, 64, 128, 256, 512, 1024]);
  const set = path.join(tmp, 'icon.iconset'); fs.mkdirSync(set);
  for (const s of [16, 32, 128, 256, 512]) { fs.writeFileSync(path.join(set, `icon_${s}x${s}.png`), pics[s]); fs.writeFileSync(path.join(set, `icon_${s}x${s}@2x.png`), pics[s * 2]); }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', here('icon.icns')]);

  const sizes = [16, 24, 32, 48, 64, 128, 256], images = sizes.map((s) => pics[s]);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = s % 256; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(images[i].length, e + 8); head.writeUInt32LE(at, e + 12); at += images[i].length;
  });
  fs.writeFileSync(here('icon.ico'), Buffer.concat([head, ...images]));
}

app.whenReady().then(make).then(() => 0, (e) => { console.error(e); return 1; }).then((code) => { fs.rmSync(tmp, { recursive: true, force: true }); app.exit(code); });
