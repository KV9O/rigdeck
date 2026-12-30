'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const { MODELS } = require('./radio/models');

const DEFAULTS = {
  model: 'ic7700', rigs: {}, call: '',
  host: '', port: 50001, username: '', remember: true,
  rxRate: 16000, txRate: 8000, volume: 0.6, speaker: '', mic: '', useMic: true,
  tciOn: true, tciPort: 50001, tciLan: false, tciTx: false,
  catOn: false, catPort: 2001, catTx: false,      // other programs control the radio as if it were a Kenwood
  cwRead: true, cwAuto: false,  // read Morse in CW mode; match the other station's speed
  capOn: false, capSize: 22, capFun: true, capVoices: true, capSmart: true, capTranslate: false, capCard: false, capWork: 2, capStrict: 0,   // live captions: on, letter size, radio mishaps for swear words
  logSend: true, logHost: '127.0.0.1', logPort: 2237, logWay: 'wsjtx',     // hand each logged contact to a logging program
  logReady: false,                           // the first-time log setup has been answered
  handFreq: 14236000, handMode: 'USB',       // where a radio that is tuned by hand was left
  fdvShow: false, grid: '', fdvNote: '',     // show this station on FreeDV Reporter, with a message
  fdvMap: true,                              // the map opens with RADE and the FreeDV page
  micAuto: true, micGain: 0,                 // microphone level: automatic, or this many dB by hand
  levels: {},                                // the FreeDV signal into each radio, in dB from RADE's own level
  psk: false,                                // report the stations heard to PSK Reporter
  nr: 0, nrStrength: 50,        // AI noise reduction: off, standard, premium
  nrAm: -1,                     // in AM mode: off, voice, broadcast; -1 follows `nr`
  amLevel: 0, amWarmth: 0,      // AM listening: steady volume off, gentle, strong; warmth 0 to 100
  txLimitMin: 3, spaceTalk: false, step: 100,
  updates: true, skipUpdate: '',             // look for a newer version once a day; one the operator does not want to hear about
  greeted: false,                            // the welcome note, with the community links, has been seen
  agreed: '', agreedTo: 1, understood: {}     // when the warnings were accepted, and which wording; `understood` is per radio
};
// The wording of the no-liability notice. Raise it when the notice changes, and everybody is asked once more.
const NOTICE = 3;
const WHEN = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
const cleanDates = (o) => Object.fromEntries(Object.entries(o).filter(([id, d]) => Object.hasOwn(MODELS, id) && WHEN.test(d)));
// Port, speed and sound device are remembered for each radio on its own.
const cleanRigs = (o) => Object.fromEntries(Object.entries(o).filter(([id, r]) => Object.hasOwn(MODELS, id) && r && typeof r === 'object')
  .map(([id, r]) => [id, { path: String(r.path || ''), baud: [4800, 9600, 19200, 38400, 57600, 115200].includes(r.baud) ? r.baud : MODELS[id].baud, from: String(r.from || ''), to: String(r.to || ''), ...(MODELS[id].family === 'plain' ? { keying: ['vox', 'rts', 'dtr'].includes(r.keying) ? r.keying : 'none' } : {}) }]));
