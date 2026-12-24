'use strict';
const { CODE } = require('../cw/morse');
// A pretend Icom: the IC-7700 on UDP (login, CI-V and audio), or any model on a
// pretend USB cable (see usb.js). Used by the tests and "Try it without a radio". It never touches real hardware.
const dgram = require('node:dgram');
const { encodeCredential } = require('../radio/icom-lan');
const C = require('../radio/civ');
const { MODELS } = require('../radio/models');

// Morse stations for the CW modes: a pitch, a speed and something to say, over and over.
function station(f, wpm, a, text) {
  const u = 1.2 / wpm, on = []; let n = 0;
  for (const c of text) { if (c === ' ') { n += 4; continue; } for (const e of CODE[c]) { const d = e === '-' ? 3 : 1; on.push([n, n + d]); n += d + 1; } n += 2; }
  const keyed = new Uint8Array(n + 60); for (const [x, y] of on) keyed.fill(1, x, y);
  return { f, a, wpm, text, down: (t) => keyed[Math.floor(t / u) % keyed.length] };
}
const STATIONS = [station(600, 22, 0.05, 'CQ CQ CQ DE N0SIM N0SIM K'), station(940, 31, 0.03, 'W0SIM DE K0SIM TNX FER CALL UR RST 579 579 NAME IS SIM BK'), station(1330, 14, 0.02, 'VVV DE W9SIM/B')];

class SimRadio {
  constructor({ user = 'demo', password = 'demo7700', drop = 0, host = '127.0.0.1', busy = false, model = MODELS.ic7700 } = {}) {
    Object.assign(this, { user, password, drop, host, busy, model, addr: model.civ });
    this.vfo = 0;
    this.vfos = [{ f: 14074000, m: 1, fil: 1, data: 1 }, { f: 7155000, m: 0, fil: 2, data: 0 }];
    if (model.fmin > 1e8) { this.vfos[0].f = 144174000; this.vfos[1].f = 432100000; }
    this.reg = {};
    this.txFrames = [];
    this.log = [];
    this.cw = '';
    const init = { afGain: 90, rfGain: 255, squelch: 0, nrLevel: 80, pbtIn: 128, pbtOut: 128, cwPitch: 128, rfPower: 128, micGain: 110, keySpeed: 97, notchPos: 128, compLevel: 80, breakDelay: 60, nbLevel: 100, digiSelPos: 128, drive: 128, moniGain: 60, voxGain: 100, antiVox: 100, apfPos: 128, agc: 2, filterWidth: 28, lanModLevel: 128, modOff: 0, modData1: 1, maxRxRate: 2, maxTxRate: 0, netTxAudio: true, roofing: 2, txWidth: 1 };
    for (const [k, [cmd, codec]] of Object.entries(model.params)) this.reg[k] = { cmd, codec, value: init[k] ?? 0 };
    this.ant = [0, 0];
    this.phase = 0;
    this.lost = 0;
  }

  async start() {
    this.ctl = await this._stream((s, m) => this._control(s, m));
    this.civ = await this._stream((s, m) => this._civ(s, m));
    this.audio = await this._stream((s, m) => { if (m.length > 0x18) this.txFrames.push(Buffer.from(m.subarray(0x18))); });
    this.t0 = performance.now();
    this.samples = 0;
    this.timer = setInterval(() => this._makeAudio(), 10);
    if (this.model.scope) this.scopeTimer = setInterval(() => this._sweep(), 90);
    return this.ctl.port;
  }
  stop() { clearInterval(this.timer); clearInterval(this.scopeTimer); for (const s of [this.ctl, this.civ, this.audio]) { clearInterval(s.idle); try { s.sock.close(); } catch { /* closed */ } } }
  get keyed() { return !!this.reg.ptt.value; }

