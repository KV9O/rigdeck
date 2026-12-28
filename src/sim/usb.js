'use strict';
// Pretend radios on a pretend USB cable. `Port` stands in for the serial port,
// so everything above it runs exactly as it would with a real radio.
const { EventEmitter } = require('node:events');
const { SimRadio } = require('./icom');
const C = require('../radio/civ');

const RATE = 24000;
const unscale = (t, v) => { for (let i = 1; i < t.length; i++) if (v <= t[i][1] || i === t.length - 1) { const [a, b] = t[i - 1], [d, e] = t[i]; return e === b ? a : a + (v - b) * (d - a) / (e - b); } };

function portFor(radio) {
  return class Port extends EventEmitter {
    constructor(o) { super(); this.opts = o; radio.port = this; }
    open(cb) { setImmediate(() => { this.isOpen = true; radio.plugged(this); cb(null); }); }
    set(lines, cb) { radio.lines = lines; cb?.(null); }
    write(b) { if (this.isOpen) setImmediate(() => radio.hear(Buffer.from(b))); }
    drain(cb) { setImmediate(cb); }
    close(cb) { if (!this.isOpen) return; this.isOpen = false; radio.stop(); this.emit('close'); cb?.(null); }
    say(b) { setImmediate(() => { if (this.isOpen) this.emit('data', Buffer.from(b)); }); }
  };
}
// Sound the sim would have put out on its USB sound device.
function sound(radio, synth) {
  clearInterval(radio.audioTimer);
  const t0 = performance.now(); let done = 0;
  radio.audioTimer = setInterval(() => {
    for (const due = (performance.now() - t0) / 20; done < due; done++) radio.onAudio?.(synth(RATE / 50, RATE));
  }, 10);
}

class SimIcomUsb extends SimRadio {
  constructor(model) {
    super({ model });
    Object.assign(this, { samples: 0, usb: true, reader: new C.FrameReader() });
    this.Port = portFor(this);
  }
  plugged() { sound(this, (n, r) => this.synth(n, r)); this.scopeTimer = setInterval(() => this._sweep(), 90); }
  stop() { clearInterval(this.audioTimer); clearInterval(this.scopeTimer); }
  hear(b) { for (const f of this.reader.push(b)) this._answer(f.to, f.from, f.body); }
  _sendCiv(f) { this.port.say(f); }
}

