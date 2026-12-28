'use strict';
// Who is on the air with FreeDV, from the project's public list at qso.freedv.org.
// Normally RigDeck joins as an anonymous viewer, the way the web page does, and sends nothing
// about the user. Only if the user turns that on does it also list them, with their message and
// what they hear, while RADE is on.
// It connects only while needed, and slows down when it can't get through.
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const URL_ = 'wss://qso.freedv.org/socket.io/?EIO=4&transport=websocket';
const text = (v, n) => (typeof v === 'string' ? v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, n) : '');
const time = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; };
// The site turns away call signs that do not look like one.
const goodCall = (c) => /^(([A-Z0-9]+\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](\/[A-Z0-9]+)?)$/.test(c || '');
// W1AW/4 and W1AW are the same station; V1 has no room for the rest.
const base = (c) => String(c || '').split('/').sort((a, b) => b.length - a.length)[0];
const KEEP = 15 * 60000;      // how long a signal report stays on the map
const version = (mode) => ({ RADEV1: 1, RADE: 1, RADEV2: 2 }[text(mode, 20).toUpperCase()] || 0);

class Stations extends EventEmitter {
  constructor({ url = URL_, isOnline = () => true, first = 5000, longest = 300000, quiet = 20000 } = {}) {
    super();
    Object.assign(this, { url, isOnline, first, longest, quiet });
    this.map = new Map(); this.state = 'off'; this.tries = 0; this.updated = 0; this.retryAt = 0;
  }
  // state: off, connecting, live, offline (no internet here), unreachable (the site does not answer)
  info() {
    const now = Date.now(), all = [...this.map.values()], list = all.filter((s) => s.rade && s.freq).map(({ hears, txAt, ...s }) => ({ ...s, hears: [...hears].filter(([, h]) => now - h.at < KEEP).map(([call, h]) => ({ call, ...h })) }));
    list.sort((a, b) => b.tx - a.tx || b.last - a.last || a.call.localeCompare(b.call));
    return { state: this.state, listed: !!this.listed, updated: this.updated, retryAt: this.retryAt, others: all.length - list.length, list };
  }
  get wanted() { return !!(this.viewing || this.me); }
  open() { const was = this.wanted; this.viewing = true; if (!was) { this.tries = 0; this.connect(); } else this.tell(true); }
  // Stop showing the list. The connection stays if it is also listing this station.
  leave() { this.viewing = false; if (!this.me) this.close(); }
  close() { this.viewing = false; this.me = null; this.drop(); if (this.state !== 'off') this.set('off'); }
  // `me` is { call, grid, version, os, rxOnly } to be listed, or null. `now` is { freq, side, mode, tx }.
  // `own` is { call, tx }, known even when the station is not listed.
  report(me, now, own = me && { call: me.call, tx: !!now?.tx }) {
    if (this.own?.tx && !own?.tx) this.sentAt = Date.now();
    this.own = own;
    if (JSON.stringify(me) !== JSON.stringify(this.me || null)) {
      const was = this.wanted; this.me = me; this.sent = {};
      if (this.wanted) { this.now = now; if (was || me) { this.tries = 0; this.connect(); } } else this.close();
      return;
    }
    if (!me) return;
    if (now.tx && !this.now?.tx) this.txAt = Date.now();
    this.now = now; this.pass();
  }
  // This radio is hearing RADE at `snr` dB. `call` is '' until the signal has named itself. The site
  // expects one report a second while a signal is there, which is how the sender sees it arrive.
  heard(call, snr, now = Date.now()) {
    if (!this.me || !this.listed || !this.now || this.now.tx || !Number.isFinite(snr) || this.ws?.readyState !== 1) return false;
    if (call ? !goodCall(call) || base(call) === base(this.me.call) : now - (this.heardAt || 0) < 1000) return false;
    this.heardAt = now;
    this.ws.send('42' + JSON.stringify(['rx_report', { callsign: call, mode: this.now.mode, snr: Math.max(-99, Math.min(99, Math.round(snr))) }]));
    return true;
  }
  // Most reports give a level but no call sign. If exactly one listed station is transmitting on the
  // receiver's frequency, and has been for a moment, that is who it hears. Otherwise it stays unknown.
  source(r, now, v) {
    const near = (f) => Math.abs(f - r.freq) <= 300, me = this.me && base(this.me.call), on = [];
    if (me && this.now?.tx && near(this.now.freq)) on.push([this.me.call, this.txAt, version(this.now.mode)]);
    for (const s of this.map.values()) if (s !== r && s.tx && s.rade && near(s.freq) && base(s.call) !== me) on.push([s.call, s.txAt, s.rade]);
    return on.length === 1 && (!v || on[0][2] === v) && now - on[0][1] > 1500 ? on[0][0] : '';
  }
  // Tell the site only what changed. Tuning settles first; transmitting is told at once.
  pass() {
    if (!this.me || !this.listed || !this.now || this.ws?.readyState !== 1) return;
    const say = (name, d) => { const j = JSON.stringify(d); if (this.sent[name] === j) return; this.sent[name] = j; this.ws.send('42' + JSON.stringify([name, d])); };
    const { freq, side, mode, tx } = this.now, note = this.now.note || '';
    if (note || this.sent.message_update) say('message_update', { message: note });
    say('tx_report', { mode, transmitting: !!tx });
    const tune = () => { if (this.listed && this.now) say('freq_change', { freq: this.now.freq, sideband: this.now.side }); };
    if (this.sent.freq_change === undefined) tune(); else if (freq !== this.lastFreq || side !== this.lastSide) { clearTimeout(this.tuning); this.tuning = setTimeout(tune, 1000); }
    this.lastFreq = freq; this.lastSide = side;
  }
  // The internet came back, or the user pressed "Try now".
  retry() { if (!this.wanted || this.state === 'live' || this.state === 'connecting') return; this.tries = 0; this.connect(); }
  set(state) { if (state !== 'live') this.retryAt = state === 'off' || state === 'connecting' ? 0 : this.retryAt; this.state = state; this.tell(true); }
  // Many small changes arrive together, so tell the window at most twice a second.
  tell(now) {
    if (now) { clearTimeout(this.later); this.later = null; this.emit('change', this.info()); } else this.later ??= setTimeout(() => this.tell(true), 500);
  }
  drop() {
    clearTimeout(this.timer); clearTimeout(this.watch); clearTimeout(this.tuning); this.listed = false; this.sent = {};
    const ws = this.ws; this.ws = null;
    if (ws) { ws.removeAllListeners(); ws.on('error', () => {}); ws.terminate(); }
  }
  fail() {
    this.drop();
    if (!this.wanted) return;
    const wait = Math.min(this.longest, this.first * 2 ** this.tries++) * (0.8 + Math.random() * 0.4);
    this.retryAt = Date.now() + wait;
    this.timer = setTimeout(() => this.connect(), wait);
    this.set(this.isOnline() ? 'unreachable' : 'offline');
  }
  alive() { clearTimeout(this.watch); this.watch = setTimeout(() => this.fail(), this.quiet); }
  connect() {
    this.drop();
    if (!this.isOnline()) return this.fail();
    this.set('connecting');
    let ws;
    try { ws = this.ws = new WebSocket(this.url, { handshakeTimeout: 10000, maxPayload: 4 << 20, followRedirects: false, headers: { 'User-Agent': 'RigDeck' } }); } catch { return this.fail(); }
    this.alive();
    ws.on('error', () => this.fail());
    ws.on('close', () => this.fail());
    ws.on('message', (m) => { try { this.hear(String(m)); } catch { /* one odd message must not end the list */ } });
  }
  hear(m) {
    this.alive();
    if (m[0] === '0') return this.ws.send('40' + JSON.stringify(this.me ? { role: 'report', callsign: this.me.call, grid_square: this.me.grid, version: this.me.version, rx_only: !!this.me.rxOnly, os: this.me.os, protocol_version: 2 } : { role: 'view', protocol_version: 2 }));
    if (m === '2') return this.ws.send('3');
    if (m.startsWith('44') || m.startsWith('41') || m[0] === '1') return this.fail();
    // A new connection gets the whole list again, so forget the old one first.
    if (m.startsWith('40')) { this.map.clear(); return; }
    if (!m.startsWith('42')) return;
    const [name, data] = JSON.parse(m.slice(2));
    if (name === 'bulk_update') { if (Array.isArray(data)) for (const x of data) if (Array.isArray(x)) this.take(x[0], x[1]); } else this.take(name, data);
    this.updated = Date.now();
    if (name === 'connection_successful') { this.tries = 0; if (this.me) { this.listed = true; this.sent = {}; this.pass(); } this.set('live'); } else if (this.state === 'live') this.tell();
  }
  take(name, d) {
    if (!d || typeof d !== 'object') return;
    const id = text(d.sid, 64);
    if (!id) return;
    if (name === 'new_connection') {
      const call = text(d.callsign, 16).toUpperCase();
      if (/^[A-Z0-9/-]{3,16}$/.test(call) && (this.map.has(id) || this.map.size < 1000)) this.map.set(id, { id, call, grid: text(d.grid_square, 8), listens: d.rx_only === true, freq: 0, rade: 0, side: '', tx: false, last: 0, note: '', soft: text(d.version, 40), snr: null, snrAt: 0, txAt: 0, hears: new Map() });
      return;
    }
    const s = this.map.get(id);
    if (!s) return;
    if (name === 'remove_connection') this.map.delete(id);
    else if (name === 'freq_change') { s.freq = Number.isFinite(d.freq) && d.freq >= 1e5 && d.freq < 5e8 ? Math.round(d.freq) : 0; s.side = ['USB', 'LSB'].includes(d.sideband) ? d.sideband : ''; }
    else if (name === 'tx_report') { const tx = d.transmitting === true; if (tx && !s.tx) s.txAt = Date.now(); s.rade = version(d.mode); s.tx = tx; s.last = time(d.last_tx); }
    else if (name === 'message_update') s.note = text(d.message, 120);
    else if (name === 'rx_report') {
      const now = Date.now(), snr = Number(d.snr), named = text(d.callsign, 16).toUpperCase(), at = Math.min(now, time(d.last_update) || now);
      if (typeof d.snr !== 'number' || !(Math.abs(snr) < 100) || now - at > KEEP) return;
      s.snr = Math.round(snr); s.snrAt = at;
      const call = named ? goodCall(named) && named : now - at < 5000 && this.source(s, now, version(d.mode));
      if (!call) return;
      // Reports with this station's call can be left over from earlier, or simply wrong. Nobody hears a radio that is not sending.
      const key = base(call), mine = !!this.own && key === base(this.own.call);
      if (mine && !this.own.tx && now - (this.sentAt || 0) > 10000) return;
      const was = s.hears.get(key); s.hears.delete(key);
      s.hears.set(key, { snr: s.snr, at: mine ? now : at, sure: !!named || !!was?.sure });
      if (s.hears.size > 20) s.hears.delete(s.hears.keys().next().value);
    }
  }
}
module.exports = { Stations, goodCall, base };
