'use strict';
// A pretend FlexRadio on this computer's own network address. It speaks the same text
// commands and packets as the real one, as far as RigDeck uses them.
const net = require('node:net'), dgram = require('node:dgram');
const { SimRadio } = require('./icom');
const { pack, unpack, KIND, RATE, PAIRS } = require('../radio/flex-link');

const METERS = [['SLC', 0, 'LEVEL', 'dBm'], ['TX-', 8, 'FWDPWR', 'dBm'], ['TX-', 8, 'SWR', 'SWR'], ['TX-', 8, 'ALC', 'dBFS'], ['RAD', 0, '+13.8A', 'Volts'], ['TX-', 4, 'PATEMP', 'degC']];
const HANDLE = 0x5a1c0de7, PAN = 0x40000000;

class SimFlex {
  constructor({ model, receivers = 2, others = [] } = {}) {
    Object.assign(this, { model, receivers, log: [], txAudio: [], cw: '', keyed: false, refuse: '', slices: {}, dead: false });
    others.forEach((o, i) => { this.slices[i] = { in_use: 1, client_handle: '0x11112222', RF_frequency: '7.100000', mode: 'LSB', dax: 0, tx: 0, ...o }; });
    this.tx = { rfpower: 50, mic_level: 40, speech_processor_enable: 1, vox_enable: 0, vox_level: 30, sb_monitor: 0, mon_gain_sb: 40, speed: 22, pitch: 600, break_in: 1, dax: 0 };
    this.inter = { state: 'READY', reason: '', tx_client_handle: '0x00000000' };
    this.pan = { center: '14.100000', bandwidth: '0.200000', min_dbm: '-135.00', max_dbm: '-40.00', x_pixels: 50, y_pixels: 20 };
    this.band = new SimRadio(); this.band.samples = 0;       // borrowed for its sound
  }
  async start() {
    this.udp = dgram.createSocket('udp4');
    this.udp.on('message', (b) => { const p = unpack(b); if (p?.kind === KIND.AUDIO) this.txAudio.push({ stream: p.stream, count: p.count, at: performance.now(), data: Buffer.from(p.data) }); });
    this.udp.on('error', () => {});
    await new Promise((r) => this.udp.bind(0, '127.0.0.1', r));
    this.server = net.createServer((c) => this._join(c));
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    return { host: '127.0.0.1', port: this.server.address().port, vita: this.udp.address().port };
  }
  stop() { clearInterval(this.timer); clearInterval(this.slow); this.sock?.destroy(); this.server?.close(); try { this.udp?.close(); } catch { /* closed */ } }
  say(t) { if (this.sock && !this.dead) this.sock.write(t + '\n', 'latin1'); }
  status(t) { this.say(`S${HANDLE.toString(16).toUpperCase()}|${t}`); }
  tell(name, o) { this.status(name + ' ' + Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ')); }

  _join(c) {
    this.sock?.destroy(); this.sock = c; this.streams = {}; this.subs = new Set(); this.count = 0; this.port = 0;
    let text = '';
    c.setEncoding('latin1'); c.on('error', () => {});
    c.on('data', (t) => { text += t; for (let i; (i = text.indexOf('\n')) >= 0;) { const m = /^C(\d+)\|(.*)$/.exec(text.slice(0, i)); text = text.slice(i + 1); if (m) this._do(+m[1], m[2]); } });
    c.on('close', () => { if (this.sock === c) { this._stopTimers(); this._unkey(); for (const [n, s] of Object.entries(this.slices)) if (+s.client_handle === HANDLE) delete this.slices[n]; } });
    this.say('V3.8.19.0'); this.say('H' + HANDLE.toString(16).toUpperCase());
    const t0 = performance.now(); let done = 0, shape = 0;
    this._stopTimers();
    this.timer = setInterval(() => {
      if (this.dead) return;
      const due = (performance.now() - t0) / 1000 * RATE / PAIRS;
      for (; done < due; done++) this._sound();
      if (++shape % 8 === 0) this._picture();
      if (shape % 10 === 0) this._meters();
    }, 10);
  }
  _stopTimers() { clearInterval(this.timer); }
  _send(b) { if (this.port) this.udp.send(b, this.port, '127.0.0.1', () => {}); }
  _sound() {
    const id = Object.keys(this.streams).find((k) => this.streams[k] === 'dax_rx');
    if (!id) return;
    const mine = Object.values(this.slices).find((s) => +s.client_handle === HANDLE), d = Buffer.alloc(PAIRS * 8);
    this.band.reg.ptt.value = this.keyed; this.band.vfo = 0; this.band.vfos[0].m = mine?.mode === 'CW' ? 3 : 1;
    const pcm = this.band.synth(PAIRS, RATE);
    for (let i = 0; i < PAIRS; i++) { const v = this.keyed ? 0 : pcm.readInt16LE(i * 2) / 32768; d.writeFloatBE(v, i * 8); d.writeFloatBE(v, i * 8 + 4); }
    this.count++;
    if (!this.drop?.(this.count)) this._send(pack(KIND.AUDIO, +id, this.count, d));
  }
  _meters() {
    if (!this.subs.has('meter')) return;
    const t = performance.now() / 1000, talk = this.keyed ? 0.6 + 0.4 * Math.abs(Math.sin(t * 3)) : 0, watts = this.model.watts * this.tx.rfpower / 100 * talk;
    const v = [(-87 + 18 * Math.sin(t * 0.7) * Math.sin(t * 0.23)) * 128, watts ? (10 * Math.log10(watts) + 30) * 128 : 0, (this.keyed ? 1.3 : 1) * 128, (this.keyed ? -12 + 10 * talk : -150) * 128, 13.8 * 256, 41 * 64];
    const d = Buffer.alloc(v.length * 4);
    v.forEach((x, i) => { d.writeUInt16BE(i + 1, i * 4); d.writeInt16BE(Math.round(x), i * 4 + 2); });
    this._send(pack(KIND.METER, 0x700, this.count, d));
  }
  _picture() {
    if (!this.subs.has('pan')) return;
    const n = +this.pan.x_pixels, tall = +this.pan.y_pixels, hi = +this.pan.max_dbm, lo = +this.pan.min_dbm, c = this.pan.center * 1e6, w = this.pan.bandwidth * 1e6, frame = this.frame = (this.frame || 0) + 1;
    const db = Array.from({ length: n }, (_, i) => { const f = c - w / 2 + (i + 0.5) * w / n; let v = -118 + Math.random() * 5; for (let k = Math.floor(f / 7000) - 1; k < f / 7000 + 1; k++) { const at = k * 7000 + (k * 1597) % 3000; if (k % 3) v = Math.max(v, -72 - (k * 37) % 28 + Math.random() * 6 - Math.abs(f - at) / Math.max(90, w / n) * 9); } return v; });
    // Split in two packets, as the radio does with a wide picture.
    for (let at = 0; at < n; at += 600) {
      const part = db.slice(at, at + 600), d = Buffer.alloc(12 + part.length * 2);
      d.writeUInt16BE(at, 0); d.writeUInt16BE(part.length, 2); d.writeUInt16BE(2, 4); d.writeUInt16BE(n, 6); d.writeUInt32BE(frame, 8);
      part.forEach((v, i) => d.writeUInt16BE(Math.max(0, Math.min(tall, Math.round((hi - v) / (hi - lo) * tall))), 12 + i * 2));
      this._send(pack(KIND.FFT, PAN, frame, d, 3));
    }
  }
  _interlock(o) { Object.assign(this.inter, o); this.tell('interlock', { ...this.inter, tx_allowed: 1 }); }
  _unkey() { clearTimeout(this.keying); if (this.inter.state !== 'READY') { this.keyed = false; this._interlock({ state: 'READY', reason: '', tx_client_handle: '0x00000000' }); } }

  _do(n, text) {
    if (this.dead) return;
    if (text !== 'ping') this.log.push(text);
    const ok = (body = '') => this.say(`R${n}|0|${body}`), no = (code) => this.say(`R${n}|${code}|`), w = text.split(' ');
    const pairs = Object.fromEntries(w.filter((x) => x.includes('=')).map((x) => x.split('=')));
    if (w[0] === 'ping' || w[0] === 'keepalive' || w[0] === 'filt' && !this.slices[w[1]]) return ok();
    if (w[0] === 'client') { if (w[1] === 'udpport') this.port = +w[2]; return ok(w[1] === 'gui' ? (w[2] || '72E8C7F3-5766-4ADE-9286-EBF2F525C77A') + '|OK' : ''); }
    if (w[0] === 'info') return ok(`model="${this.model.watts > 100 ? 'AU-520' : 'FLEX-6600'}",chassis_serial="1234-5678",name="Shack",callsign="N0SIM"`);
    if (w[0] === 'meter') return ok(METERS.flatMap(([src, num, nam, unit], i) => Object.entries({ src, num: src === 'SLC' ? this.mine ?? 0 : num, nam, unit }).map(([k, v]) => `${i + 1}.${k}=${v}`)).join('#') + '#');
    if (w[0] === 'sub') {
      this.subs.add(w[1]); ok();
      if (w[1] === 'slice') for (const [k, s] of Object.entries(this.slices)) this.tell('slice ' + k, s);
      if (w[1] === 'tx') { this.tell('transmit', this.tx); this._interlock({}); }
      if (w[1] === 'pan') this.tell('display pan 0x40000000', this.pan);
      if (w[1] === 'atu') this.status('atu status=TUNE_BYPASS atu_enabled=1');
      return;
    }
    if (w[0] === 'slice') return this._sliceCmd(w, pairs, ok, no);
    if (w[0] === 'filt') { const s = this.slices[w[1]]; s.filter_lo = w[2]; s.filter_hi = w[3]; ok(); return this.tell('slice ' + w[1], { filter_lo: w[2], filter_hi: w[3] }); }
    if (w[0] === 'dax') return ok();
    if (w[0] === 'stream') {
      if (w[1] === 'remove') { delete this.streams[+w[2]]; return ok(); }
      const id = pairs.type === 'dax_rx' ? 0x04000008 : 0x84000001; this.streams[id] = pairs.type;
      return ok(id.toString(16).toUpperCase().padStart(8, '0'));
    }
    if (w[0] === 'transmit' || w[0] === 'cw') {
      const c = w[0] === 'cw' ? { [w[1] === 'wpm' ? 'speed' : w[1]]: w[2] } : Object.fromEntries(Object.entries(pairs).map(([k, v]) => [{ miclevel: 'mic_level', mon: 'sb_monitor' }[k] || k, v]));
      if (Object.keys(c).some((k) => !(k in this.tx))) return no('5000002D');
      Object.assign(this.tx, c); ok(); return this.tell('transmit', c);
    }
    if (w[0] === 'cwx') { if (w[1] === 'send') this.cw += /"(.*)"/.exec(text)[1].replace(/\x7f/g, ' '); else this.cw += '<stop>'; return ok(); }
    if (w[0] === 'atu') { ok(); if (w[1] === 'start') { this.status('atu status=TUNE_IN_PROGRESS'); setTimeout(() => this.status('atu status=TUNE_SUCCESSFUL'), 900); } else this.status('atu status=TUNE_BYPASS'); return; }
    if (w[0] === 'display') {
      if (w[2] === 'create') return ok('0x40000000,0x42000000');
      const c = Object.fromEntries(Object.entries(pairs).map(([k, v]) => [{ xpixels: 'x_pixels', ypixels: 'y_pixels' }[k] || k, v]));
      Object.assign(this.pan, c); ok(); return this.tell('display pan 0x40000000', c);
    }
    if (w[0] === 'xmit') {
      if (w[1] === '0') { if (this.deafTo?.()) return; ok(); return this._unkey(); }
      if (this.refuse === 'code') return no('50000043');
      ok();
      if (this.refuse) return this._interlock({ state: 'NOT_READY', reason: this.refuse });
      this._interlock({ state: 'PTT_REQUESTED', reason: '', tx_client_handle: '0x' + HANDLE.toString(16) });
      this.keying = setTimeout(() => { this.keyed = true; this._interlock({ state: 'TRANSMITTING' }); }, this.keyMs ?? 20);
      return;
    }
    no('50000015');
  }
  _sliceCmd(w, pairs, ok, no) {
    if (w[1] === 'create') {
      if (Object.keys(this.slices).length >= this.receivers) return no('50000003');
      let n = 0; while (this.slices[n]) n++;
      if (this.mine === undefined || !this.slices[this.mine]) this.mine = n;
      this.slices[n] = { in_use: 1, client_handle: '0x' + HANDLE.toString(16).toUpperCase(), index_letter: 'ABCDEFGH'[n], RF_frequency: pairs.freq, mode: pairs.mode, filter_lo: 100, filter_hi: 2800, pan: '0x40000000', rxant: 'ANT1', txant: 'ANT1', tx: 0, active: 1, lock: 0, dax: 0, audio_level: 50, audio_mute: 0, agc_mode: 'med', agc_threshold: 60, squelch: 0, squelch_level: 20, nb: 0, nb_level: 50, nr: 0, nr_level: 50, anf: 0, rit_on: 0, rit_freq: 0, xit_on: 0, xit_freq: 0 };
      this.tell('slice ' + n, this.slices[n]); return ok(String(n));
    }
    const s = this.slices[w[2]];
    if (!s) return no('5000000D');
    if (+s.client_handle !== HANDLE) return no('50000033');
    let c;
    if (w[1] === 'tune') { if (+w[3] > this.model.fmax / 1e6) return no('5000000C'); c = { RF_frequency: w[3] }; }
    else if (w[1] === 'lock' || w[1] === 'unlock') c = { lock: +(w[1] === 'lock') };
    else if (w[1] === 'remove') { delete this.slices[w[2]]; ok(); return this.status(`slice ${w[2]} in_use=0`); }
    else if (w[1] === 'set') { c = pairs; if (c.tx === '1') for (const [k, o] of Object.entries(this.slices)) if (o !== s && +o.tx) { o.tx = 0; this.tell('slice ' + k, { tx: 0 }); } }
    else return no('50000015');
    if (c.mode) Object.assign(c, /L$|^LSB/.test(c.mode) ? { filter_lo: -2800, filter_hi: -100 } : c.mode === 'AM' ? { filter_lo: -4000, filter_hi: 4000 } : c.mode === 'CW' ? { filter_lo: -200, filter_hi: 200 } : { filter_lo: 100, filter_hi: 2800 });
    Object.assign(s, c); ok(); this.tell('slice ' + w[2], c);
  }
}
module.exports = { SimFlex };