  async _stream(handler) {
    const sock = dgram.createSocket('udp4');
    const s = { sock, seq: 1, sent: new Map(), seen: new Set(), id: 0, peer: null };
    await new Promise((r) => sock.bind(0, this.host, r));
    s.port = sock.address().port;
    s.id = (0x77000000 + s.port) >>> 0;
    sock.on('message', (m, from) => {
      if (this.drop && Math.random() < this.drop) { this.lost++; return; }
      if (m.length < 16) return;      // a stray from another program, not one of ours
      const type = m.readUInt16LE(4), seq = m.readUInt16LE(6);
      if (type === 3) {
        Object.assign(s, { peer: from, peerId: m.readUInt32LE(8), seq: 1, hi: null });
        s.sent.clear(); s.seen.clear();
        clearInterval(s.idle);
        s.idle = setInterval(() => this._tracked(s, this._hdr(s, 16, 0)), 100);
        this._raw(s, this._hdr(s, 16, 4));
      } else if (!s.peer) { /* not talking to anyone */ }
      else if (type === 6) this._raw(s, this._hdr(s, 16, 6, 1));
      else if (type === 7 && m[16] === 0) { const r = Buffer.from(m); r[16] = 1; r.writeUInt32LE(s.id, 8); r.writeUInt32LE(s.peerId, 12); this._raw(s, r); }
      else if (type === 1) {
        const want = m.length === 16 ? [seq] : [...new Set(Array.from({ length: (m.length - 16) / 2 }, (_, i) => m.readUInt16LE(16 + i * 2)))];
        for (const w of want) if (s.sent.has(w)) this._raw(s, s.sent.get(w));
      } else if (type === 5) { this.log.push('bye'); clearInterval(s.idle); s.peer = null; }
      else if (type === 0) {
        if (s.seen.has(seq)) return;
        const ahead = s.hi == null || ((seq - s.hi) & 0xffff) < 0x8000;
        if (s.hi != null && ahead) for (let i = (s.hi + 1) & 0xffff, n = 0; i !== seq && n < 50; i = (i + 1) & 0xffff, n++) if (!s.seen.has(i)) this._raw(s, this._hdr(s, 16, 1, i));
        if (ahead) s.hi = seq;
        s.seen.add(seq);
        if (m.length > 16) handler(s, m);
      }
    });
    return s;
  }
  _hdr(s, len, type, seq = 0) {
    const b = Buffer.alloc(len);
    b.writeUInt32LE(len, 0); b.writeUInt16LE(type, 4); b.writeUInt16LE(seq, 6); b.writeUInt32LE(s.id, 8); b.writeUInt32LE(s.peerId || 0, 12);
    return b;
  }
  _raw(s, b) {
    if (this.drop && Math.random() < this.drop) { this.lost++; return; }
    if (s.peer) s.sock.send(b, s.peer.port, s.peer.address, () => {});
  }
  _tracked(s, b) {
    if (!s.peer) return;
    b.writeUInt16LE(s.seq, 6); s.sent.set(s.seq, b);
    if (s.sent.size > 500) s.sent.delete(s.sent.keys().next().value);
    s.seq = (s.seq + 1) & 0xffff;
    this._raw(s, b);
  }

  _control(s, m) {
    const reply = (len) => { const b = this._hdr(s, len, 0); b.writeUInt32BE(len - 16, 0x10); b[0x14] = 2; b[0x15] = m[0x15]; m.copy(b, 0x16, 0x16, 0x18); m.copy(b, 0x1a, 0x1a, 0x20); return b; };
    if (m.length === 0x80) {
      const good = m.subarray(0x40, 0x50).equals(encodeCredential(this.user)) && m.subarray(0x50, 0x60).equals(encodeCredential(this.password));
      const b = reply(0x60);
      if (good) b.writeUInt32LE(0xbeef1234, 0x1c); else b.writeUInt32LE(0xfeffffff, 0x30);
      b.write('FTTH', 0x40);
      this._tracked(s, b);
    } else if (m.length === 0x40) {
      this._tracked(s, reply(0x40));
      if (m[0x15] === 1) this.log.push('token removed');
      if (m[0x15] !== 2) return;
      const cap = this._hdr(s, 0x42 + 0x66, 0);
      cap.writeUInt16BE(1, 0x40);
      const r = cap.subarray(0x42);
      r.writeUInt16LE(0x8010, 7); Buffer.from([0, 0x90, 0xc7, 1, 2, 3]).copy(r, 10);
      r.write(this.model.name.split(' by ')[0], 0x10); r.write('ICOM_VAUDIO', 0x30); r[0x52] = this.addr; r.writeUInt16LE(0x8b01, 0x53); r.writeUInt16LE(0x8b01, 0x55);
      this._tracked(s, cap);
      const ci = this._hdr(s, 0x90, 0);
      ci.writeUInt16LE(0x8010, 0x27); r.copy(ci, 0x2a, 10, 16); ci.write(this.model.name.split(' by ')[0], 0x40);
      if (this.busy) { ci.writeUInt32LE(1, 0x60); ci.write('SHACK-PC', 0x64); Buffer.from([192, 168, 1, 50]).copy(ci, 0x84); }
      this._tracked(s, ci);
    } else if (m.length === 0x90) {
      this.rates = { rx: m.readUInt32BE(0x74), tx: m.readUInt32BE(0x78) };
      const b = reply(0x50);
      if (this.rates.rx > 16000 || this.rates.tx > 8000) b.writeUInt32LE(0xffffffff, 0x30);
      else { b.writeUInt16BE(this.civ.port, 0x42); b.writeUInt16BE(this.audio.port, 0x46); }
      this._tracked(s, b);
    }
  }

