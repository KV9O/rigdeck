'use strict';
// FlexRadio FLEX-6000, 8000 and Aurora. RigDeck joins the radio as a station of its own,
// like SmartSDR does, and opens its own receiver (a "slice"). Nothing is polled: the
// radio reports every change by itself.
const { Rig } = require('./rig');
const { CatRig } = require('./cat');
const { FlexLink, fields } = require('./flex-link');
const { sendMs, wpmOf } = require('../cw/morse');

const TO = { LSB: ['LSB', 'DIGL'], USB: ['USB', 'DIGU'], CW: ['CW', 'CW'], RTTY: ['RTTY', 'RTTY'], AM: ['AM', 'AM'], FM: ['FM', 'DFM'] };
const FROM = { LSB: ['LSB', 0], USB: ['USB', 0], CW: ['CW', 0], RTTY: ['RTTY', 0], AM: ['AM', 0], SAM: ['AM', 0], FM: ['FM', 0], NFM: ['FM', 0], DIGU: ['USB', 1], DIGL: ['LSB', 1], DFM: ['FM', 1] };
// Wide, normal and narrow passbands: how far the edges are from the dial, in Hz.
const PASS = { voice: [[100, 3100], [100, 2800], [300, 2100]], data: [[50, 3550], [100, 3000], [1250, 1750]], CW: [[-500, 500], [-200, 200], [-100, 100]], AM: [[-5000, 5000], [-4000, 4000], [-3000, 3000]] };
const passes = (mode, data) => { const p = PASS[mode] || (/SB$/.test(mode) ? PASS[data ? 'data' : 'voice'] : null); return p && mode === 'LSB' ? p.map(([a, b]) => [-b, -a]) : p; };
const mhz = (hz) => (hz / 1e6).toFixed(6);
const WHY = { OUT_OF_BAND: 'that frequency is outside the bands it may transmit on', NO_TX_ASSIGNED: 'no receiver is set to transmit', OUT_OF_PA_RANGE: 'its transmitter does not cover that frequency', CLIENT_TX_INHIBIT: 'transmitting is blocked in its settings', TX_INHIBIT: 'transmitting is blocked in its settings', INHIBITED: 'transmitting is blocked in its settings', BAD_MODE: 'this mode cannot transmit' };
const SPAN = 70, TALL = 700, WIDE = 1000;      // band picture: dB shown, and the size asked for

class FlexRig extends Rig {
  constructor(model) { super(model); this.map = model.params; }
  _link(opts) { this.opts = opts; return new FlexLink(opts); }
  reset() {
    super.reset();
    Object.assign(this, { slices: {}, sent: {}, inter: {}, meters: {}, pans: {}, got: {}, dat: { A: 0, B: 0 }, rx: null, txs: null, pan: null, busy: new Map(), bandMem: {}, floorDb: null, dax0: undefined, mine: 0 });
  }

  // ---- commands ---------------------------------------------------------------
  // With a key, only the newest of a burst is sent once the radio has answered the last one.
  _cmd(text, key = null) {
    if (key && this.busy.has(key)) { const b = this.busy.get(key); b.next = text; return b.promise; }
    const lan = this.lan, job = { next: null };
    const run = async (t) => {
      this.emit('wire', '>', this._hide(t), this);
      const r = await lan?.command(t, t.startsWith('xmit') ? 700 : 3000);
      this.emit('answer', { body: this._hide(t).split(' ').slice(0, 2).join(' ').replace(/=.*/, '') }, r && { ok: r.ok, body: !r.ok ? r.code : /^client/.test(t) ? '' : this._hide(r.body) }, this);
      if (job.next !== null && lan === this.lan) { const n = job.next; job.next = null; return run(n); }
      if (key) this.busy.delete(key);
      return r;
    };
    if (key) this.busy.set(key, job);
    return job.promise = run(text);
  }
  // What a problem report may show: no names, call signs, serial numbers, addresses or typed text.
  _hide(t) {
    if (/^cwx send/.test(t)) return 'cwx send [text removed]';
    if (/^client (gui|station|0x)/.test(t)) return t.split(' ').slice(0, 2).join(' ').replace(/0x\w+/, '') + ' [removed]';
    if (/^(info|version)|chassis_serial|callsign/.test(t)) return '[radio details removed]';
    return t.replace(/\b(callsign|nickname|name|serial|ip|gateway|netmask|mac|station|client_id|host|program)=\S*/g, '$1=[removed]').slice(0, 900);
  }

