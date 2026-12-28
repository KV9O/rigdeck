'use strict';
const { sendMs, wpmOf } = require('../cw/morse');
// Keeps a live model of the radio: one command in flight at a time, operator
// changes first, meters next, everything else in a slow rotation.
const { EventEmitter } = require('node:events');
const { IcomLan } = require('./icom-lan');
const { UsbLink } = require('./usb-link');
const C = require('./civ');
const { MODELS, profile } = require('./models');

const ME = 0xe1;
const REPLY_MS = 250;
let epoch = 0;
const RX_METERS = ['sMeter', 'sqlOpen'];
const TX_METERS = ['poMeter', 'swrMeter', 'alcMeter', 'compMeter', 'vdMeter', 'idMeter'];

class Rig extends EventEmitter {
  constructor(model = MODELS.ic7700) {
    super();
    this.model = model;
    this.params = model.params || {};
    this.slow = Object.keys(this.params).filter((k) => !this.params[k][2]?.meter && k !== 'ptt');
    this.txMeters = TX_METERS.filter((k) => this.params[k]);
    this.rxMeters = RX_METERS.filter((k) => this.params[k]);
    this.reset();
    this.txLimitMs = 180000;
  }

  reset() {
    this.state = { epoch: ++epoch, model: profile(this.model), radioName: this.model.name, link: 'offline', vfo: 'A', freqA: null, freqB: null, modeA: null, modeB: null, filter: 1, data: 0, ant: 0, rxAnt: false, ptt: false, pttOwner: null, simulated: false, unsupported: [] };
    this.queue = [];
    this.inflight = null;
    this.unsupported = new Map();
    this.recent = new Map();
    this.pttOwner = null;
  }

  patch(p) {
    const changed = {};
    for (const [k, v] of Object.entries(p)) {
      if (JSON.stringify(this.state[k]) !== JSON.stringify(v)) { this.state[k] = v; changed[k] = v; }
    }
    if (Object.keys(changed).length) this.emit('change', changed);
  }

  connect(opts) {
    this.disconnect();
    this.reset();
    this.state.rxOnly = !!opts.rxOnly;
    this.emit('change', this.state);
    const md = this.model;
    const lan = this.lan = opts.link || this._link(opts);
    this.patch({ link: 'connecting', linkText: 'Connecting' });
    lan.on('state', (t) => this.patch({ linkText: t }));
    lan.on('connected', async (info) => {
      this.addr = info.civ || md.civ;
      if (md.link === 'usb' || md.family === 'flex') {
        // An open port proves nothing; make sure the right radio is on it.
        this.patch({ linkText: 'Looking for the radio' });
        const wrong = await this._hello();
        if (this.lan !== lan) return;
        if (wrong) return lan._fail(wrong);
      }
      this.patch({ link: 'online', linkText: 'Connected', radioName: info.name || md.name, canTx: info.canTx && !this.state.rxOnly, rxRate: info.rxRate, txRate: info.txRate });
      this._begin();
    });
    lan.on('civ', (b) => { this.emit('raw', b); this._bytes(b); });
    lan.on('tx-audio', (pcm) => this.emit('tx-audio', pcm));
    lan.on('audio', (pcm) => this.emit('audio', pcm));
    lan.on('stats', (s) => this.patch({ rtt: s.rtt === null ? null : Math.round(s.rtt), lost: s.lost }));
    lan.on('closed', (info) => {
      if (this.lan !== lan) return;
      this._stop();
      this.lan = null;
      this.patch({ link: info.error ? 'failed' : 'offline', linkText: info.reason, linkCode: info.code || null, ptt: false });
      this.emit('offline', info);
    });
    lan.connect().catch((e) => lan._fail(e.message));
  }

  _link(opts) {
    const md = this.model;
    return md.link === 'lan' ? new IcomLan(opts) : new UsbLink({ path: opts.path, baud: opts.baud || md.baud, stopBits: md.stopBits, rts: md.rts, Port: opts.Port });
  }

  disconnect() {
    if (!this.lan) return;
    const lan = this.lan;
    if (this.state.ptt || this.pttOwner) lan.sendCiv(this._goodbye());
    if (this.scopeOn) lan.sendCiv(this._pack([0x27, 0x11, 0x00]));
    lan.disconnect();
  }

  get online() { return this.state.link === 'online'; }