  _civ(s, m) {
    if (m.length === 0x16) { this.open = m[0x15] === 4; this.log.push(this.open ? 'open' : 'close'); return; }
    if (!this.open || m[0x10] !== 0xc1) return;
    const f = m.subarray(0x15), from = f[3], b = f.subarray(4, f.length - 1);
    this._answer(f[2], from, b);
  }
  _answer(to, from, b) {
    if (to !== this.addr) return;
    const out = this._exec(b);
    this._sendCiv(C.frame(from, this.addr, out === true ? [0xfb] : out === false ? [0xfa] : out));
  }
  _sendCiv(f) {
    const b = this._hdr(this.civ, 0x15 + f.length, 0);
    b[0x10] = 0xc1; b.writeUInt16LE(f.length, 0x11); f.copy(b, 0x15);
    this._tracked(this.civ, b);
  }
  // The operator turning the knob on the front panel.
  turnDial(hz) { this.vfos[this.vfo].f = hz; this._sendCiv(C.frame(0x00, this.addr, [0x00, ...C.encodeFreq(hz)])); }

  _exec(b) {
    const v = this.vfos[this.vfo];
    switch (b[0]) {
      case 0x03: return [0x03, ...C.encodeFreq(v.f)];
      case 0x04: return [0x04, v.m, v.fil];
      case 0x05: { const f = C.decodeFreq(b.subarray(1)); if (f < this.model.fmin || f > this.model.fmax) return false; v.f = f; return true; }
      case 0x06: if (!(b[1] in C.MODE_NAMES)) return false; v.m = b[1]; if (b[2]) v.fil = b[2]; if (![0, 1, 2, 5].includes(v.m)) v.data = 0; return true;
      case 0x07:
        if ((b[1] & 0xf0) === (this.model.dual ? 0xd0 : 0) && (b[1] & 15) <= 1) this.vfo = b[1] & 15;
        else if (b[1] === (this.model.dual ? 0xb1 : 0xa0)) this.vfos[1 - this.vfo] = { ...v };
        else if (b[1] === 0xb0) this.vfos.reverse();
        else return false;
        return true;
      case 0x12: if (b.length > 1) { this.ant = [b[1], b[2] || 0]; return true; } return [0x12, ...this.ant];
      case 0x17: this.cw += b[1] === 0xff ? '<stop>' : b.subarray(1).toString('latin1'); return true;
      case 0x18: return true;
      case 0x25: case 0x26: {
        if (this.model.x25 === false || b[1] > 1) return false;
        const o = this.vfos[b[1] ? 1 - this.vfo : this.vfo];
        if (b[0] === 0x25) { if (b.length === 2) return [0x25, b[1], ...C.encodeFreq(o.f)]; o.f = C.decodeFreq(b.subarray(2)); return true; }
        if (b.length === 2) return [0x26, b[1], o.m, o.data, o.fil];
        o.m = b[2]; o.data = b[3]; if (b[4]) o.fil = b[4]; return true;
      }
      case 0x27:
        if (!this.model.scope) return false;
        if (b[1] === 0x10 || b[1] === 0x11) { if (b.length < 3) return false; this['scope' + b[1]] = b[2]; return true; }
        if (b[1] === 0x14) return b.length > 3 ? true : [0x27, 0x14, 0, 0];
        if (b[1] === 0x15) { if (b.length > 3) { this.half = C.decodeFreq(b.subarray(3)); return true; } return [0x27, 0x15, 0, ...C.encodeFreq(this.half || 25000)]; }
        return false;
    }
    const dc = this.model.dataCmd[1];
    if (b[0] === 0x1a && b[1] === dc) { if (b.length > 2) { v.data = b[2]; return true; } return [0x1a, dc, v.data, v.data ? v.fil : 0]; }
    if (b[0] === 0x1a && b[1] === 0x01) {
      const band = this.model.bands.find((x) => x.id === C.fromBcd(b[2]));
      return band ? [0x1a, 0x01, b[2], b[3], ...C.encodeFreq(band.home), C.MODES[band.mode], 1, 0] : false;
    }
    for (const [k, r] of Object.entries(this.reg)) {
      if (!r.cmd.every((c, i) => b[i] === c)) continue;
      const data = b.subarray(r.cmd.length);
      if (!data.length) return k === 'filterWidth' && v.m === 5 ? false : [...r.cmd, ...r.codec.enc(this._meter(k, r.value))];
      r.value = r.codec.dec(data);
      if (k === 'tuner' && r.value === 2) setTimeout(() => { r.value = 1; }, 1200);
      return true;
    }
    return false;
  }
  _meter(k, v) {
    const w = performance.now() / 1000, p = this.reg.rfPower.value / 255, talk = 0.55 + 0.45 * Math.abs(Math.sin(w * 3.1) * Math.sin(w * 1.3));
    if (k === 'sqlOpen') return true;
    if (k === 'sMeter') return Math.max(0, Math.min(241, 96 + 42 * Math.sin(w * 0.7) * Math.sin(w * 0.23) + 9 * Math.sin(w * 4.4)));
    if (!this.keyed) return k.endsWith('Meter') ? 0 : v;   // the real radio reports 0 V at rest too
    return { poMeter: 212 * Math.sqrt(p) * talk, swrMeter: 22, alcMeter: 60 * talk, compMeter: 50 * talk, vdMeter: 180 - 9 * talk * p, idMeter: 130 * talk }[k] ?? v;
  }