class SimCat {
  constructor(model) {
    this.model = model;
    this.id = model.ids[0];
    this.vfos = [{ f: 14074000, m: '2' }, { f: 7155000, m: '1' }];
    this.vfo = 0; this.tx = 0; this.split = 0; this.data = 0; this.cw = ''; this.mem = ''; this.log = [];
    this.val = {};
    const init = { PC: model.watts / 2, KS: 22, AG0: 90, AG: 90, RG0: 255, RG: 255, GT0: 4, GC: 2, MG: 50, AC: 0, KP: 30, ML1: 20 };
    for (const c of Object.values(model.cat)) if (!c.ro) this.val[c.cmd] = String(Math.round(init[c.cmd] ?? 0)).padStart(c.len, '0');
    this.band = new SimRadio();        // borrowed for its sound and moving meters
    this.band.samples = 0;
    this.buf = '';
    this.Port = portFor(this);
  }
  get keyed() { return this.tx > 0; }
  plugged() { sound(this, (n, r) => { this.band.reg.ptt.value = this.keyed; this.band.vfo = 0; this.band.vfos[0].m = (this.model.modeCodes[this.vfos[this.vfo].m]?.[0] || '').startsWith('CW') ? 3 : 1; return this.band.synth(n, r); }); }
  stop() { clearInterval(this.audioTimer); }
  hear(b) {
    if (!this.lines?.rts) return;      // these radios wait for RTS
    this.buf += b.toString('latin1');
    for (let i; (i = this.buf.indexOf(';')) >= 0;) {
      const cmd = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
      this.log.push(cmd);
      const r = this.model.family === 'yaesu' ? this._yaesu(cmd) : this._kenwood(cmd);
      if (r === false) this.port.say('?;'); else if (typeof r === 'string') this.port.say(r + ';');
    }
  }
  _cal(which, v) { return Math.max(0, Math.round(unscale(this.model.cal[which], v))); }
  _read(key) {
    const t = performance.now() / 1000, talk = this.keyed ? 0.6 + 0.4 * Math.abs(Math.sin(t * 3)) : 0;
    const w = +this.val.PC * talk;
    return { sMeter: () => this._cal('s', -14 + 18 * Math.sin(t * 0.7) * Math.sin(t * 0.23)), poMeter: () => (this.keyed ? this._cal('po', w) : 0), swrMeter: () => (this.tuneEnd > performance.now() ? this._cal('swr', 1.3 + (this.tuneEnd - performance.now()) / 800) : this.keyed ? this._cal('swr', 1.3) : 0), alcMeter: () => (this.keyed ? this._cal('alc', 60 * talk) : 0),
      compMeter: () => (this.keyed ? this._cal('comp', 5 * talk) : 0), idMeter: () => this._cal('id', this.keyed ? 2 + 16 * talk : 1.2), vdMeter: () => this._cal('vd', 13.7), tempMeter: () => this._cal('temp', this.keyed ? 118 : 101) }[key]();
  }
  _common(c) {
    const f = /^F([AB])(\d*)$/.exec(c);
    if (f) {
      const v = this.vfos[f[1] === 'B' ? 1 : 0];
      if (!f[2]) return c + String(v.f).padStart(this.model.fdigits, '0');
      if (f[2].length !== this.model.fdigits || +f[2] < this.model.fmin || +f[2] > this.model.fmax) return false;
      v.f = +f[2]; return true;
    }
    if (c === 'ID') return 'ID' + this.id;
    for (const [k, p] of Object.entries(this.model.cat)) {
      if (!c.startsWith(p.cmd)) continue;
      const rest = c.slice(p.cmd.length);
      if (!rest) return p.cmd + (p.ro ? String(this._read(k)).padStart(p.len, '0') : this.val[p.cmd]);
      if (p.ro || rest.length !== p.len || !/^\d+$/.test(rest)) return false;
      this.val[p.cmd] = rest;
      if (k === 'tuner' && rest === p.enc(2)) { const ms = this.model.status ? 1600 : 900; this.tuneEnd = performance.now() + ms; setTimeout(() => { this.val[p.cmd] = p.enc(1); }, ms); }
      return true;
    }
    return false;
  }
  _yaesu(c) {
    const m = this.model;
    let r = /^MD([01])(\w?)$/.exec(c);
    if (r) {
      if (r[1] === '1' && !m.modeB) return false;
      const v = this.vfos[+r[1]];
      if (!r[2]) return c + v.m;
      if (!m.modeCodes[r[2]]) return false;
      v.m = r[2]; return true;
    }
    if (c === 'TX') return 'TX' + this.tx;
    if (/^TX[01]$/.test(c)) { this.tx = +c[2]; return true; }
    if (m.status && c === 'RI0') return `RI000${this.tx ? 1 : 0}0${this.tuneEnd > performance.now() ? 1 : 0}00`;
    if (m.vs && c === 'VS') return 'VS' + this.vfo;
    if (m.vs && /^VS[01]$/.test(c)) { this.vfo = +c[2]; return true; }
    if (m.st && c === 'ST') return 'ST' + this.split;
    if (m.st && /^ST[01]$/.test(c)) { this.split = +c[2]; return true; }
    if (!m.st && c === 'FT') return 'FT' + this.split;
    if (!m.st && /^FT[23]$/.test(c)) { this.split = c[2] - 2; return true; }
    if (c === 'SV') { this.vfos.reverse(); return true; }
    if (c === 'AB') { this.vfos[1] = { ...this.vfos[0] }; return true; }
    if (c === 'BA') { this.vfos[0] = { ...this.vfos[1] }; return true; }
    if (c.startsWith('KM1')) { this.mem = c.slice(3); return true; }
    if (c === 'KY6') { this.cw += this.mem; return true; }
    return this._common(c);
  }
  _kenwood(c) {
    const m = this.model, v = this.vfos[this.vfo], o = this.vfos[1 - this.vfo];
    const r = /^OM([01])(\w?)$/.exec(c);
    if (r) { if (!m.om) return false; const w = r[1] === '0' ? v : o; if (!r[2]) return c + w.m; if (!m.modeCodes[r[2]]) return false; w.m = r[2]; return true; }
    if (!m.om && c === 'MD') return 'MD' + v.m;
    if (!m.om && /^MD\d$/.test(c)) { if (!m.modeCodes[c[2]]) return false; v.m = c[2]; this.data = 0; return true; }
    if (!m.om && c === 'DA') return 'DA' + this.data;
    if (!m.om && /^DA[01]$/.test(c)) { this.data = +c[2]; return true; }
    if (m.fr && c === 'FR') return 'FR' + this.vfo;
    if (m.fr && /^FR[01]$/.test(c)) { this.vfo = +c[2]; this.split = 0; return true; }       // the radio drops split here
    if (m.tb ? c === 'TB' : c === 'FT') return c + (m.tb ? this.split : this.split ? 1 - this.vfo : this.vfo);
    if (m.tb ? /^TB[01]$/.test(c) : /^FT[01]$/.test(c)) { this.split = m.tb ? +c[2] : +(+c[2] !== this.vfo); return true; }
    if (c === 'TX' || /^TX[01]$/.test(c)) { this.tx = c === 'TX1' ? 2 : 1; return true; }
    if (c === 'RX') { this.tx = 0; return true; }
    if (c === 'IF') return 'IF' + String(v.f).padStart(11, '0') + '     ' + '+0000' + '00' + '000' + (this.keyed ? 1 : 0) + (m.om ? '2' : v.m) + '0000000';
    if (c === 'RM') { for (const [n, k] of Object.entries(m.rm)) this.port.say(`RM${n}${String(this._read(k)).padStart(4, '0')};`); return true; }
    if (/^RM\d1$/.test(c)) return true;
    if (c === 'KY0') { this.cw += '<stop>'; return true; }
    if (c.startsWith(m.kyPrefix)) { const t = c.slice(3); if (!m.om && t.length !== 24) return false; this.cw += t.trimEnd(); return true; }
    if (c === m.cat.sMeter.cmd) return c + String(this._read(this.keyed ? 'poMeter' : 'sMeter')).padStart(4, '0');
    return this._common(c);
  }
}

// A radio that only gives sound, keyed by a serial line.
class SimPlain {
  constructor() { this.lines = {}; this.band = new SimRadio(); this.band.samples = 0; this.band.vfos[0].m = 1; this.Port = portFor(this); }
  get keyed() { return !!(this.lines.rts || this.lines.dtr); }
  plugged() { sound(this, (n, r) => { this.band.reg.ptt.value = this.keyed; return this.band.synth(n, r); }); }
  stop() { clearInterval(this.audioTimer); }
  hear() {}
}

const simUsb = (model) => (model.family === 'plain' ? new SimPlain() : model.family === 'civ' ? new SimIcomUsb(model) : new SimCat(model));
module.exports = { simUsb };