  // ---- command queue -------------------------------------------------
  _bytes(b) { for (const f of (this.reader ||= new C.FrameReader()).push(b)) this._frame(f); }
  _goodbye() { return this._pack([0x1c, 0x00, 0x00]); }
  async _hello() {
    for (let i = 0; i < 6 && this.lan; i++) if (await this._ask([0x03], 0)) return null;
    return `No answer from the ${this.model.name} on this port. Check the port, the speed, and that its CI-V address is ${this.model.civ.toString(16).toUpperCase()}h.`;
  }
  _pack(body) { return C.frame(this.addr, ME, body); }

  // prio 0 = operator, 1 = meters and frequency, 2 = background
  _ask(body, prio = 0, key = null) {
    if (key) {
      const i = this.queue.findIndex((q) => q.key === key);
      if (i >= 0) { this.queue[i].body = body; return this.queue[i].promise; }
    }
    const job = { body, prio, key };
    job.promise = new Promise((r) => { job.done = r; });
    const at = this.queue.findIndex((q) => q.prio > prio);
    if (at < 0) this.queue.push(job); else this.queue.splice(at, 0, job);
    this._pump();
    return job.promise;
  }

  _pump() {
    if (this.inflight || !this.queue.length || !this.lan) return;
    const job = this.inflight = this.queue.shift();
    this.emit('wire', '>', job.body, this);
    this.lan.sendCiv(this._pack(job.body));
    job.timer = setTimeout(() => this._finish(null), REPLY_MS);
  }

  _finish(result) {
    const job = this.inflight;
    if (!job) return;
    clearTimeout(job.timer);
    this.inflight = null;
    this.emit('answer', job, result, this);
    job.done(result);
    this._pump();
  }

  _frame({ to, from, body }) {
    if (from !== this.addr) return;
    this.emit('wire', '<', body, this);
    // Scope sweeps are not always addressed to us; take them whoever they name.
    if (body[0] === 0x27 && body[1] === 0x00) return this._scope(body);
    if (to !== ME && to !== 0x00) return;
    const job = this.inflight;
    if (body[0] === 0xfb && body.length === 1) return this._finish({ ok: true });
    if (body[0] === 0xfa && body.length === 1) return this._finish({ ok: false });
    this._apply(body);
    if (to === ME && job && body[0] === job.body[0] && (job.match ?? this._prefix(job.body)).every((b, i) => body[i] === b)) {
      this._finish({ ok: true, body });
    }
  }

  _prefix(b) {
    if (b[0] === 0x1a && b[1] === 0x05) return b.slice(0, 4);
    if (b[0] === 0x1a && b[1] === 0x01) return b.slice(0, 4);
    if (b[0] === 0x1a && b[1] === 0x03 && this.model.id === 'ic7200') return b.slice(0, 3);
    if (b[0] === 0x25 || b[0] === 0x26) return b.slice(0, 2);
    return [0x14, 0x15, 0x16, 0x1a, 0x1c, 0x21, 0x27].includes(b[0]) ? b.slice(0, 2) : b.slice(0, 1);
  }

  _apply(b) {
    const s = this.state;
    const v = this.readingVfo || s.vfo;
    switch (b[0]) {
      case 0x00: case 0x03:
        if (b.length === 6 && !this._held('freq' + v)) this.patch({ ['freq' + v]: C.decodeFreq(b.subarray(1)) });
        return;
      case 0x01: case 0x04: {
        const name = C.MODE_NAMES[b[1]];
        if (!name || this._held('mode' + v)) return;
        if (name !== s['mode' + v] && !this.readingVfo) this._soon(['filterWidth', 'agc', 'pbtIn', 'pbtOut']);
        this.patch({ ['mode' + v]: name, ...(b.length > 2 && v === s.vfo ? { filter: b[2] } : {}) });
        return;
      }
      // Newer models report both VFOs without switching: 0 is the one in use.
      case 0x25: {
        const w = b[1] ? (s.vfo === 'A' ? 'B' : 'A') : s.vfo;
        if (b.length === 7 && !this._held('freq' + w)) this.patch({ ['freq' + w]: C.decodeFreq(b.subarray(2)) });
        return;
      }
      case 0x26: {
        const w = b[1] ? (s.vfo === 'A' ? 'B' : 'A') : s.vfo, name = C.MODE_NAMES[b[2]];
        if (name && !this._held('mode' + w)) this.patch({ ['mode' + w]: name });
        return;
      }
      case 0x12:
        if (b.length >= 3) this.patch({ ant: b[1], rxAnt: b[2] === 1 });
        return;
      case 0x1a:
        if (b[1] === this.model.dataCmd[1] && b.length >= 3 && b.length <= 4) { if (!this._held('data')) this.patch({ data: b[2] }); return; }
    }
    const p = C.parseParam(b, this.params);
    if (!p || this._held(p[0])) return;
    if (p[0] === 'ptt') return this._pttSeen(p[1]);
    this.patch({ [p[0]]: p[1] });
  }

