'use strict';
// A pretend FlexRadio on this computer's own network address, with a pretend SmartSDR already
// connected to it. It speaks the same text commands and packets as the real one, as far as RigDeck uses them.
const net = require('node:net'), dgram = require('node:dgram');
const { SimRadio } = require('./icom');
const { pack, unpack, KIND, RATE, PAIRS } = require('../radio/flex-link');
const { audible } = require('../radio/flex');

const METERS = [['SLC', 0, 'LEVEL', 'dBm'], ['TX-', 8, 'FWDPWR', 'dBm'], ['TX-', 8, 'SWR', 'SWR'], ['TX-', 8, 'ALC', 'dBFS'], ['RAD', 0, '+13.8A', 'Volts'], ['TX-', 4, 'PATEMP', 'degC'], ['SLC', 1, 'LEVEL', 'dBm']];
const HANDLE = 0x5a1c0de7, SDR = 0x2b1c0de7, PAN = 0x40000000, h = (n) => '0x' + n.toString(16).toUpperCase();
const slice = (o) => ({ in_use: 1, client_handle: h(SDR), index_letter: 'A', RF_frequency: '14.236000', mode: 'USB', filter_lo: 100, filter_hi: 2800, pan: h(PAN), rxant: 'ANT1', txant: 'ANT1', tx: 0, active: 0, lock: 0, dax: 0, audio_level: 50, audio_mute: 0, agc_mode: 'med', agc_threshold: 60, squelch: 0, squelch_level: 20, nb: 0, nb_level: 50, nr: 0, nr_level: 50, anf: 0, rit_on: 0, rit_freq: 0, xit_on: 0, xit_freq: 0, ...o });