const cleanLevels = (o) => Object.fromEntries(Object.entries(o).filter(([id, v]) => Object.hasOwn(MODELS, id) && Number.isFinite(v) && v >= -30 && v <= 5));
// A saved radio: which one, what the operator calls it, and how to reach it.
const str = (v, n) => String(v ?? '').slice(0, n), MAX = 40;
function cleanProfile(p) {
  if (!p || typeof p !== 'object' || !Object.hasOwn(MODELS, p.model)) return null;
  const m = MODELS[p.model], o = { id: typeof p.id === 'string' && /^[\w-]{1,40}$/.test(p.id) ? p.id : randomUUID(), name: str(p.name, 40).trim() || m.name, model: m.id };
  if (m.link === 'usb') Object.assign(o, cleanRigs({ [m.id]: p })[m.id]);
  else Object.assign(o, { host: str(p.host, 200).trim(), port: CHECK.port(p.port) ? p.port : 50001, username: str(p.username, 16), remember: p.remember !== false });
  if (m.family !== 'plain' && p.rxOnly === true) o.rxOnly = true;      // never transmit with this radio
  if (m.link !== 'usb' && o.remember && typeof p.secret === 'string' && p.secret) o.secret = p.secret;
  return o;
}
const CHECK = {
  agreed: (v) => v === '' || WHEN.test(v), agreedTo: (v) => Number.isInteger(v) && v > 0 && v < 1000, understood: (v) => v !== null && !Array.isArray(v),
  call: (v) => /^[A-Z0-9/]{0,12}$/.test(v), grid: (v) => /^([A-R]{2}\d\d([A-X]{2})?)?$/.test(v),
  model: (v) => Object.hasOwn(MODELS, v), rigs: (v) => v !== null && !Array.isArray(v),
  port: (v) => Number.isInteger(v) && v > 0 && v < 65536, tciPort: (v) => Number.isInteger(v) && v > 0 && v < 65536,
  catPort: (v) => Number.isInteger(v) && v > 0 && v < 65536,
  logHost: (v) => /^[A-Za-z0-9.:-]{1,200}$/.test(v), logPort: (v) => Number.isInteger(v) && v > 0 && v < 65536,
  skipUpdate: (v) => /^(\d{1,4}\.\d{1,4}\.\d{1,4})?$/.test(v),
  logWay: (v) => ['wsjtx', 'adif'].includes(v),
  rxRate: (v) => [8000, 16000, 24000, 48000].includes(v), txRate: (v) => [8000, 16000, 24000, 48000].includes(v),
  capWork: (v) => [0, 1, 2].includes(v), capStrict: (v) => [-2, -1, 0, 1, 2].includes(v), capSize: (v) => v >= 14 && v <= 56,
  fdvNote: (v) => v.length <= 120 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v),
  micGain: (v) => v >= -20 && v <= 30, levels: (v) => v !== null && !Array.isArray(v),
  nr: (v) => [0, 1, 2].includes(v), nrAm: (v) => [-1, 0, 1, 2].includes(v), nrStrength: (v) => v >= 0 && v <= 100,
  amLevel: (v) => [0, 1, 2].includes(v), amWarmth: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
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
    this.loadProfiles(mine || old);
    // Transmit from other programs is a per-session decision.
    this.data.tciTx = this.data.catTx = false;
  }
  loadProfiles(from) {
    const ids = new Set();
    if (Array.isArray(from?.profiles)) this.profiles = from.profiles.slice(0, MAX).map(cleanProfile).filter((p) => p && !ids.has(p.id) && ids.add(p.id));
    else {
      // Coming from a version that remembered one setup per radio: each becomes a saved radio.
      const d = this.data, list = Object.entries(d.rigs).filter(([, r]) => r.path).map(([model, r]) => ({ ...r, model }));
      if (d.host) list.unshift({ model: 'ic7700', host: d.host, port: d.port, username: d.username, remember: d.remember, secret: this.secret });
      this.profiles = list.map(cleanProfile).filter(Boolean);
    }
    this.secret = undefined;      // each saved radio has its own password now
    this.chosen = (this.profiles.find((p) => p.id === from?.profile) || this.profiles.find((p) => p.model === this.data.model) || this.profiles[0])?.id || '';
  }
  get profile() { return this.profiles.find((p) => p.id === this.chosen); }
  // Adds a radio, or changes the one with this id. A blank password keeps the saved one.
  saveProfile(form) {
    const old = this.profiles.find((p) => p.id === form.id);
    if (!old && this.profiles.length >= MAX) return null;
    // A saved password belongs to one radio at one address. Never offer it to another.
    const same = old && old.model === form.model && old.host === str(form.host, 200).trim();
    const p = cleanProfile({ ...form, id: old?.id, secret: form.password ? this.seal(form.password) : same ? old.secret : undefined });
    if (!p) return null;
    if (old) this.profiles[this.profiles.indexOf(old)] = p; else this.profiles.push(p);
    this.choose(p.id);
    return p;
  }
  choose(id) {
    const p = this.profiles.find((x) => x.id === id);
    if (!p) return;
    this.chosen = id;
    // The rest of the program reads the radio in use from here.
    const { model, host, port, username, remember } = p;
    this.save(MODELS[model].link === 'usb' ? { model, rigs: { ...this.data.rigs, [model]: p } } : { model, host, port, username, remember });
  }
  removeProfile(id) {
    const i = this.profiles.findIndex((p) => p.id === id);
    if (i < 0) return;
    const [gone] = this.profiles.splice(i, 1);
    if (MODELS[gone.model].link === 'usb') { const { [gone.model]: _, ...rigs } = this.data.rigs; this.data.rigs = rigs; }
    else Object.assign(this.data, { host: '', username: '' });
    if (this.chosen === id) this.chosen = '';
    const next = this.profile || this.profiles[Math.min(i, this.profiles.length - 1)];
    if (next) this.choose(next.id); else this.save({});
  }
  merge(p) {
    for (const k of Object.keys(DEFAULTS)) {
      if (p && k in p && typeof p[k] === typeof DEFAULTS[k] && (!CHECK[k] || CHECK[k](p[k]))) this.data[k] = k === 'rigs' ? cleanRigs(p[k]) : k === 'levels' ? cleanLevels(p[k]) : k === 'understood' ? cleanDates(p[k]) : p[k];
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
      fs.writeFileSync(tmp, JSON.stringify({ ...this.data, profiles: this.profiles, profile: this.chosen }, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e) { this.onProblem?.(`Your settings could not be saved (${e.code || e.message}). They last until you quit.`); }
  }
  // A radio password is kept only if the OS can encrypt it (Keychain / DPAPI).
  seal(text) { return this.safe.isEncryptionAvailable() ? this.safe.encryptString(text).toString('base64') : undefined; }
  getPassword() { const s = this.profile?.secret; try { return s ? this.safe.decryptString(Buffer.from(s, 'base64')) : ''; } catch { return ''; } }
  get accepted() { return !!this.data.agreed && this.data.agreedTo >= NOTICE; }
  forUi() { return { ...this.data, accepted: this.accepted, profile: this.chosen, profiles: this.profiles.map(({ secret, ...p }) => ({ ...p, hasPassword: !!secret })), hasPassword: !!this.profile?.secret }; }
}
module.exports = { Settings, NOTICE, CHECK };