  // A value the operator just moved must not be pulled back by a stale poll.
  _hold(key) { this.recent.set(key, Date.now() + 600); }
  _held(key) { return (this.recent.get(key) || 0) > Date.now(); }

  _soon(keys) { for (const k of keys) if (this.params[k] && !this.unsupported.has(k)) this.read(k, 1); }

  read(key, prio = 2) {
    return this._ask([...this.params[key][0]], prio, 'get:' + key).then((r) => {
      if (r && !r.ok) {
        // NG can mean "not in this mode", so retry occasionally rather than never.
        this.unsupported.set(key, Date.now() + 15000);
        this.patch({ unsupported: [...this.unsupported.keys()] });
      } else if (r && this.unsupported.delete(key)) this.patch({ unsupported: [...this.unsupported.keys()] });
      return r;
    });
  }

  // ---- band scope -------------------------------------------------------
  // The picture arrives in pieces: the first gives the edges, the rest the trace.
  async _startScope() {
    await this._insist([0x27, 0x10, 0x01], 3);
    const r = await this._insist([0x27, 0x11, 0x01], 3);
    this.scopeOn = !!r?.ok;
    this._ask([0x27, 0x15, 0x00], 1);
  }
  _scope(b) {
    if (b.length < 5 || b[2] !== 0) return;                 // main receiver only
    const n = C.fromBcd(b[3]), of = C.fromBcd(b[4]);
    let at = 5;
    if (n === 1) {
      if (b.length < 17) return;
      const a = C.decodeFreq(b.subarray(6, 11)), z = C.decodeFreq(b.subarray(11, 16));
      // Centred modes give the middle and half the width; the others both edges.
      this.sweep = { lo: b[5] === 0 ? a - z : a, hi: b[5] === 0 ? a + z : z, mode: b[5], data: [], next: 2 };
      if (b[16]) this.sweep = null;                         // out of range
      at = 17;
      if (of > 1) return;
    } else if (!this.sweep || n !== this.sweep.next++) { this.sweep = null; return; }
    if (!this.sweep) return;
    this.sweep.data.push(b.subarray(at));
    if (n !== of) return;
    const { lo, hi, mode, data } = this.sweep;
    this.sweep = null;
    this.emit('scope', { lo, hi, mode, max: this.model.scope.max, data: Buffer.concat(data) });
  }
  setScopeSpan(half) {
    if (!this.online || !this.model.scope) return;
    this._ask([0x27, 0x14, 0x00, 0x00], 0);
    return this._ask([0x27, 0x15, 0x00, ...C.encodeFreq(half)], 0);
  }

  // Icom lists no temperature reading for the IC-7700. This asks for every meter
  // number the manual leaves out, in case one is there. Command 15 only reads.
  async probeMeters() {
    if (!this.online) return { error: 'Connect to the radio first.' };
    if (this.probing) return { error: 'Already checking.' };
    this.probing = true;
    const known = new Set([0x01, 0x02, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16]);
    const found = [], silent = [];
    try {
      for (let n = 0; n <= 0x30; n++) {
        if (known.has(n)) continue;
        if (!this.online) return { error: 'The connection dropped before the check finished.' };
        if (this.state.ptt) return { error: 'Stop transmitting, then check again.' };
        const r = await this._insist([0x15, n], 3);
        const id = n.toString(16).toUpperCase().padStart(2, '0');
        if (!r) silent.push(id);
        else if (r.ok && r.body) found.push({ id, data: r.body.subarray(2).toString('hex').toUpperCase() });
      }
      return { found, silent };
    } finally { this.probing = false; }
  }

