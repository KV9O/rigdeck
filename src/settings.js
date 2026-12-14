'use strict';
const fs = require('node:fs');
const path = require('node:path');

const { MODELS } = require('./radio/models');

const DEFAULTS = {
  model: 'ic7700', rigs: {}, call: '',
  host: '', port: 50001, username: '', remember: true,
  rxRate: 16000, txRate: 8000, volume: 0.6, speaker: '', mic: '', useMic: true,
  tciOn: true, tciPort: 50001, tciLan: false, tciTx: false,
  txLimitMin: 3, spaceTalk: false, step: 100,
  agreed: '', understood: {}     // when the warnings were accepted; `understood` is per radio
};
const WHEN = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
const cleanDates = (o) => Object.fromEntries(Object.entries(o).filter(([id, d]) => Object.hasOwn(MODELS, id) && WHEN.test(d)));
// Port, speed and sound device are remembered for each radio on its own.
const cleanRigs = (o) => Object.fromEntries(Object.entries(o).filter(([id, r]) => Object.hasOwn(MODELS, id) && r && typeof r === 'object')
  .map(([id, r]) => [id, { path: String(r.path || ''), baud: [4800, 9600, 19200, 38400, 57600, 115200].includes(r.baud) ? r.baud : MODELS[id].baud, from: String(r.from || ''), to: String(r.to || '') }]));
const CHECK = {
  agreed: (v) => v === '' || WHEN.test(v), understood: (v) => v !== null && !Array.isArray(v),
  call: (v) => /^[A-Z0-9/]{0,12}$/.test(v),
  model: (v) => Object.hasOwn(MODELS, v), rigs: (v) => v !== null && !Array.isArray(v),
  port: (v) => Number.isInteger(v) && v > 0 && v < 65536, tciPort: (v) => Number.isInteger(v) && v > 0 && v < 65536,
  rxRate: (v) => [8000, 16000, 24000, 48000].includes(v), txRate: (v) => [8000, 16000, 24000, 48000].includes(v),
  volume: (v) => v >= 0 && v <= 1, txLimitMin: (v) => v >= 1 && v <= 30
};

class Settings {
  constructor(dir, safe, oldDirs = []) {
    this.file = path.join(dir, 'settings.json');
    this.safe = safe;
    this.data = { ...DEFAULTS };
    const load = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
    const mine = load(this.file), damaged = !mine && fs.existsSync(this.file);
    if (damaged) {
      try { fs.renameSync(this.file, this.file.replace(/json$/, 'damaged.json')); } catch { /* saving will overwrite it */ }
      this.problem = 'Your settings could not be read, so they have been reset. Check them before you transmit.';
    }
    const old = !mine && !damaged && oldDirs.map((d) => load(path.join(d, 'settings.json'))).find(Boolean);
    if (mine) this.merge(mine);
    // Coming from an earlier name of this app: keep its choices. Its saved password was
    // encrypted for that app alone, so it has to be typed once more.
    else if (old) this.merge({ ...old, secret: undefined });
    // Transmit from other programs is a per-session decision.
    this.data.tciTx = false;
  }
  merge(p) {
    for (const k of Object.keys(DEFAULTS)) {
      if (p && k in p && typeof p[k] === typeof DEFAULTS[k] && (!CHECK[k] || CHECK[k](p[k]))) this.data[k] = k === 'rigs' ? cleanRigs(p[k]) : k === 'understood' ? cleanDates(p[k]) : p[k];
    }
    if (p && typeof p.secret === 'string') this.secret = p.secret;
  }
  save(p) {
    this.merge({ ...p, secret: undefined });
    // Write beside it, then swap, so a power cut can't leave half a file. A full
    // or locked disk is worth a message but must not stop the radio from working.
    const tmp = this.file + '.new';
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ ...this.data, secret: this.secret }, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e) { this.onProblem?.(`Your settings could not be saved (${e.code || e.message}). They last until you quit.`); }
  }
  // The radio password is kept only if the OS can encrypt it (Keychain / DPAPI).
  setPassword(text) { this.secret = text && this.safe.isEncryptionAvailable() ? this.safe.encryptString(text).toString('base64') : undefined; }
  getPassword() { try { return this.secret ? this.safe.decryptString(Buffer.from(this.secret, 'base64')) : ''; } catch { return ''; } }
  forUi() { return { ...this.data, hasPassword: !!this.secret }; }
}
module.exports = { Settings };