  // A sweep as the radio sends it: over USB in pieces, edges first, then 50 points each; over the network all at once.
  _sweep() {
    if (!this.model.scope || !this.scope17 || this.keyed) return;
    const { max } = this.model.scope, pieces = max === 200 ? 15 : 11, size = max === 200 ? 689 : 475;
    const f = this.vfos[this.vfo].f, half = this.half || 25000, pts = Buffer.alloc(size);
    for (let i = 0; i < size; i++) {
      const hz = f - half + 2 * half * i / size;
      let a = 14 + Math.random() * 12;
      for (const [at, w, h] of [[74.3, 1.4, 95], [81, 1.2, 60], [63.5, 0.25, 80], [58.2, 0.2, 45], [96, 1.3, 110], [44, 1.3, 70]]) {
        const base = Math.floor(f / 1e5) * 1e5 + at * 1000, d = Math.abs(hz - base) / (w * 1000);
        if (d < 1) a += h * (1 - d * d) * (0.75 + 0.25 * Math.sin(performance.now() / 300 + at));
      }
      pts[i] = Math.min(max, a);
    }
    const say = (n, rest) => this._sendCiv(C.frame(0xe0, this.addr, [0x27, 0x00, 0x00, C.toBcd(n), C.toBcd(pieces), ...rest]));
    if (!this.usb) return void this._sendCiv(C.frame(0xe0, this.addr, [0x27, 0x00, 0x00, 1, 1, 0, ...C.encodeFreq(f), ...C.encodeFreq(half), 0, ...pts]));
    say(1, [0, ...C.encodeFreq(f), ...C.encodeFreq(half), 0]);
    const each = Math.ceil(size / (pieces - 1));
    for (let n = 2; n <= pieces; n++) say(n, pts.subarray((n - 2) * each, (n - 1) * each));
  }

  // Receive audio: band noise plus a few steady digital and CW signals.
  _makeAudio() {
    if (!this.audio.peer || !this.rates) return;
    const rate = this.rates.rx, due = Math.floor((performance.now() - this.t0) / 1000 * rate), block = rate / 50;
    if (due - this.samples > rate / 2) this.samples = due;
    while (this.samples + block <= due) {
      const b = this.synth(block, rate);
      // Split the way the radio does: at most 1364 bytes a packet.
      for (let i = 0; i < b.length; i += 1364) {
        const part = b.subarray(i, i + 1364), p = this._hdr(this.audio, 0x18 + part.length, 0);
        p.writeUInt16LE(0x9781, 0x10); p.writeUInt16BE(part.length, 0x16); part.copy(p, 0x18);
        this._tracked(this.audio, p);
      }
    }
  }
  get cwBand() { return [3, 7].includes(this.vfos[this.vfo].m); }
  synth(block, rate) {
    const b = Buffer.alloc(block * 2);
    for (let i = 0; i < block; i++) {
      const n = this.samples + i, t = n / rate;
      const white = Math.random() * 2 - 1;
      this.lp = (this.lp || 0) * 0.55 + white * 0.45;
      this.hp = (this.hp || 0) * 0.94 + this.lp * 0.06;
      let a = (this.lp - this.hp) * 0.05;
      const slot = Math.floor(t / 15), on = t % 15 < 12.6;
      if (!this.keyed && this.cwBand) {
        for (const s of STATIONS) if (s.down(t)) a += Math.sin(2 * Math.PI * s.f * t) * s.a;
      } else if (!this.keyed) {
        for (let k = 0; k < 9; k++) {
          if (!on || (slot + k) % 2) continue;
          const base = 320 + ((k * 397 + 91) % 2250), step = Math.floor((t % 15) / 0.16);
          a += Math.sin(this._ph(k, base + ((step * (k + 3) * 5) % 8) * 6.25, rate)) * (0.012 + 0.012 * ((k * 7) % 5));
        }
        const dits = Math.floor(t / 0.06) % 46, pat = '1010111011101000111010001011101000000000000000';
        if (pat[dits] === '1') a += Math.sin(2 * Math.PI * 1180 * t) * 0.03;
      } else a *= 0.1;
      b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a * 32767))), i * 2);
    }
    this.samples += block;
    return b;
  }
  _ph(k, f, rate) { this.phs ||= []; return (this.phs[k] = ((this.phs[k] || 0) + 2 * Math.PI * f / rate) % (2 * Math.PI)); }
}

module.exports = { SimRadio };
