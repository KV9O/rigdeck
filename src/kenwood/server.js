'use strict';
// A CAT port on the network, for programs that can control a radio but don't speak TCI. Whichever radio is connected
// answers as a Kenwood TS-2000 would, from Kenwood's published command list. Only programs on this computer can reach it.
const net = require('node:net');
const { EventEmitter } = require('node:events');
const { calibrate } = require('../radio/civ');

const MODE = { LSB: 1, USB: 2, CW: 3, FM: 4, AM: 5, RTTY: 6, 'CW-R': 7, 'RTTY-R': 9 }, BACK = Object.fromEntries(Object.entries(MODE).map(([m, n]) => [n, m]));
// Things a TS-2000 has that are not passed on. A program that asks gets a plain, resting answer.
const REST = { AC: '000', AG: '0000', AN: '1', BC: '0', BY: '00', CN: '01', CT: '0', DC: '00', FS: '0', FW: '2400', GT: '005', KS: '020', KY: '0', LK: '00', MF: '0', MG: '050', ML: '000', NL: '001', NT: '0', PA: '00', PL: '050050', PR: '0', PS: '1', QR: '00', RA: '0000', RG: '255', RL: '05', RM: '10000', SC: '00', SH: '05', SL: '02', SQ: '0000', TN: '01', TO: '0', TS: '0', TY: '000', VD: '0500', VG: '004', VX: '0', XT: '0' };
const pad = (v, n) => String(Math.max(0, Math.round(v))).padStart(n, '0');
const MAX_CLIENTS = 8, MAX_WAIT = 256;
// A web page can make a browser send text to any port on this computer. Whatever it sends starts as a web request,
// never as a radio command, so the first thing said decides.
const WEB = /^(GET|POST|PUT|HEAD|OPTIONS|DELETE|PATCH|CONNECT|TRACE|PRI)\s/i;
const looksRight = (first) => /^[\s\0]*[A-Z]{2}[ -~]{0,60}$/i.test(first) && !WEB.test(first.trimStart());

class CatServer extends EventEmitter {
  constructor(rig) {
    super(); this.rig = rig; this.clients = new Set(); this.servers = []; this.allowTx = false; this.nextId = 1;
    rig.on('change', (c) => this._changed(c));
    rig.on('offline', () => { for (const c of this.clients) this._rx(c); });
  }

  async start({ port = 2001, allowTx = false }) {
    this.allowTx = allowTx; this.error = null;
    const open = (host, at) => new Promise((done) => {
      const s = net.createServer((k) => this._join(k));
      s.once('error', (e) => done({ e })); s.listen({ port: at, host }, () => { s.on('error', () => {}); this.servers.push(s); done({ port: s.address().port }); });
    });
    const r = await open('127.0.0.1', port);
    if (r.e) { this.error = r.e.code === 'EADDRINUSE' ? `Port ${port} is already used by another program` : r.e.message; this._status(); return { ok: false, error: this.error }; }
    this.port = r.port;
    await open('::1', r.port);        // "localhost" can mean this one; not every computer has it
    this._status();
    return { ok: true, port: r.port };
  }
  async stop() {
    this.error = null; for (const c of this.clients) c.sock.destroy();
    await Promise.all(this.servers.splice(0).map((s) => new Promise((r) => s.close(r))));
    this._status();
  }
  setAllowTx(v) { this.allowTx = v; if (!v) for (const c of this.clients) this._rx(c); }
  status() { return { running: this.servers.length > 0, port: this.servers.length ? this.port : null, error: this.error || null, clients: this.clients.size, allowTx: this.allowTx }; }
  _status() { this.emit('status', this.status()); }

  _join(sock) {
    sock.on('error', () => {});
    if (this.clients.size >= MAX_CLIENTS) return sock.destroy();
    const c = { sock, id: this.nextId++, wait: '', known: false, auto: false, tx: false, turn: 0, since: Date.now(), used: new Set(), odd: new Set() };
    this.clients.add(c); sock.setNoDelay(true); sock.setKeepAlive(true, 5000);
    sock.on('data', (d) => this._data(c, d.toString('latin1')));
    sock.on('end', () => sock.destroy());
    sock.on('close', () => { this._rx(c); this.clients.delete(c); if (c.known) { this.emit('left', { seconds: Math.round((Date.now() - c.since) / 1000), used: [...c.used], odd: [...c.odd] }); this._status(); } });
  }
  _data(c, text) {
    if (c.sock.destroyed) return;
    const parts = (c.wait + text).split(';'); c.wait = parts.pop();
    if (!c.known && (WEB.test(c.wait.trimStart()) || (parts.length && !looksRight(parts[0])))) return this._refuse(c);
    if (c.wait.length > MAX_WAIT) return c.known ? void (c.wait = '') : this._refuse(c);
    if (!c.known && parts.length) { c.known = true; this.emit('joined'); this._status(); }
    for (const p of parts) { const line = p.replace(/^[\s\0]+/, '').trimEnd().toUpperCase(); if (line) this._command(c, line); }
  }
  _refuse(c) { c.sock.destroy(); this.emit('refused'); }
  _send(c, t) { if (!c.sock.destroyed && c.sock.writableLength < 65536) c.sock.write(t + ';', 'latin1'); }

