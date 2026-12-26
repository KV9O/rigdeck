'use strict';
// Reports the stations heard here to PSK Reporter (pskreporter.info), if the operator turns that on.
// Its rules: at most one message in five minutes, not in step with the clock, and the same station
// again only after an hour or on another band. https://pskreporter.info/pskdev.html
const { EventEmitter } = require('node:events');
const dgram = require('node:dgram');
const { goodCall, base } = require('./freedv');
const { bandOf } = require('./log');

const HOST = 'report.pskreporter.info', PORT = 4739, HOUR = 36e5, MOST = 60;
const hex = (s) => Buffer.from(s.replace(/\s/g, ''), 'hex');
// What the fields are: about the receiver (call, grid, software), then about each station heard
// (call, frequency, signal to noise, mode, how it was found, time).
const ABOUT_ME = hex('0003 0024 9992 0003 0001 8002 FFFF 0000768F 8004 FFFF 0000768F 8008 FFFF 0000768F 0000');
const ABOUT_THEM = hex('0002 0034 9993 0006 8001 FFFF 0000768F 8005 0004 0000768F 8006 0001 0000768F 800A FFFF 0000768F 800B 0001 0000768F 0096 0004');
const u8 = (v) => Buffer.from([v]), i8 = (v) => u8(Math.max(-128, Math.min(127, Math.round(v))) & 255), u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };
const str = (v) => { const b = Buffer.from(String(v), 'utf8').subarray(0, 254); return Buffer.concat([u8(b.length), b]); };
function set(id, ...parts) {
  const body = Buffer.concat(parts), pad = -body.length & 3, head = Buffer.alloc(4);
  head.writeUInt16BE(id); head.writeUInt16BE(4 + body.length + pad, 2);
  return Buffer.concat([head, body, Buffer.alloc(pad)]);
}
function packet(me, list, seq, id, now) {
  const body = Buffer.concat([ABOUT_ME, ABOUT_THEM, set(0x9992, str(me.call), str(me.grid), str(me.software)),
    set(0x9993, ...list.flatMap((s) => [str(s.call), u32(s.freq), i8(s.snr), str(s.mode), u8(1), u32(Math.floor(s.at / 1000))]))]);
  const head = Buffer.alloc(4); head.writeUInt16BE(10); head.writeUInt16BE(16 + body.length, 2);
  return Buffer.concat([head, u32(Math.floor(now / 1000)), u32(seq), u32(id), body]);
}

class Psk extends EventEmitter {
  constructor({ host = HOST, port = PORT, soon = 20000, gap = 300000, spread = 30000 } = {}) {
    super(); Object.assign(this, { host, port, soon, gap, spread });
    this.id = Math.floor(Math.random() * 2 ** 32); this.seq = 1; this.last = 0; this.me = null; this.who = ''; this.forget();
  }
  forget() { clearTimeout(this.timer); this.timer = null; this.waiting = []; this.sent = []; this.done = new Map(); this.failed = false; }
  info() { const f = ({ call, freq, snr, at, sentAt }) => ({ call, freq, snr, at, sentAt }); return { on: !!this.me, failed: this.failed, waiting: this.waiting.map(f), sent: this.sent.map(f) }; }
  // `me` is { call, grid, software }, or null to stop. Stopping drops what was not sent, but remembers
  // what was, so connecting again does not report it twice.
  use(me) {
    if (JSON.stringify(me) === JSON.stringify(this.me)) return;
    clearTimeout(this.timer); this.timer = null; for (const s of this.waiting) this.done.delete(s.key); this.waiting = []; this.failed = false;
    if (me && `${me.call} ${me.grid}` !== this.who) { this.forget(); this.who = `${me.call} ${me.grid}`; }
    this.me = me;
    if (!me) { try { this.sock?.close(); } catch { /* already closed */ } this.sock = null; }
    this.emit('change', this.info());
  }
  // Only call signs read from inside a signal belong here, never ones seen on the internet.
  add({ call, freq, snr, mode, at = Date.now() }, now = Date.now()) {
    if (!this.me || !goodCall(call) || base(call) === base(this.me.call) || !bandOf(freq) || !Number.isFinite(snr)) return false;
    const key = `${call} ${bandOf(freq)}`;
    if (now - (this.done.get(key) ?? -Infinity) < HOUR || this.waiting.length >= MOST) return false;
    this.done.set(key, now); this.waiting.push({ key, call, freq: Math.round(freq), snr, mode, at });
    this.plan(now); this.emit('change', this.info());
    return true;
  }
  plan(now = Date.now()) {
    if (this.timer || !this.waiting.length) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, Math.max(this.soon, this.last ? this.last + this.gap - now : 0) + Math.random() * this.spread);
    this.timer.unref?.();
  }
  async flush(now = Date.now()) {
    const list = this.waiting, me = this.me; if (!me || !list.length) return;
    this.last = now;
    // Nothing answers, so all that can be noticed is that the message could not leave.
    const ok = await this.post(packet(me, list, this.seq, this.id, now)).then(() => true, () => false);
    if (this.me !== me) return;
    this.failed = !ok;
    if (ok) {
      this.seq += list.length; this.waiting = this.waiting.filter((s) => !list.includes(s));
      this.sent = [...list.map((s) => ({ ...s, sentAt: now })).reverse(), ...this.sent].slice(0, 12);
      for (const [k, t] of this.done) if (now - t > HOUR) this.done.delete(k);
    }
    this.plan(); this.emit('change', this.info());
  }
  post(p) {
    return new Promise((ok, no) => {
      if (!this.sock) { const s = this.sock = dgram.createSocket('udp4'); s.unref(); s.on('error', () => { try { s.close(); } catch { /* already closed */ } if (this.sock === s) this.sock = null; }); }
      this.sock.send(p, this.port, this.host, (e) => (e ? no(e) : ok()));
    });
  }
}
module.exports = { Psk, packet };