  // ---- polling --------------------------------------------------------
  async _begin() {
    const alive = this.lan;
    await this._ask([0x03], 0);
    await this._ask([0x04], 0);
    await this.read('ptt', 0);
    this.direct = this.model.x25 !== false && !!(await this._insist([0x25, 0x01], 3))?.ok;
    if (this.lan !== alive) return;
    const both = () => { this._ask([0x25, 0x01], 1, 'freq2'); this._ask([0x26, 0x01], 1, 'mode2'); };
    // Nothing says whether A or B is in use either, so look once at the start.
    if (!this.state.ptt && !(this.direct && this.model.dual)) await this.syncVfos();
    if (this.direct) both();
    if (this.lan !== alive) return;
    if (this.model.scope) this._startScope();
    const SLOW = this.slow, ants = this.model.controls.ant;
    for (const k of SLOW) this.read(k, 2);
    this._ask([...this.model.dataCmd], 2); if (ants) this._ask([0x12], 2);
    this.slowAt = 0;
    let n = 0;
    this.poll = setInterval(() => {
      if (this.queue.length > 12 || this.busyVfo) return;
      n++;
      const tx = this.state.ptt;
      if (tx) for (const k of (n % 2 ? this.txMeters.slice(0, 3) : this.txMeters)) this.read(k, 1);
      else this.read(n % 3 ? 'sMeter' : this.rxMeters[n % this.rxMeters.length], 1);
      if (n % 3 === 0) { this._ask([0x03], 1, 'freq'); this.read('ptt', 1); }
      if (n % 7 === 0) { this._ask([0x04], 1, 'mode'); this._ask([...this.model.dataCmd], 2, 'data'); if (this.direct) both(); }
      if (n % 2 === 0) {
        for (let i = 0; i < SLOW.length; i++) {
          const k = SLOW[this.slowAt++ % SLOW.length];
          if ((this.unsupported.get(k) || 0) > Date.now()) continue;
          this.read(k, 2);
          break;
        }
      }
      if (n % 50 === 0 && ants) this._ask([0x12], 2, 'ant');
      if (n % 25 === 0 && !this.direct && !tx && !this.pttOwner && !(this.state.freqA && this.state.freqB)) this.syncVfos();
    }, 80);
    this.emit('online');
  }

  _stop() {
    clearInterval(this.poll);
    clearTimeout(this.pttTimer);
    if (this.inflight) clearTimeout(this.inflight.timer);
    this.inflight?.done(null);
    for (const q of this.queue) q.done(null);
    this.queue = [];
    this.inflight = null;
    this.pttOwner = null;
    this.busyVfo = false;
    this.readingVfo = null;
  }

  // The 7700 has no "read the other VFO" command, nor one that says which is
  // selected, so look at both once and put the selection back.
  // Both of these can safely be repeated when a reply goes missing.
  async _insist(body, tries = 5) {
    let r = null;
    for (let i = 0; i < tries && !r && this.online; i++) r = await this._ask(body, 0);
    return r;
  }
  _vfoCmd(v) { return [0x07, (this.model.dual ? 0xd0 : 0) + (v === 'A' ? 0 : 1)]; }
  _select(v) { return this._insist(this._vfoCmd(v)); }
  async _home(v) {
    const r = await this._select(v);
    if (!r?.ok && this.online) this.emit('notice', `The radio has not confirmed it is back on VFO ${v}. Check it before transmitting.`);
  }

  async syncVfos() {
    if (this.busyVfo || this.state.ptt) return;
    this.busyVfo = true;
    try {
      const before = [this.state['freq' + this.state.vfo], this.state['mode' + this.state.vfo]];
      for (const v of ['A', 'B']) {
        const r = await this._select(v);
        if (!r?.ok) break;
        this.readingVfo = v;
        await this._insist([0x03]);
        await this._insist([0x04]);
      }
      const s = this.state;
      const same = (v) => s['freq' + v] === before[0] && s['mode' + v] === before[1];
      const was = !same('A') && same('B') ? 'B' : 'A';
      await this._home(was);
      this.patch({ vfo: was });
    } finally { this.readingVfo = null; this.busyVfo = false; }
  }

  // Resolves once the operator's own VFO is selected again.
  async _settled() { while (this.busyVfo && this.online) await new Promise((r) => setTimeout(r, 5)); }

  // ---- operator actions ----------------------------------------------
  async onVfo(vfo, fn) {
    if (vfo === this.state.vfo) { await this._settled(); return fn(); }
    // Run one at a time; a burst of tuning must not interleave VFO selects.
    this.vfoChain = (this.vfoChain || Promise.resolve()).then(async () => {
      if (!this.online || this.state.ptt) return;
      const home = this.state.vfo;
      if (vfo === home) return fn();
      this.busyVfo = true;
      try {
        const r = await this._select(vfo);
        if (r?.ok) { this.readingVfo = vfo; await fn(); }
      }
      finally {
        await this._home(home);
        this.readingVfo = null; this.busyVfo = false;
      }
    });
    return this.vfoChain;
  }