class SimFlex {
  // `slices` are those open in SmartSDR; `sdr: false` means it is not running; `lazy` joins sound only when the channel is set again; `max` is the widest DAX IQ;
  // `silent` does not report a change back to whoever made it, `stiff` leaves the panadapter where it is, and `recall`
  // is the frequency put back by the radio on the first visit to a band (by MHz); `deafPort` refuses "client udpport".
  constructor({ model, slices = [{}], sdr = true, pan = {}, deafPort = false, program = 'SmartSDR-Win', lazy = false, max = 192000, silent = false, stiff = false, recall = {} } = {}) {
    Object.assign(this, { model, sdr, deafPort, program, lazy, max, silent, stiff, recall, log: [], txAudio: [], cw: '', keyed: false, refuse: '', slices: {}, dead: false });
    if (sdr) slices.forEach((o, i) => { this.slices[i] = slice({ index_letter: 'ABCDEFGH'[i], active: +!i, tx: +!i, ...o }); });
    this.tx = { rfpower: 50, mic_level: 40, speech_processor_enable: 1, vox_enable: 0, vox_level: 30, sb_monitor: 0, mon_gain_sb: 40, speed: 22, pitch: 600, break_in: 1, dax: 0 };
    this.inter = { state: 'READY', reason: '', tx_client_handle: '0x00000000' };
    this.pans = { [PAN]: { client_handle: h(SDR), center: '14.236000', bandwidth: '0.200000', waterfall: '0x42000000', daxiq_channel: 0, ...pan } };
    this.band = new SimRadio(); this.band.samples = 0;       // borrowed for its sound
  }
  async start() {
    this.udp = dgram.createSocket('udp4');
    this.udp.on('message', (b) => { const p = unpack(b); if (p?.kind === KIND.AUDIO) this.txAudio.push({ stream: p.stream, count: p.count, at: performance.now(), data: Buffer.from(p.data) }); });
    this.udp.on('error', () => {});
    await new Promise((r) => this.udp.bind(0, '127.0.0.1', r));
    this.server = net.createServer((c) => this._join(c));
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    // The command port also listens for the small packet that says where to send.
    this.learn = dgram.createSocket('udp4'); this.learn.on('error', () => {}); this.learn.on('message', (b, from) => { this.port ||= from.port; });
    await new Promise((r) => { this.learn.once('error', r); this.learn.bind(this.server.address().port, '127.0.0.1', r); });
    return { host: '127.0.0.1', port: this.server.address().port, vita: this.udp.address().port };
  }
  stop() { clearInterval(this.timer); clearInterval(this.slow); this.sock?.destroy(); this.server?.close(); try { this.learn?.close(); } catch { /* closed */ } try { this.udp?.close(); } catch { /* closed */ } }
  say(t) { if (this.sock && !this.dead) this.sock.write(t + '\n', 'latin1'); }
  status(t) { this.say(`S${HANDLE.toString(16).toUpperCase()}|${t}`); }
  tell(name, o) { this.status(name + ' ' + Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ')); }

  _join(c) {
    this.sock?.destroy(); this.sock = c; this.streams = {}; this.subs = new Set(); this.count = 0; this.port = 0; this.iqAt = 0; this.rate = 48000;
    let text = '';
    c.setEncoding('latin1'); c.on('error', () => {});
    c.on('data', (t) => { text += t; for (let i; (i = text.indexOf('\n')) >= 0;) { const m = /^C(\d+)\|(.*)$/.exec(text.slice(0, i)); text = text.slice(i + 1); if (m) this._do(+m[1], m[2]); } });
    c.on('close', () => { if (this.sock === c) { this._stopTimers(); if (this.byUs) this._unkey(); } });
    this.say('V3.8.19.0'); this.say('H' + HANDLE.toString(16).toUpperCase());
    const t0 = performance.now(); let done = 0, shape = 0;
    this._stopTimers();
    this.timer = setInterval(() => {
      if (this.dead) return;
      const due = (performance.now() - t0) / 1000 * RATE / PAIRS;
      for (; done < due; done++) this._sound();
      this._waves((performance.now() - t0) / 1000);
      if (++shape % 10 === 0) this._meters();
    }, 10);
  }
  _stopTimers() { clearInterval(this.timer); }
  _send(b) { if (this.port) this.udp.send(b, this.port, '127.0.0.1', () => {}); }
  _sound() {
    const id = Object.keys(this.streams).find((k) => this.streams[k].type === 'dax_rx'), mine = id && Object.values(this.slices).find((s) => +s.dax && +s.dax === +this.streams[id].dax_channel), d = Buffer.alloc(PAIRS * 8);
    if (!mine || this.streams[id].idle) return;
    this.band.reg.ptt.value = this.keyed; this.band.vfo = 0; this.band.vfos[0].m = mine?.mode === 'CW' ? 3 : 1;
    const pcm = this.band.synth(PAIRS, RATE), heard = this._filter(mine, pcm);
    for (let i = 0; i < PAIRS; i++) { const v = this.keyed ? 0 : heard[i]; d.writeFloatBE(v, i * 8); d.writeFloatBE(v, i * 8 + 4); }
    this.count++;
    if (!this.drop?.(this.count)) this._send(pack(KIND.AUDIO, +id, this.count, d));
  }
  // A digital filter leaves nothing at all outside its passband.
  _filter(s, pcm) {
    const T = 511, [lo, hi] = audible(s.mode, +s.filter_lo, +s.filter_hi, this.tx.pitch), key = lo + ' ' + hi;
    if (this.fir?.key !== key) {
      const c = (T - 1) / 2, low = (f, i) => (i === c ? 2 * f / RATE : Math.sin(2 * Math.PI * f / RATE * (i - c)) / (Math.PI * (i - c)));
      this.fir = { key, past: this.fir?.past || new Float64Array(T - 1), h: Float64Array.from({ length: T }, (_, i) => (low(hi, i) - low(lo, i)) * (0.42 - 0.5 * Math.cos(2 * Math.PI * i / (T - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (T - 1)))) };
    }
    const { h: taps, past } = this.fir, x = new Float64Array(T - 1 + PAIRS), y = new Float64Array(PAIRS);
    x.set(past); for (let i = 0; i < PAIRS; i++) x[T - 1 + i] = pcm.readInt16LE(i * 2) / 32768;
    for (let i = 0; i < PAIRS; i++) { let v = 0; for (let k = 0; k < T; k++) v += taps[k] * x[i + k]; y[i] = v; }
    this.fir.past = x.slice(PAIRS); return y;
  }
  _meters() {
    if (!this.subs.has('meter')) return;
    const t = performance.now() / 1000, talk = this.keyed ? 0.6 + 0.4 * Math.abs(Math.sin(t * 3)) : 0, watts = this.model.watts * this.tx.rfpower / 100 * talk;
    const v = [(-87 + 18 * Math.sin(t * 0.7) * Math.sin(t * 0.23)) * 128, watts ? (10 * Math.log10(watts) + 30) * 128 : 0, (this.keyed ? 1.3 : 1) * 128, (this.keyed ? -12 + 10 * talk : -150) * 128, 13.8 * 256, 41 * 64, -53 * 128];
    const d = Buffer.alloc(v.length * 4);
    v.forEach((x, i) => { d.writeUInt16BE(i + 1, i * 4); d.writeInt16BE(Math.round(x), i * 4 + 2); });
    this._send(pack(KIND.METER, 0x700, this.count, d));
  }
  // The raw signal of the panadapter, as pairs of numbers.
  _waves(t) {
    const id = Object.keys(this.streams).find((k) => this.streams[k].type === 'dax_iq'), pan = id && Object.values(this.pans).find((p) => +p.daxiq_channel && +p.daxiq_channel === +this.streams[id].daxiq_channel);
    if (!pan) { this.iqAt = t; return; }
    const N = 512, r = this.rate, c = pan.center * 1e6;
    if (t - this.iqAt > 0.1) this.iqAt = t - 0.1;
    for (; this.iqAt < t; this.iqAt += N / r) {
      const d = Buffer.alloc(N * 8), sig = [];
      for (let k = Math.floor((c - r / 2) / 7000); k <= (c + r / 2) / 7000; k++) { const at = k * 7000 + (k * 1597) % 3000 - c; if (k % 3 && Math.abs(at) < r / 2) sig.push([2 * Math.PI * at / r, 32768 * 10 ** ((-52 - (k * 37) % 28 + Math.random() * 4) / 20)]); }
      const n0 = Math.round(this.iqAt * r);
      for (let i = 0; i < N; i++) { let x = (Math.random() - 0.5) * 60, y = (Math.random() - 0.5) * 60; for (const [w, a] of sig) { x += a * Math.cos(w * (n0 + i)); y += a * Math.sin(w * (n0 + i)); } d.writeFloatLE(x, i * 8); d.writeFloatLE(y, i * 8 + 4); }
      this._send(pack(KIND.IQ + Math.log2(r / 24000), +id, this.iqCount = (this.iqCount || 0) + 1, d));
    }
  }
  _interlock(o) { Object.assign(this.inter, o); this.tell('interlock', { ...this.inter, tx_allowed: 1 }); }
  _unkey() { clearTimeout(this.keying); if (this.inter.state !== 'READY') { this.keyed = this.byUs = false; this._interlock({ state: 'READY', reason: '', tx_client_handle: '0x00000000' }); } }

  // A change that RigDeck itself asked for.
  back(name, o) { if (!this.silent) this.tell(name, o); }
  _do(n, text) {
    if (this.dead) return;
    if (text !== 'ping') this.log.push(text);
    const ok = (body = '') => this.say(`R${n}|0|${body}`), no = (code) => this.say(`R${n}|${code}|`), w = text.split(' ');
    const pairs = Object.fromEntries(w.filter((x) => x.includes('=')).map((x) => x.split('=')));
    if (w[0] === 'ping' || w[0] === 'keepalive' || w[0] === 'filt' && !this.slices[w[1]]) return ok();
    if (w[0] === 'client') {
      if (w[1] === 'udpport') { if (this.deafPort) return no('50001000'); this.port = +w[2]; }
      if (w[1] === 'bind') this.bound = pairs.client_id;
      return ok();
    }
    if (w[0] === 'info') return ok(`model="${this.model.watts > 100 ? 'AU-520' : 'FLEX-6600'}",chassis_serial="1234-5678",name="Shack",callsign="N0SIM"`);
    if (w[0] === 'meter') return ok(METERS.flatMap(([src, num, nam, unit], i) => Object.entries({ src, num, nam, unit }).map(([k, v]) => `${i + 1}.${k}=${v}`)).join('#') + '#');
    if (w[0] === 'sub') {
      this.subs.add(w[1]); ok();
      if (w[1] === 'client') { this.status(`client ${h(HANDLE)} connected local_ptt=0 program=RigDeck`); if (this.sdr) this.status(`client ${h(SDR)} connected local_ptt=1 client_id=72E8C7F3-5766-4ADE-9286-EBF2F525C77A program=${this.program} station=DavePC`); }
      if (w[1] === 'slice') for (const [k, s] of Object.entries(this.slices)) this.tell('slice ' + k, s);
      if (w[1] === 'tx') { this.tell('transmit', this.tx); this._interlock({}); }
      if (w[1] === 'pan' && this.sdr) for (const [k, p] of Object.entries(this.pans)) this.tell('display pan ' + h(+k), p);
      if (w[1] === 'atu') this.status('atu status=TUNE_BYPASS atu_enabled=1');
      return;
    }
    if (w[0] === 'slice') return this._sliceCmd(w, pairs, ok, no);
    if (w[0] === 'filt') { const s = this.slices[w[1]]; s.filter_lo = w[2]; s.filter_hi = w[3]; ok(); return this.back('slice ' + w[1], { filter_lo: w[2], filter_hi: w[3] }); }
    if (w[0] === 'dax') return ok();
    if (w[0] === 'stream') {
      if (w[1] === 'remove') { delete this.streams[+w[2]]; return ok(); }
      if (w[1] === 'set') {
        const s = this.streams[+w[2]];
        if (!s) return no('50000059');
        if (+pairs.daxiq_rate > this.max || +pairs.daxiq_rate < 24000) return no('50000016');
        if (pairs.daxiq_rate) this.rate = +pairs.daxiq_rate;
        ok(); if (pairs.tx === '1') this.pickTx(+w[2]);
        return;
      }
      if (this.refuseStream === pairs.type) return no('50000065');
      const id = { dax_rx: 0x04000008, dax_tx: 0x84000001, dax_iq: 0x20000000 }[pairs.type] + (+pairs.dax_channel || +pairs.daxiq_channel || 0); this.streams[id] = pairs; if (this.lazy && pairs.type === 'dax_rx') pairs.idle = 1;
      this.status(`stream ${h(id)} type=${pairs.type} client_handle=${h(HANDLE)}${pairs.type === 'dax_tx' ? ' tx=0' : ''}`);
      return ok(id.toString(16).toUpperCase().padStart(8, '0'));
    }
    if (w[0] === 'transmit' || w[0] === 'cw') {
      const c = w[0] === 'cw' ? { [w[1] === 'wpm' ? 'speed' : w[1]]: w[2] } : Object.fromEntries(Object.entries(pairs).map(([k, v]) => [{ miclevel: 'mic_level', mon: 'sb_monitor' }[k] || k, v]));
      if (Object.keys(c).some((k) => !(k in this.tx))) return no('5000002D');
      Object.assign(this.tx, c); ok(); return this.back('transmit', c);
    }
    if (w[0] === 'cwx') { if (w[1] === 'send') this.cw += /"(.*)"/.exec(text)[1].replace(/\x7f/g, ' '); else this.cw += '<stop>'; return ok(); }
    if (w[0] === 'atu') { ok(); if (w[1] === 'start') { this.status('atu status=TUNE_IN_PROGRESS'); setTimeout(() => this.status('atu status=TUNE_SUCCESSFUL'), 900); } else this.status('atu status=TUNE_BYPASS'); return; }
    if (w[0] === 'display') {
      const p = this.pans[+w[3]];
      if (w[1] !== 'pan' || w[2] !== 'set' || !p) return no('50000015');
      Object.assign(p, pairs); ok(); return this.back('display pan ' + w[3], pairs);
    }
    if (w[0] === 'xmit') {
      if (w[1] === '0') { if (this.deafTo?.()) return; ok(); return this._unkey(); }
      if (this.refuse === 'code') return no('50000043');
      ok();
      if (this.refuse) return this._interlock({ state: 'NOT_READY', reason: this.refuse });
      this._interlock({ state: 'PTT_REQUESTED', reason: '', tx_client_handle: h(SDR) });
      this.byUs = true; this.keying = setTimeout(() => { this.keyed = true; this._interlock({ state: 'TRANSMITTING' }); }, this.keyMs ?? 20);
      return;
    }
    no('50000015');
  }
  // The one transmit stream the radio listens to.
  pickTx(id) { for (const [k, s] of Object.entries(this.streams)) if (s.type === 'dax_tx') { s.tx = +(+k === id); this.status(`stream ${h(+k)} type=dax_tx tx=${s.tx}`); } }
  otherTx() { const id = 0x84000055; this.streams[id] = { type: 'dax_tx' }; this.status(`stream ${h(id)} type=dax_tx client_handle=${h(SDR)} tx=0`); this.pickTx(id); return id; }
  lose() { for (const id of Object.keys(this.streams)) { delete this.streams[id]; this.status(`stream ${h(+id)} removed`); } }
  // What somebody does in SmartSDR itself.
  select(n) { for (const [k, s] of Object.entries(this.slices)) { const on = +(k === String(n)); if (s.active !== on) { s.active = on; this.tell('slice ' + k, { active: on }); } } }
  change(n, o) { Object.assign(this.slices[n], o); this.tell('slice ' + n, o); }
  open(n, o) { this.slices[n] = slice(o); this.tell('slice ' + n, this.slices[n]); }
  close(n) { delete this.slices[n]; this.status(`slice ${n} in_use=0`); }
  quit() { this.status(`client ${h(SDR)} disconnected forced=0`); }
  _sliceCmd(w, pairs, ok, no) {
    const s = this.slices[w[2]];
    if (!s) return no('5000000D');
    if (+s.client_handle !== SDR) return no('50000033');
    let c;
    if (w[1] === 'tune') { if (+w[3] > this.model.fmax / 1e6) return no('5000000C'); 
      if (+s.lock) return no('50000068');
      c = { RF_frequency: w[3] };
      const old = this.recall[Math.floor(+w[3])]; if (old) { delete this.recall[Math.floor(+w[3])]; ok(); s.RF_frequency = old; return this.tell('slice ' + w[2], { RF_frequency: old }); }
      const p = this.pans[+s.pan]; if (p && !this.stiff && pairs.autopan !== '0' && Math.abs(p.center - w[3]) > p.bandwidth / 2) { p.center = w[3]; this.tell('display pan ' + s.pan, { center: w[3] }); }
    }
    else if (w[1] === 'lock' || w[1] === 'unlock') c = { lock: +(w[1] === 'lock') };
    else if (w[1] === 'set') { c = pairs; if (c.tx === '1') for (const [k, o] of Object.entries(this.slices)) if (o !== s && +o.tx) { o.tx = 0; this.back('slice ' + k, { tx: 0 }); } }
    else return no('50000015');
    if (c.dax) for (const x of Object.values(this.streams)) delete x.idle;
    if (c.mode) Object.assign(c, /L$|^LSB/.test(c.mode) ? { filter_lo: -2800, filter_hi: -100 } : c.mode === 'AM' ? { filter_lo: -4000, filter_hi: 4000 } : c.mode === 'CW' ? { filter_lo: -200, filter_hi: 200 } : { filter_lo: 100, filter_hi: 2800 });
    // The passband that comes with a mode is news even then.
    Object.assign(s, c); ok(); if (!this.silent) this.tell('slice ' + w[2], c); else if (c.mode) this.tell('slice ' + w[2], { filter_lo: c.filter_lo, filter_hi: c.filter_hi });
  }
}
module.exports = { SimFlex, SDR, PAN };