  // The mode as a TS-2000 knows it. Data modes read as the sideband they use.
  _mode(v) { return MODE[this.rig.state['mode' + v]] || { PSK: 1, 'PSK-R': 2 }[this.rig.state['mode' + v]] || 2; }
  _freq(v) { return pad(this.rig.state['freq' + v] || this.rig.state['freq' + this.rig.state.vfo] || 0, 11); }
  _meter() { const s = this.rig.state; return s.ptt || s.sMeter === undefined ? 0 : Math.max(0, Math.min(30, 15 + calibrate('s', s.sMeter, this.rig.model.cal) / 4)); }
  _if() {
    const s = this.rig.state, off = Math.max(-9999, Math.min(9999, Math.round(s.ritOffset || 0)));
    return `IF${this._freq(s.vfo)}0000${off < 0 ? '-' : '+'}${pad(Math.abs(off), 5)}${+!!s.rit}${+!!s.xit}000${+!!s.ptt}${this._mode(s.vfo)}${+(s.vfo === 'B')}0${+!!s.split}0000`;
  }
  _read(k) {
    const s = this.rig.state, rx = +(s.vfo === 'B');
    switch (k) {
      case 'ID': return 'ID019';
      case 'IF': return this._if();
      case 'FA': case 'FB': return k + this._freq(k[1]);
      case 'FR': return `FR${rx}`;
      case 'FT': return `FT${s.split ? 1 - rx : rx}`;
      case 'MD': return `MD${this._mode(s.vfo)}`;
      case 'SM': return `SM0${pad(this._meter(), 4)}`;
      case 'PC': return `PC${pad(s.rfPower === undefined ? 100 : s.rfPower / 2.55, 3)}`;
      case 'NB': case 'NR': return k + +!!s[k.toLowerCase()];
      case 'RT': return `RT${+!!s.rit}`;
      case 'XT': return `XT${+!!s.xit}`;
      default: return REST[k] === undefined ? '' : k + REST[k];
    }
  }

  _command(c, line) {
    const k = line.slice(0, 2), arg = line.slice(2), rig = this.rig, s = rig.state;
    // Only the names are kept, for the feedback report.
    if (/^[A-Z]{2}$/.test(k) && c.used.size < 40) c.used.add(k);
    const no = () => { if (/^[A-Z]{2}$/.test(k) && c.odd.size < 40) c.odd.add(k); this._send(c, '?'); };
    // Without a radio there is nothing true to say, so the program can see that the radio is gone.
    if (!rig.online || !s.vfo) return;
    if (k === 'TX') return void this._tx(c);
    if (k === 'RX') return this._rx(c);
    if (k === 'AI') { if (arg) c.auto = arg !== '0'; else this._send(c, `AI${c.auto ? 2 : 0}`); return; }
    // These two name the receiver they ask about.
    if (!arg || (/^(SM|SQ|AG)$/.test(k) && arg.length === 1)) { const r = this._read(k); return r ? this._send(c, r) : no(); }
    const n = /^\d+$/.test(arg) ? +arg : NaN;
    switch (k) {
      case 'FA': case 'FB':
        if (!(n >= rig.model.fmin && n <= rig.model.fmax)) return no();
        if (n !== s['freq' + k[1]]) rig.setFreq(n, k[1]);
        return;
      case 'MD': {
        const m = BACK[n]; if (!m || !rig.model.modes.includes(m)) return no();
        // The same sideband again would drop the radio out of its data mode.
        if (m !== s['mode' + s.vfo]) rig.setMode(m, s.filter || 1, s.vfo, 0);
        return;
      }
      case 'FR': if (n !== 0 && n !== 1) return no(); return this._vfo(n ? 'B' : 'A');
      case 'FT': if ((n !== 0 && n !== 1) || (rig.model.family === 'flex' && (n ? 'B' : 'A') !== s.vfo)) return no(); return this._order(() => { const on = (n ? 'B' : 'A') !== rig.state.vfo; if (on !== !!rig.state.split) return rig.set('split', on); });
      case 'PC': if (!(n >= 0 && n <= 200)) return no(); rig.set('rfPower', Math.min(100, n) * 2.55); return;
      case 'NB': case 'NR': if (!(n >= 0 && n <= 2)) return no(); if (!!n !== !!s[k.toLowerCase()]) rig.set(k.toLowerCase(), n > 0); return;
      case 'RT': rig.set('rit', n > 0); return;
      case 'XT': rig.set('xit', n > 0); return;
      case 'RC': rig.set('ritOffset', 0); return;
      default: if (REST[k] === undefined) return no(); c.odd.add(k);       // a setting that is not passed on
    }
  }
  // Changing VFO takes some radios a moment, and what follows depends on it.
  _order(job) { this.queue = (this.queue || Promise.resolve()).then(job).catch(() => {}); }
  _vfo(v) { this._order(async () => { if (this.rig.state.split) await this.rig.set('split', false); if (this.rig.state.vfo !== v) await this.rig.selectVfo(v); }); }

  _changed(ch) {
    if (ch.ptt === false) for (const c of this.clients) c.tx = false;
    const out = ['freqA', 'freqB', 'modeA', 'modeB', 'vfo', 'split', 'ptt'].some((k) => k in ch);
    if (!out || !this.rig.online || !this.rig.state.vfo) return;
    for (const c of this.clients) if (c.auto && c.known) this._send(c, this._if());
  }

  // ---- transmit: the radio's own microphone or line input is used. No sound comes this way.
  async _tx(c) {
    if (c.tx) return;
    if (!this.allowTx || this.rig.state.rxOnly) { this.emit('blocked'); return; }
    c.tx = true; const turn = ++c.turn, ok = await this.rig.setPtt(true, 'cat:' + c.id, false);
    if (ok && !c.tx) this._rx(c);      // let go while keying
    if (!ok && c.turn === turn) c.tx = false;
  }
  _rx(c) { if (!c.tx && this.rig.pttOwner !== 'cat:' + c.id) return; c.tx = false; this.rig.setPtt(false, 'cat:' + c.id); }
}
module.exports = { CatServer };