  setFreq(hz, vfo = this.state.vfo) {
    if (!this.online || !Number.isFinite(hz)) return;
    hz = Math.max(this.model.fmin, Math.min(this.model.fmax, Math.round(hz)));
    if (this.state.ptt && vfo !== this.state.vfo) return;
    this._hold('freq' + vfo);
    this.patch({ ['freq' + vfo]: hz });
    if (vfo === this.state.vfo) return this._settled().then(() => this.online && this._ask([0x05, ...C.encodeFreq(this.state['freq' + vfo])], 0, 'set:freq'));
    if (this.direct) return this._ask([0x25, 0x01, ...C.encodeFreq(hz)], 0, 'set:freq2');
    clearTimeout(this.otherTimer);
    this.otherTimer = setTimeout(() => this.onVfo(vfo, () => this._ask([0x05, ...C.encodeFreq(this.state['freq' + vfo])], 0)), 60);
  }

  async setMode(mode, filter = null, vfo = this.state.vfo) {
    if (!this.online || !(mode in C.MODES)) return;
    this._hold('mode' + vfo);
    this.patch({ ['mode' + vfo]: mode, ...(filter && vfo === this.state.vfo ? { filter } : {}) });
    const body = [0x06, C.MODES[mode]];
    if (filter) body.push(filter);
    if (this.direct && vfo !== this.state.vfo) return void await this._ask([0x26, 0x01, C.MODES[mode], 0, filter || 1], 0);
    await this.onVfo(vfo, () => this._ask(body, 0));
    if (vfo === this.state.vfo) { this._ask([...this.model.dataCmd], 1, 'data'); this._soon(['filterWidth', 'agc', 'pbtIn', 'pbtOut']); }
  }

  async setData(n) {
    if (!this.online) return;
    this._hold('data');
    this.patch({ data: n });
    await this._settled();
    if (this.online) await this._ask([...this.model.dataCmd, n, n ? (this.state.filter || 1) : 0], 0);
  }

  set(key, value) {
    if (!this.online) return;
    if (key === 'ptt') return this.setPtt(value, 'app');
    const p = this.params[key];
    if (!p || p[2]?.ro) return;
    const bytes = p[1].enc(value);
    this._hold(key);
    this.patch({ [key]: p[1].dec(bytes) });
    const limit = { tuner: 1 }[key];
    if (limit && value === 2) setTimeout(() => this.read('tuner', 1), 1500);
    return this._ask([...p[0], ...bytes], 0, 'set:' + key);
  }

  setAntenna(n, rxAnt) {
    if (!this.online) return;
    this.patch({ ant: n, rxAnt });
    return this._ask([0x12, n, rxAnt ? 1 : 0], 0);
  }

  async selectVfo(v) {
    if (!this.online || this.state.ptt) return;
    await this.vfoChain; await this._settled();
    if (!this.online || this.state.ptt) return;
    await this._ask(this._vfoCmd(v), 0);
    this.patch({ vfo: v });
    this._ask([0x03], 0); this._ask([0x04], 0);
    if (this.direct) { this._ask([0x25, 0x01], 0); this._ask([0x26, 0x01], 0); }
  }

  async swapVfos() {
    if (!this.online || this.state.ptt) return;
    const s = this.state;
    const r = await this._ask([0x07, 0xb0], 0);
    if (r?.ok) this.patch({ freqA: s.freqB, freqB: s.freqA, modeA: s.modeB, modeB: s.modeA });
  }

  async equalVfos() {
    if (!this.online || this.state.ptt) return;
    const r = await this._ask([0x07, this.model.dual ? 0xb1 : 0xa0], 0);
    const s = this.state, from = s.vfo, to = from === 'A' ? 'B' : 'A';
    if (r?.ok) this.patch({ ['freq' + to]: s['freq' + from], ['mode' + to]: s['mode' + from] });
  }