  // ---- joining ------------------------------------------------------------------
  async _hello() {
    const lan = this.lan, gone = () => this.lan !== lan, o = this.opts;
    lan.on('status', (t) => { if (!gone()) this._status(t); });
    lan.on('message', (level, t) => { this.emit('wire', '<', this._hide('M' + level + ' ' + t), this); });
    lan.on('meters', (m) => { if (!gone()) this._readings(m); });
    lan.on('fft', (id, d) => { if (!gone()) this._fft(id, d); });
    let r = await this._cmd('client gui' + (o.id ? ' ' + o.id : ''));
    if (gone()) return null;
    if (!r?.ok) return 'The radio would not accept another station. Close SmartSDR or another program that is using it, then connect again.';
    this.clientId = /^[0-9A-F-]{36}/i.exec(r.body)?.[0] || o.id || '';      // shown again next time, as the radio asks
    this._cmd('client program RigDeck'); this._cmd('client station RigDeck');
    this._cmd('keepalive enable');
    this._cmd('client udpport ' + lan.udpPort); lan.nudge();
    for (const s of ['radio', 'client', 'tx', 'atu', 'slice', 'pan', 'meter']) this._cmd(`sub ${s} all`);
    this._cmd('info').then((x) => { const m = /model="?([^",]+)/.exec(x?.body || ''); if (m) lan.info.name = m[1].slice(0, 30); });
    await this._cmd('meter list').then((x) => x?.ok && this._meterList(x.body));
    if (gone()) return null;
    // Receivers left from our last visit come back with our name on them. Keep one.
    const ours = () => Object.keys(this.slices).filter((n) => this._own(this.slices[n]));
    const [first, ...rest] = ours();
    for (const n of rest) this._cmd('slice remove ' + n);
    const at = this._last(o.last);
    this.rx = first ?? null;
    if (this.rx === null) {
      r = await this._cmd(`slice create freq=${mhz(at.hz)} ant=${at.ant} mode=${TO[at.mode][at.data]}`);
      if (gone()) return null;
      if (!r?.ok) return /50000003|50000001/.test(r?.code) ? "All of the radio's receivers are in use. Close one in SmartSDR, then connect again." : `The radio did not open a receiver${r ? ` (code ${r.code})` : ''}. Try again.`;
      this.rx = String(parseInt(r.body, 10));
    } else { this._cmd(`slice tune ${this.rx} ${mhz(at.hz)}`); this._cmd(`slice set ${this.rx} mode=${TO[at.mode][at.data]}`); }
    this.patch({ freqA: at.hz, freqB: at.hz, modeA: at.mode, modeB: at.mode, data: at.data, vfo: 'A', cwSide: 1 }); this.dat = { A: at.data, B: at.data };
    // Sound. Take a sound channel that no other receiver uses, so other programs keep theirs.
    const used = new Set(Object.entries(this.slices).filter(([n]) => n !== this.rx).map(([, s]) => +s.dax)), ch = [1, 2, 3, 4, 5, 6, 7, 8].find((n) => !used.has(n)) || 1;
    this._cmd(`slice set ${this.rx} dax=${ch} tx=1 active=1`);
    this._cmd(`dax audio set ${ch} slice=${this.rx} tx=1`);
    const [rs, ts] = await Promise.all([this._cmd(`stream create type=dax_rx dax_channel=${ch}`), this._cmd('stream create type=dax_tx')]);
    if (gone()) return null;
    lan.rx = parseInt(rs?.body, 16) || 0; lan.tx = parseInt(ts?.body, 16) || 0;
    if (!rs?.ok || !lan.rx) return 'The radio would not send its sound. Restart the radio, then connect again.';
    lan.info.canTx = !!lan.tx;
    for (let i = 0; i < 40 && !gone() && !this.slices[this.rx]?.mode; i++) await new Promise((q) => setTimeout(q, 25));
    return null;
  }
  _last(t) {
    const [hz, mode, data, ant] = String(t || '').split('|');
    return { hz: +hz >= this.model.fmin && +hz <= this.model.fmax ? +hz : 14236000, mode: TO[mode] ? mode : 'USB', data: data === '1' ? 1 : 0, ant: ant === 'ANT2' ? 'ANT2' : 'ANT1' };
  }
  get last() { const s = this.state, v = s.vfo; return s['freq' + v] ? [s['freq' + v], s['mode' + v], s.data || 0, s.ant ? 'ANT2' : 'ANT1'].join('|') : ''; }
  _own(s) { return !!s && parseInt(s.client_handle, 16) === this.lan?.handle; }
  _begin() {
    const lan = this.lan;
    this._all();
    this.flush = setInterval(() => { if (Object.keys(this.got).length) { const g = this.got; this.got = {}; this.patch(g); } }, 80);
    this.deaf = setTimeout(() => { if (this.lan === lan && this.online && !lan.gotAudio) this.emit('notice', 'No sound is arriving from the radio. If this computer has a firewall, allow RigDeck through it.'); }, 5000);
    this._openPan();
    this.emit('online');
  }
  _stop() { super._stop(); clearInterval(this.flush); clearTimeout(this.deaf); clearTimeout(this.again); }
  disconnect() {
    const lan = this.lan;
    if (!lan) return;
    // Leave the radio as it was: not transmitting, and with its own microphone chosen if it had been.
    if (this.state.ptt || this.pttOwner) lan.command('xmit 0');
    if (this.dax0 !== undefined && this.dax0 !== this.sent.dax) lan.command('transmit set dax=' + this.dax0);
    for (const s of [lan.rx, lan.tx]) if (s) lan.command('stream remove 0x' + s.toString(16));
    for (const n of [this.txs, this.rx]) if (n !== null) lan.command('slice remove ' + n);
    lan.disconnect();
  }

  // ---- what the radio reports -----------------------------------------------------
  _status(t) {
    this.emit('wire', '<', this._hide(t), this);
    const w = t.split(' '), f = fields(t);
    if (w[0] === 'slice') {
      const n = w[1], s = this.slices[n] ||= {};
      Object.assign(s, f);
      if (f.in_use === '0' || w[2] === 'removed') {
        delete this.slices[n];
        if (n === this.rx && this.online) this.lan._fail("The radio closed RigDeck's receiver. Connect again to open a new one.");
        else if (n === this.txs) { this.txs = null; this.patch({ split: false }); }
      } else this._slice(n);
    } else if (w[0] === 'transmit' && w[1] !== 'band') {
      Object.assign(this.sent, f);
      if (f.dax !== undefined && this.dax0 === undefined) this.dax0 = f.dax;
      this._fields('transmit', this.sent);
    } else if (w[0] === 'interlock') { if (f.state || f.reason || f.tx_client_handle) { Object.assign(this.inter, { reason: '' }, f); this._inter(); } }
    else if (w[0] === 'atu') { if (f.status !== undefined && !this._keep('tuner')) this.patch({ tuner: /IN_PROGRESS/.test(f.status) || f.status === '2' ? 2 : /SUCCESSFUL|TUNE_OK/.test(f.status) ? 1 : 0 }); }
    else if (w[0] === 'display' && w[1] === 'pan') { const id = parseInt(w[2], 16); Object.assign(this.pans[id] ||= {}, f); }
    else if (w[0] === 'meter') { if (w[2] === 'removed') delete this.meters[+w[1]]; else this._meterList(t.slice(6)); }
    else if (w[0] === 'client' && w[2] === 'disconnected' && parseInt(w[1], 16) === this.lan.handle) this.lan._fail('Another program took over the radio.');
  }
  // A value the operator just moved must not be pulled back, but what the radio said meanwhile still counts later.
  _keep(key) {
    if (!this._held(key)) return false;
    this.again ||= setTimeout(() => { this.again = null; if (this.online) this._all(); }, 650);
    return true;
  }
  _all() { for (const n of Object.keys(this.slices)) this._slice(n); this._fields('transmit', this.sent); this._inter(); }
  _slice(n) {
    const s = this.slices[n], st = this.state, v = n === this.rx ? st.vfo : n === this.txs ? this._other() : null;
    if (!v) return;
    const hz = Math.round(+s.RF_frequency * 1e6), m = FROM[s.mode?.toUpperCase()] || (s.mode && ['USB', 0]);
    if (hz > 0 && !this._keep('freq' + v)) this.patch({ ['freq' + v]: hz });
    if (m && !this._keep('mode' + v)) { this.dat[v] = m[1]; this.patch({ ['mode' + v]: m[0], ...(n === this.rx ? { data: m[1] } : {}) }); }
    if (n !== this.rx) return;
    const p = passes(m?.[0], m?.[1]);
    if (p && s.filter_hi !== undefined && !this._keep('filter')) { const w = s.filter_hi - s.filter_lo, d = p.map(([a, b]) => Math.abs(b - a - w)); this.patch({ filter: d.indexOf(Math.min(...d)) + 1 }); }
    if (/^ANT\d/.test(s.rxant || '')) this.patch({ ant: s.rxant[3] - 1 });
    this._fields('slice', s);
  }
  _fields(where, f) {
    const p = {};
    for (const [k, c] of Object.entries(this.map)) if (c.on === where && f[c.field] !== undefined && f[c.field] !== '' && !this._keep(k)) p[k] = c.dec(f[c.field]);
    this.patch(p);
  }
  // Transmitting counts as ours only if the radio names nobody else.
  get _tx() { const i = this.inter, who = parseInt(i.tx_client_handle, 16) || 0; return i.state === 'TRANSMITTING' && (!who || who === this.lan?.handle); }
  _inter() { if (!this._keep('ptt') && this.inter.state) this._pttSeen(this._tx || (!!this.pttOwner && this.inter.state === 'PTT_REQUESTED')); }

  // ---- meters -------------------------------------------------------------------------
  _meterList(t) {
    for (const p of t.replace(/^\s*(meter\s+)?/, '').split('#')) { const m = /^(\d+)\.(\w+)=(.*)$/.exec(p.trim()); if (m) (this.meters[+m[1]] ||= {})[m[2]] = m[3]; }
  }
  _readings(list) {
    const tx = this.state.ptt, g = this.got;
    for (const [id, x] of list) {
      const m = this.meters[id];
      if (!m) continue;
      if (m.src === 'SLC') { if (m.nam === 'LEVEL' && +m.num === +this.rx && !tx) g.sMeter = Math.max(0, Math.round(x / 64) / 2 + 127); continue; }
      if (m.nam === '+13.8A') g.vdMeter = Math.round(x / 25.6);
      else if (m.nam === 'PATEMP') g.tempMeter = Math.round(x / 64);
      else if (tx && m.nam === 'FWDPWR') g.poMeter = Math.round(10 ** ((x / 128 - 30) / 10) * 10) / 10;
      else if (tx && m.nam === 'SWR') g.swrMeter = Math.max(0, Math.round(x / 1.28) - 100);
      else if (tx && m.nam === 'ALC') g.lvlMeter = Math.max(0, Math.min(60, Math.round(x / 128) + 40));
    }
  }

  // ---- the band picture ----------------------------------------------------------------
  async _openPan() {
    const s = this.state, f = s['freq' + s.vfo];
    let id = parseInt(this.slices[this.rx]?.pan, 16) || 0;
    if (!id) { const r = await this._cmd(`display pan create freq=${mhz(f)} x=${WIDE} y=${TALL}`); id = r?.ok ? parseInt(r.body, 16) || 0 : 0; }
    if (!id || !this.online) return;
    this.pan = id;
    this._cmd(`display pan set ${this._panId} xpixels=${WIDE} ypixels=${TALL}`);
    this._cmd(`display pan set ${this._panId} center=${mhz(f)} bandwidth=0.05 fps=12 min_dbm=-150 max_dbm=-10`);
  }
  get _panId() { return '0x' + this.pan.toString(16); }
  _centre() { if (this.pan) this._cmd(`display pan set ${this._panId} center=${mhz(this.state['freq' + this.state.vfo])}`, 'pan'); }
  setScopeSpan(half) { if (this.online && this.pan) return this._cmd(`display pan set ${this._panId} center=${mhz(this.state['freq' + this.state.vfo])} bandwidth=${(half * 2 / 1e6).toFixed(6)}`, 'pan'); }
  _fft(id, d) {
    const p = this.pans[id];
    if (id !== this.pan || !p || !+p.bandwidth || d.length < 12) return;
    const start = d.readUInt16BE(0), n = d.readUInt16BE(2), total = d.readUInt16BE(6), frame = d.readUInt32BE(8);
    if (!n || !total || total > 8192 || start + n > total || d.length < 12 + n * 2) return;
    if (this.frame?.id !== frame || this.frame.y.length !== total) this.frame = { id: frame, y: new Float32Array(total), have: 0 };
    // A picture row: 0 is the top, the strongest.
    const hi = +(p.max_dbm ?? -10), lo = +(p.min_dbm ?? -150), tall = +p.y_pixels || TALL, y = this.frame.y;
    for (let i = 0; i < n; i++) y[start + i] = hi - Math.min(1, d.readUInt16BE(12 + i * 2) / tall) * (hi - lo);
    if ((this.frame.have += n) < total) return;
    this.frame = null;
    // Keep the noise near the bottom whatever the band or antenna.
    const low = Float32Array.from(y).sort()[total >> 2];
    if (!this.state.ptt) this.floorDb = this.floorDb === null || Math.abs(low - this.floorDb) > 15 ? low : this.floorDb + (low - this.floorDb) * 0.1;
    const base = (this.floorDb ?? low) - 6, max = this.model.scope.max, c = +p.center * 1e6, w = +p.bandwidth * 1e6;
    this.emit('scope', { lo: Math.round(c - w / 2), hi: Math.round(c + w / 2), mode: 0, max, data: Buffer.from(y.map((v) => Math.max(0, Math.min(max, (v - base) / SPAN * max)))) });
  }

  // ---- operator actions --------------------------------------------------------------------
  _other() { return this.state.vfo === 'A' ? 'B' : 'A'; }
  // The radio has receivers, not VFOs. VFO A and B share one here, and working split opens a second.
  _sliceOf(v) { return v === this.state.vfo ? this.rx : this.txs; }
  syncVfos() {}
  power() {}
  setFreq(hz, vfo = this.state.vfo) {
    if (!this.online || !Number.isFinite(hz)) return;
    hz = Math.max(this.model.fmin, Math.min(this.model.fmax, Math.round(hz)));
    if (this.state.ptt && vfo !== this.state.vfo) return;
    const n = this._sliceOf(vfo);
    if (n !== null) this._hold('freq' + vfo);
    this.patch({ ['freq' + vfo]: hz });
    if (n === null) return;
    const r = this._cmd(`slice tune ${n} ${mhz(hz)}`, 'tune' + n);
    if (n === this.rx) this._centre();
    return r.then((x) => { if (x && !x.ok) { this.recent.delete('freq' + vfo); this._slice(n); this.emit('notice', 'The radio cannot tune there.'); } });
  }
  async setMode(mode, filter = null, vfo = this.state.vfo, data = null) {
    if (!this.online || !TO[mode]) return;
    const mine = vfo === this.state.vfo, n = this._sliceOf(vfo), had = this.state['mode' + vfo];
    const d = TO[mode][0] === TO[mode][1] ? 0 : data ?? (mode === had ? this.dat[vfo] : 0), p = passes(mode, d);
    this.dat[vfo] = d;
    if (n !== null) { this._hold('mode' + vfo); if (filter && mine) this._hold('filter'); }
    this.patch({ ['mode' + vfo]: mode, ...(mine ? { data: d, ...(filter ? { filter } : {}) } : {}) });
    if (n === null) return;
    const jobs = [this._cmd(`slice set ${n} mode=${TO[mode][d]}`, 'mode' + n)];
    if (filter && p?.[filter - 1]) jobs.push(this._cmd(`filt ${n} ${p[filter - 1].join(' ')}`, 'filt' + n));
    await Promise.all(jobs);
  }
  setData(n) { const s = this.state, m = s['mode' + s.vfo]; return ['LSB', 'USB', 'FM'].includes(m) ? this.setMode(m, s.filter || 1, s.vfo, n ? 1 : 0) : undefined; }
  set(key, value) {
    if (!this.online) return;
    if (key === 'ptt') return this.setPtt(value, 'app');
    if (key === 'split') return this._split(!!value);
    if (key === 'tuner') {
      if (value === 1) return this.emit('notice', 'Press Tune to start the antenna tuner. It transmits for a few seconds.');
      return this._cmd(value ? 'atu start' : 'atu bypass').then((r) => { if (r && !r.ok) this.emit('notice', 'The radio did not start its antenna tuner. Not every model has one.'); });
    }
    const c = this.map[key];
    if (!c || c.ro) return;
    const t = c.enc(value);
    this._hold(key);
    this.patch({ [key]: c.dec(t) });
    return this._cmd(c.cmd(t, this.rx), 'set:' + key).then((r) => { if (r && !r.ok) { this.recent.delete(key); this._all(); } });
  }
  async _split(on) {
    if (this.state.ptt || this.busyVfo || on === !!this.state.split) return;
    this.busyVfo = true;                 // keying waits until this is settled
    try {
      if (on) {
        const s = this.state, v = this._other(), pan = this.pan ? 'pan=' + this._panId : 'ant=ANT' + (s.ant + 1);
        const r = await this._cmd(`slice create ${pan} freq=${mhz(s['freq' + v])} mode=${TO[s['mode' + v]][this.dat[v]]} txant=ANT${s.ant + 1}`);
        if (!r?.ok) return this.emit('notice', 'The radio has no free receiver for split. Close one in SmartSDR first.');
        this.txs = String(parseInt(r.body, 10));
        this._cmd(`slice set ${this.txs} audio_mute=1`);
        const t = await this._cmd(`slice set ${this.txs} tx=1`);
        if (!t?.ok) { this._cmd('slice remove ' + this.txs); this.txs = null; return this.emit('notice', 'The radio did not start split.'); }
        this.patch({ split: true });
        // It may have been tuned again while the receiver was opening.
        this.setFreq(this.state['freq' + v], v);
      } else {
        await this._cmd(`slice set ${this.rx} tx=1`);
        if (this.txs !== null) { const n = this.txs; this.txs = null; this._cmd('slice remove ' + n); }
        this.patch({ split: false });
      }
    } finally { this.busyVfo = false; }
  }
  setAntenna(n) { if (!this.online || this.state.ptt) return; this.patch({ ant: n }); for (const s of [this.rx, this.txs]) if (s !== null) this._cmd(`slice set ${s} rxant=ANT${n + 1} txant=ANT${n + 1}`); }
  _load() { const s = this.state; for (const v of ['A', 'B']) { this.setMode(s['mode' + v], null, v, this.dat[v]); this.setFreq(s['freq' + v], v); } }
  selectVfo(v) {
    if (!this.online || this.state.ptt || v === this.state.vfo) return;
    this._hold('freqA'); this._hold('freqB'); this._hold('modeA'); this._hold('modeB');
    this.patch({ vfo: v, data: this.dat[v] }); this._load();
  }
  swapVfos() {
    if (!this.online || this.state.ptt) return;
    const { freqA, freqB, modeA, modeB, vfo } = this.state;
    this.dat = { A: this.dat.B, B: this.dat.A };
    this.patch({ freqA: freqB, freqB: freqA, modeA: modeB, modeB: modeA, data: this.dat[vfo] }); this._load();
  }
  equalVfos() {
    if (!this.online || this.state.ptt) return;
    const s = this.state, to = this._other();
    this.setMode(s['mode' + s.vfo], null, to, this.dat[s.vfo]); this.setFreq(s['freq' + s.vfo], to);
  }

  // ---- CW ---------------------------------------------------------------------------------
  sendCw(text) {
    if (!this.online) return;
    const clean = String(text).toUpperCase().replace(/[^A-Z0-9/?., @=+\-:'()]/g, ''), run = this.cwRun = (this.cwRun || 0) + 1, live = () => this.online && run >= (this.cwFrom || 0);
    this.cwChain = (this.cwChain || Promise.resolve()).then(async () => {
      for (let i = 0; i < clean.length && live(); i += 40) {
        const part = clean.slice(i, i + 40), r = await this._cmd(`cwx send "${part.replace(/ /g, '\x7f')}"`);
        if (r && !r.ok) return this.emit('notice', 'The radio did not send that CW.');
        const end = Date.now() + sendMs(part, wpmOf(this.state.keySpeed)) * 0.95;
        while (Date.now() < end && live()) await new Promise((q) => setTimeout(q, 40));
      }
    });
  }
  stopCw() { this.cwFrom = (this.cwRun || 0) + 1; if (this.online) this._cmd('cwx clear'); }

  // ---- transmit ------------------------------------------------------------------------------
  async _key(on, audio) {
    const lan = this.lan, nap = (ms) => new Promise((r) => setTimeout(r, ms));
    if (!on) {
      // Let the radio play out the sound it already has, or the last word is cut.
      const left = lan.stopTx();
      if (left) await nap(left);
      if (this.pttOwner) return { ok: true };         // keyed again meanwhile
      const r = await this._cmd('xmit 0');
      for (let i = 0; i < 50 && this._tx && this.online && !this.pttOwner; i++) await nap(10);
      return this._tx && !this.pttOwner ? null : r;
    }
    const who = parseInt(this.inter.tx_client_handle, 16) || 0;
    if (this.inter.state === 'TRANSMITTING' && who && who !== lan.handle) { this.emit('notice', 'Another station is transmitting with this radio.'); return { ok: false }; }
    // Sound from this computer, or the microphone plugged into the radio.
    const dax = audio || this.state.data ? '1' : '0';
    if (this.sent.dax !== dax) { this._cmd('transmit set dax=' + dax); this.sent.dax = dax; }
    const n = this.txs ?? this.rx;
    if (this.slices[n]?.tx !== '1') this._cmd(`slice set ${n} tx=1`);
    this.inter.reason = '';
    if (dax === '1') lan.startTx();
    const r = await this._cmd('xmit 1');
    for (let i = 0; r?.ok && i < 150 && this.online; i++) {
      if (!this.pttOwner) return null;                // let go while keying
      if (this._tx) return { ok: true };
      if (WHY[this.inter.reason]) break;
      await nap(10);
    }
    if (!this.pttOwner) return null;
    lan.stopTx(); this._cmd('xmit 0');
    if (WHY[this.inter.reason]) this.emit('notice', `The radio will not transmit: ${WHY[this.inter.reason]}.`);
    return { ok: false };
  }
  sendAudio(pcm) { this.lan?.sendAudio(pcm); }
}
FlexRig.prototype.selectBand = CatRig.prototype.selectBand;

module.exports = { FlexRig, FROM, TO };