  // Recall the newest band-stacking register, as the radio's own band keys do.
  async selectBand(id) {
    const band = this.model.bands.find((b) => b.id === id);
    if (!this.online || !band || this.state.ptt) return;
    const r = await this._ask([0x1a, 0x01, C.toBcd(id), 0x01], 0);
    const d = r?.ok && r.body && r.body.length >= 11 ? r.body.subarray(4) : null;
    const hz = d ? C.decodeFreq(d) : 0;
    const good = d && hz >= band.lo && hz <= band.hi && this.model.modes.includes(C.MODE_NAMES[d[5]]);
    await this.setFreq(good ? hz : band.home);
    await this.setMode(good ? C.MODE_NAMES[d[5]] : band.mode, good && d[6] >= 1 && d[6] <= 3 ? d[6] : null);
  }

  sendCw(text) {
    if (!this.online) return;
    if (this.model.noCw) return this.emit('notice', `The ${this.model.name} has no command for typed CW.`);
    const clean = String(text).toUpperCase().replace(/[^A-Z0-9/?., @^=+\-:'"()]/g, '');
    const run = this.cwRun = (this.cwRun || 0) + 1, live = () => this.online && run >= (this.cwFrom || 0), nap = (ms) => new Promise((r) => setTimeout(r, ms));
    // The radio holds 30 characters, so feed it at about the speed it sends, and ask again if it is full.
    this.cwChain = (this.cwChain || Promise.resolve()).then(async () => {
      for (let i = 0; i < clean.length && live(); i += 30) {
        const part = clean.slice(i, i + 30);
        for (let n = 0; n < 40 && live(); n++) { const r = await this._ask([0x17, ...Buffer.from(part, 'latin1')], 0); if (!r || r.ok !== false) break; await nap(250); }
        const end = Date.now() + sendMs(part, wpmOf(this.state.keySpeed)) * 0.95;
        while (Date.now() < end && live()) await nap(40);
      }
    });
  }
  stopCw() {
    this.cwFrom = (this.cwRun || 0) + 1;
    this.queue = this.queue.filter((q) => { if (q.body[0] !== 0x17) return true; q.done(null); return false; });
    if (this.online) this._ask([0x17, 0xff], 0);
  }

  power(on) { if (this.online) this._ask([0x18, on ? 1 : 0], 0); }

  // ---- transmit -------------------------------------------------------
  // Every path to transmit comes through here, and each has an owner so one
  // client letting go cannot unkey another.
  _key(on) { return this._ask([0x1c, 0x00, on ? 1 : 0], 0); }
  async setPtt(on, owner = 'app', audio = false) {
    if (!this.online) return false;
    this.lets ||= {};
    if (on) {
      if (this.state.rxOnly) return false;
      const lets = () => `${this.lets.app || 0} ${this.lets[owner] || 0}`, was = lets();
      await this._settled();       // never key up on the other VFO
      if (!this.online || lets() !== was) return false;       // let go while waiting
      if (!this.state.canTx && owner !== 'app') return false;
      if (this.pttOwner && this.pttOwner !== owner) return false;
      this.pttOwner = owner;
      this._hold('ptt');
      this.patch({ ptt: true, pttOwner: owner });
      clearTimeout(this.pttTimer);
      this.pttTimer = setTimeout(() => { this.emit('notice', 'Transmit time limit reached. Back to receive.'); this.setPtt(false, owner); }, this.txLimitMs);
      const r = await this._key(true, audio);
      if (this.pttOwner !== owner) return false;        // released while keying
      if (r && !r.ok) { this.emit('notice', 'The radio refused to transmit here.'); this._release(); return false; }
      return true;
    }
    this.lets[owner] = (this.lets[owner] || 0) + 1;
    if (this.pttOwner && this.pttOwner !== owner && owner !== 'app') return false;
    this._release();
    // A lost "stop transmitting" is the one command worth insisting on.
    for (let i = 0; i < 4 && this.online; i++) {
      const r = await this._key(false);
      if (r?.ok) return true;
    }
    this.emit('notice', 'The radio has not confirmed it stopped transmitting. Check it.');
    return false;
  }

  _release() {
    clearTimeout(this.pttTimer);
    this.pttOwner = null;
    this._hold('ptt');
    this.patch({ ptt: false, pttOwner: null });
  }

  _pttSeen(on) {
    if (!on && this.pttOwner) { clearTimeout(this.pttTimer); this.pttOwner = null; }
    this.patch({ ptt: on, pttOwner: this.pttOwner });
  }

  sendAudio(pcm) { this.lan?.sendAudio(pcm); }
  hush() {}      // only a radio shared with another program has something to silence
}

module.exports = { Rig };
