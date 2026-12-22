'use strict';
// FlexRadio FLEX-6000, 8000 and Aurora, beside SmartSDR or AetherSDR. RigDeck attaches to the
// station that such a program (or the radio's own front panel) has open and works on the slice selected there. It
// opens no slice or window of its own, and puts back whatever it had to change.
// Nothing is polled: the radio reports every change by itself.
const os = require('node:os');
const { Rig } = require('./rig');
const { CatRig } = require('./cat');
const { FlexLink, fields } = require('./flex-link');
const { sendMs, wpmOf } = require('../cw/morse');

const TO = { LSB: ['LSB', 'DIGL'], USB: ['USB', 'DIGU'], CW: ['CW', 'CW'], RTTY: ['RTTY', 'RTTY'], AM: ['AM', 'AM'], FM: ['FM', 'DFM'] };
const FROM = { LSB: ['LSB', 0], USB: ['USB', 0], CW: ['CW', 0], RTTY: ['RTTY', 0], AM: ['AM', 0], SAM: ['AM', 0], FM: ['FM', 0], NFM: ['FM', 0], DIGU: ['USB', 1], DIGL: ['LSB', 1], DFM: ['FM', 1] };
// Wide, normal and narrow passbands: how far the edges are from the dial, in Hz.
const PASS = { voice: [[100, 3100], [100, 2800], [300, 2100]], data: [[50, 3550], [100, 3000], [1250, 1750]], CW: [[-500, 500], [-200, 200], [-100, 100]], AM: [[-5000, 5000], [-4000, 4000], [-3000, 3000]] };
const passes = (mode, data) => { const p = PASS[mode] || (/SB$/.test(mode) ? PASS[data ? 'data' : 'voice'] : null); return p && mode === 'LSB' ? p.map(([a, b]) => [-b, -a]) : p; };
// Where that passband sits in the sound itself, in Hz.
const audible = (mode, lo, hi, pitch = 600) => (/^CW/.test(mode) ? [Math.max(0, pitch + lo), pitch + hi] : lo < 0 && hi > 0 ? [0, Math.max(-lo, hi)] : [Math.min(Math.abs(lo), Math.abs(hi)), Math.max(Math.abs(lo), Math.abs(hi))]);
const mhz = (hz) => (hz / 1e6).toFixed(6);
const WHY = { OUT_OF_BAND: 'that frequency is outside the bands it may transmit on', NO_TX_ASSIGNED: 'no receiver is set to transmit', OUT_OF_PA_RANGE: 'its transmitter does not cover that frequency', CLIENT_TX_INHIBIT: 'transmitting is blocked in its settings', TX_INHIBIT: 'transmitting is blocked in its settings', INHIBITED: 'transmitting is blocked in its settings', BAD_MODE: 'this mode cannot transmit' };
const SPAN = 70, RATES = [24000, 48000, 96000, 192000];      // band picture: dB shown, and the widths the radio offers
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => '0x' + n.toString(16).toUpperCase();

// The spectrum of `n` I/Q pairs in dB, lowest frequency first.
function spectrum(iq, n) {
  const re = new Float64Array(n), im = new Float64Array(n), bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let j = 0; for (let b = 0, x = i; b < bits; b++, x >>= 1) j = j << 1 | x & 1;
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / n); re[j] = iq[i * 2] * w; im[j] = iq[i * 2 + 1] * w;
  }
  for (let size = 2; size <= n; size *= 2) {
    const h = size / 2;
    for (let k = 0; k < h; k++) {
      const c = Math.cos(-2 * Math.PI * k / size), d = Math.sin(-2 * Math.PI * k / size);
      for (let i = k; i < n; i += size) { const o = i + h, x = re[o] * c - im[o] * d, y = re[o] * d + im[o] * c; re[o] = re[i] - x; im[o] = im[i] - y; re[i] += x; im[i] += y; }
    }
  }
  return Float32Array.from({ length: n }, (_, i) => { const k = (i + n / 2) % n; return 10 * Math.log10((re[k] ** 2 + im[k] ** 2) / (n * n) + 1e-20); });
}

class FlexRig extends Rig {
  constructor(model) { super(model); this.map = model.params; }
  _link(opts) { this.opts = opts; return new FlexLink(opts); }
  reset() {
    super.reset();
    Object.assign(this, { slices: {}, sent: {}, inter: {}, meters: {}, pans: {}, got: {}, dat: { A: 0, B: 0 }, clients: {}, host: 0, rx: null, txs: null, dax: null, iq: null, half: 24000, mix: null, quiet: false, hushed: null, dax0: null, claimed: 0, app: 'SmartSDR', streams: {}, lent: 0, wanted: {}, setting: {}, mid: 0, top: 192000, busy: new Map(), bandMem: {}, floorDb: null });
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
  // The radio does not always report a change back to the program that made it, so what it accepted
  // is written down here. If it did report something meanwhile, that is the truth and stays.
  _took(o, was, now) { if (o) for (const k of Object.keys(now)) if (o[k] === was[k]) o[k] = now[k]; }
  _toTx(n) {
    return this._cmd(`slice set ${n} tx=1`).then((r) => { if (r?.ok && this.slices[n] && this.slices[n].tx !== '1') { for (const k of Object.keys(this.slices)) if (this._own(this.slices[k])) this.slices[k].tx = k === String(n) ? '1' : '0'; this._roles(); } return r; });
  }
  // What a problem report may show: no names, call signs, serial numbers, addresses or typed text.
  _hide(t) {
    if (/^cwx send/.test(t)) return 'cwx send [text removed]';
    if (/^client (gui|bind|station|0x)/.test(t)) return t.split(' ').slice(0, 2).join(' ').replace(/0x\w+/, '') + ' [removed]';
    if (/^(info|version)|chassis_serial|callsign/.test(t)) return '[radio details removed]';
    return t.replace(/\b(callsign|nickname|name|serial|ip|gateway|netmask|mac|station|client_id|host|program)=\S*/g, '$1=[removed]').slice(0, 900);
  }

  // ---- joining ------------------------------------------------------------------
  async _hello() {
    const lan = this.lan, gone = () => this.lan !== lan;
    const until = async (f, ms) => { for (const end = Date.now() + ms; !gone() && !f() && Date.now() < end;) await nap(25); return !gone() && f(); };
    lan.on('status', (t) => { if (!gone()) this._status(t); });
    lan.on('message', (level, t) => { this.emit('wire', '<', this._hide('M' + level + ' ' + t), this); });
    lan.on('meters', (m) => { if (!gone()) this._readings(m); });
    lan.on('iq', (d, rate) => { if (!gone()) this._band(d, rate); });
    this._cmd('client program RigDeck'); this._cmd('keepalive enable');
    // Some radio software refuses the first and learns our address from the packet instead.
    lan.nudge(true); await this._cmd('client udpport ' + lan.udpPort); lan.nudge(true);
    for (const s of ['radio', 'client', 'tx', 'atu', 'slice', 'pan', 'meter', 'dax']) this._cmd(`sub ${s} all`);
    this._cmd('info').then((x) => { const m = /model="?([^",]+)/.exec(x?.body || ''); if (m) lan.info.name = m[1].slice(0, 30); });
    await this._cmd('meter list').then((x) => x?.ok && this._meterList(x.body));
    // Radio software before version 3 has one screen only and gives slices no owner.
    const single = () => Object.values(this.slices).some((s) => s.mode && s.client_handle === undefined);
    if (!await until(() => this._station() || single(), 2500)) return gone() ? null : 'RigDeck works alongside SmartSDR or AetherSDR. Open one of them and connect it to the radio, then press Connect here.';
    this.host = this._station() || 0;
    if (/aether/i.test(this.clients[this.host]?.program)) this.app = 'AetherSDR';
    if (this.host) await this._cmd('client bind client_id=' + this.clients[this.host].client_id);
    if (!await until(() => this._best() !== null, 2500)) return gone() ? null : `${this.app} has no slice open. Open one there, then press Connect here.`;
    this.rx = this._best();
    await until(() => this.slices[this.rx]?.mode && this.slices[this.rx]?.RF_frequency, 1000);
    if (gone()) return null;
    this._slice(this.rx);
    const s = this.state; this.patch({ vfo: 'A', cwSide: 1, freqB: s.freqB || s.freqA, modeB: s.modeB || s.modeA }); this.dat.B = this.dat.A;
    lan.info.canTx = true;
    return gone() ? null : this._sound();
  }
  // Whose screen to work with: one on this computer if there is one, or else one with a slice open.
  _station() {
    const all = Object.keys(this.clients).filter((h) => this.clients[h].client_id && +h !== this.lan.handle).map(Number);
    const here = os.hostname().split('.')[0].toLowerCase(), has = (h) => Object.values(this.slices).some((s) => parseInt(s.client_handle, 16) === h);
    const near = all.filter((h) => (this.clients[h].station || '').toLowerCase() === here);
    return near.find(has) || near[0] || all.find(has) || all[0];
  }
  // The slice selected in SmartSDR.
  _best() { const all = Object.keys(this.slices).filter((n) => this._own(this.slices[n])); return all.find((n) => this.slices[n].active === '1') ?? all[0] ?? null; }
  _own(s) { return !!s && (s.client_handle === undefined || parseInt(s.client_handle, 16) === this.host); }
  _begin() {
    const lan = this.lan;
    this._all();
    this.flush = setInterval(() => { if (Object.keys(this.got).length) { const g = this.got; this.got = {}; this.patch(g); } }, 80);
    this.deaf = setTimeout(() => {
      if (this.lan !== lan || !this.online || lan.gotAudio) return;
      this.emit('notice', lan.packets ? 'The radio is connected but sends no sound. Please use Send feedback, so this can be fixed.' : 'Nothing but commands gets through from the radio. Allow RigDeck through the firewall of this computer, for private and public networks, then connect again.');
    }, 5000);
    this._tap();
    this.emit('online');
  }
  _stop() { super._stop(); clearInterval(this.flush); clearTimeout(this.deaf); clearTimeout(this.again); clearTimeout(this.lonely); clearTimeout(this.rebind); clearTimeout(this.regrow); clearTimeout(this.push); clearTimeout(this.check); }
  disconnect() {
    const lan = this.lan;
    if (!lan) return;
    // Leave SmartSDR as it was. Only stop a transmission that RigDeck started.
    if (this.pttOwner) lan.command('xmit 0');
    this._giveBack(); this.hush(false);
    if (this.dax?.ours && this.slices[this.dax.n]) lan.command(`slice set ${this.dax.n} dax=0`);
    if (this.iq?.ours && this.pans[this.iq.pan]) lan.command(`display pan set ${hex(this.iq.pan)} daxiq_channel=0`);
    for (const s of [lan.rx, lan.iq, lan.tx]) if (s) lan.command('stream remove ' + hex(s));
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
        if (n === this.rx && this.online) this._lost();
        this._roles();
      } else {
        // Another slice was selected in SmartSDR.
        if (this.online && f.active === '1' && n !== this.rx && this._own(s) && !this.state.ptt) this._follow(n);
        this._slice(n);
        if (this.online && n === this.rx && (f.dax !== undefined || f.pan !== undefined)) {
          // The radio takes a channel off a slice and puts it back by itself when a stream joins. Only believe it if it lasts.
          clearTimeout(this.rebind);
          if (f.dax === '0' && this.dax?.n === n) this.rebind = setTimeout(() => this._tap(), 500); else this._tap();
        }
        if (n === this.hushed && f.audio_mute === '0') this.hushed = null;      // turned back on by hand
      }
    } else if (w[0] === 'transmit' && w[1] !== 'band') {
      Object.assign(this.sent, f);
      this._fields('transmit', this.sent);
    } else if (w[0] === 'interlock') { if (f.state || f.reason || f.tx_client_handle) { Object.assign(this.inter, { reason: '' }, f); this._inter(); } }
    else if (w[0] === 'atu') { if (f.status !== undefined && !this._keep('tuner')) this.patch({ tuner: /IN_PROGRESS/.test(f.status) || f.status === '2' ? 2 : /SUCCESSFUL|TUNE_OK/.test(f.status) ? 1 : 0 }); }
    else if (w[0] === 'display' && w[1] === 'pan') { const id = parseInt(w[2], 16); if (w[3] === 'removed') delete this.pans[id]; else { Object.assign(this.pans[id] ||= {}, f); if (this.online && id === parseInt(this.slices[this.rx]?.pan, 16) && (f.daxiq_channel !== undefined || (!this.iq && !this.told))) this._tap(); } }
    else if (w[0] === 'stream') this._stream(parseInt(w[1], 16), w[2] === 'removed' ? null : f);
    else if (w[0] === 'meter') { if (w[2] === 'removed') delete this.meters[+w[1]]; else this._meterList(t.slice(6)); }
    else if (w[0] === 'client') {
      const h = parseInt(w[1], 16);
      if (w[2] !== 'disconnected') { if (h) Object.assign(this.clients[h] ||= {}, f); return; }
      delete this.clients[h];
      if (h === this.host && h) this.lan._fail(`${this.app} was closed. Open it again, then press Connect here.`);
    }
  }
  // Every program's streams are reported to all. Loading a profile removes ours, so they are opened again.
  _stream(id, f) {
    const lan = this.lan;
    if (f) { Object.assign(this.streams[id] ||= {}, f); return; }
    delete this.streams[id];
    if (!id || !this.online) return;
    if (id === lan.tx) { lan.tx = 0; this.claimed = 0; }
    else if (id === lan.rx) lan.rx = 0;
    else if (id === lan.iq) { lan.iq = 0; if (this.iq) this.iq.dead = true; }
    else return;
    clearTimeout(this.regrow); this.regrow = setTimeout(() => this._tap(), 400);
  }
  // A value the operator just moved must not be pulled back, but what the radio said meanwhile still counts later.
  _keep(key) {
    if (!this._held(key)) return false;
    this.again ||= setTimeout(() => { this.again = null; if (this.online) this._all(); }, 650);
    return true;
  }
  _follow(n) {
    this.rx = n;
    for (const k of ['freqA', 'freqB', 'modeA', 'modeB', 'filter']) this.recent.delete(k);
    clearTimeout(this.lonely);
    if (this.quiet) { this.hush(false); this.hush(true); }
    this._tap();
  }
  // Loading a profile or changing band can close a slice and open the next at once.
  _lost() {
    this.rx = this._best();
    if (this.rx !== null) { this._follow(this.rx); return this._slice(this.rx); }
    clearTimeout(this.lonely);
    this.lonely = setTimeout(() => { if (this.online && this.rx === null) this.lan._fail(`The slice was closed in ${this.app}. Open one there, then press Connect here.`); }, 4000);
  }
  // Another slice of this station that transmits on the same band is a split.
  _roles() {
    const rx = this.slices[this.rx], n = Object.keys(this.slices).find((k) => k !== this.rx && this.slices[k].tx === '1' && this._own(this.slices[k]) && Math.abs(this.slices[k].RF_frequency - rx?.RF_frequency) < 0.5) ?? null;
    if (n === this.txs) return;
    this.txs = n; this.patch({ split: n !== null });
    if (n !== null) this._slice(n);
  }
  _all() { for (const n of Object.keys(this.slices)) this._slice(n); this._fields('transmit', this.sent); this._inter(); }
  _slice(n) {
    if (n !== this.rx && this.rx !== null) this._roles();
    const s = this.slices[n], st = this.state, v = n === this.rx ? st.vfo : n === this.txs ? this._other() : null;
    if (!v) return;
    const hz = Math.round(+s.RF_frequency * 1e6), m = FROM[s.mode?.toUpperCase()] || (s.mode && ['USB', 0]);
    if (hz > 0 && !this._keep('freq' + v)) this.patch({ ['freq' + v]: hz });
    if (m && !this._keep('mode' + v)) { this.dat[v] = m[1]; this.patch({ ['mode' + v]: m[0], ...(n === this.rx ? { data: m[1] } : {}) }); }
    if (n !== this.rx) return;
    this._roles(); this._aim();
    const p = passes(m?.[0], m?.[1]);
    if (p && s.filter_hi !== undefined && !this._keep('filter')) { const w = s.filter_hi - s.filter_lo, d = p.map(([a, b]) => Math.abs(b - a - w)); this.patch({ filter: d.indexOf(Math.min(...d)) + 1 }); }
    if (s.filter_hi !== undefined && s.mode) { const [passLo, passHi] = audible(s.mode, +s.filter_lo, +s.filter_hi, +this.sent.pitch || 600); this.patch({ passLo, passHi }); }
    if (/^ANT\d/.test(s.rxant || '')) this.patch({ ant: s.rxant[3] - 1 });
    this._fields('slice', s);
  }
  _fields(where, f) {
    const p = {};
    for (const [k, c] of Object.entries(this.map)) if (c.on === where && f[c.field] !== undefined && f[c.field] !== '' && !this._keep(k)) p[k] = c.dec(f[c.field]);
    this.patch(p);
  }
  // On the air from this station, whether RigDeck or SmartSDR keyed it.
  get _who() { return parseInt(this.inter.tx_client_handle, 16) || 0; }
  _us(h) { return !h || h === this.lan?.handle || h === this.host || !this.host; }
  get _tx() { return this.inter.state === 'TRANSMITTING' && this._us(this._who); }
  _inter() {
    if (!this._keep('ptt') && this.inter.state) {
      this._pttSeen(this._tx || (!!this.pttOwner && this.inter.state === 'PTT_REQUESTED'));
      if (!this.state.ptt && this.online) this._catchUp();
    }
  }
  // Another slice may have been selected while transmitting.
  _catchUp() { const n = this._best(); if (n !== null && n !== this.rx && this.slices[n].active === '1') { this._follow(n); this._slice(n); } }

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

  // ---- sound and band picture -------------------------------------------------------------
  // Both come over DAX, as for any program beside SmartSDR. A channel already chosen there is shared.
  async _tap() {
    if (this.tapping) { this.tapMore = true; return; }
    this.tapping = true;
    try { do { this.tapMore = false; if (this.rx !== null) { await this._sound(); await this._scope(); } } while (this.tapMore && this.online); } finally { this.tapping = false; }
  }
  async _sound() {
    const lan = this.lan, n = this.rx, s = this.slices[n], old = this.dax, set = +s?.dax || 0;
    if (!s || (old?.n === n && old.ch === set && lan.rx)) return null;
    if (old?.ours && old.n !== n && this.slices[old.n]) this._cmd(`slice set ${old.n} dax=0`);
    const used = Object.entries(this.slices).filter(([k]) => k !== n && !(old?.ours && k === old.n)).map(([, x]) => +x.dax), ch = set || [1, 2, 3, 4, 5, 6, 7, 8].find((c) => !used.includes(c)) || 1;
    this.dax = { n, ch, ours: !set || (!!old?.ours && old.n === n && old.ch === ch) };
    if (!set) { await this._cmd(`slice set ${n} dax=${ch}`); if (this.lan === lan) s.dax = String(ch); }
    this.claimed = 0;
    if (old?.ch === ch && lan.rx) return null;
    if (lan.rx) { this._cmd('stream remove ' + hex(lan.rx)); lan.rx = 0; }
    const r = await this._cmd('stream create type=dax_rx dax_channel=' + ch);
    if (this.lan !== lan) return null;
    lan.listen(r?.ok ? parseInt(r.body, 16) || 0 : 0);
    // Some radio software only joins slice and stream when the channel is set once more.
    const got = lan.gotAudio;
    clearTimeout(this.push);
    this.push = setTimeout(() => { if (this.lan === lan && lan.gotAudio === got && !this.state.ptt && this.slices[n] && this.dax?.n === n) this._cmd(`slice set ${n} dax=${ch}`); }, 1000);
    return lan.rx ? null : `The radio would not share the sound of this slice${r ? ` (code ${r.code})` : ''}. Try again.`;
  }
  // The middle of the picture: that of the panadapter, or nearer the slice if it would fall outside.
  _aim() {
    const c = Math.round(this.pans[this.iq?.pan]?.center * 1e6) || 0, f = Math.round(this.slices[this.rx]?.RF_frequency * 1e6) || 0;
    if (!c || !f) return 0;
    const seen = (m) => Math.abs(f - m) <= this.half * 0.9, room = Math.max(0, this.top / 2 - this.half), was = this._rate();
    if (seen(c)) this.mid = c; else if (!seen(this.mid) || Math.abs(this.mid - c) > room) this.mid = Math.max(c - room, Math.min(c + room, f));
    if (this.iq.ours && this.lan?.iq && this._rate() !== was) this._setRate();
    return this.mid;
  }
  _rate() { const c = Math.round(this.pans[this.iq?.pan]?.center * 1e6) || 0, need = this.half + (c && this.mid ? Math.min(Math.abs(this.mid - c), 96000) : 0); return RATES.find((r) => r <= this.top && r / 2 >= need) || this.top; }
  // After tuning from here, the slice has to be in view in the other program too.
  _see(n) {
    const s = this.slices[n], id = parseInt(s?.pan, 16), p = this.pans[id], f = +s?.RF_frequency, off = Math.abs(f - p?.center);
    if (!(off >= 0) || n !== this.rx || (off <= (+p.bandwidth || 0.2) / 2 && off * 1e6 <= this.top / 2)) return;
    const was = { center: p.center }; this._cmd(`display pan set ${hex(id)} center=${mhz(f * 1e6)}`, 'center').then((r) => { if (r?.ok) { this._took(p, was, { center: mhz(f * 1e6) }); this._aim(); } });
  }
  async _scope() {
    const lan = this.lan, pan = parseInt(this.slices[this.rx]?.pan, 16) || 0, old = this.iq, p = this.pans[pan], set = +p?.daxiq_channel || 0;
    if (old && !old.dead && old.pan === pan && old.ch === set) return;
    const kept = !!old?.ours && old.pan === pan && old.ch === set;
    if (old) { if (old.ours && old.pan !== pan && this.pans[old.pan]) this._cmd(`display pan set ${hex(old.pan)} daxiq_channel=0`); if (lan.iq) this._cmd('stream remove ' + hex(lan.iq)); }
    lan.iq = 0; this.iq = null; this.mix = null;
    if (!p) return;
    const used = Object.entries(this.pans).filter(([k]) => +k !== pan && !(old?.ours && +k === old.pan)).map(([, x]) => +x.daxiq_channel);
    let ch = 0, r = null;
    for (const c of set ? [set] : [1, 2, 3, 4].filter((x) => !used.includes(x))) { r = await this._cmd('stream create type=dax_iq daxiq_channel=' + c); if (this.lan !== lan) return; if (r?.ok) { ch = c; break; } }
    const id = ch ? parseInt(r.body, 16) || 0 : 0;
    if (!id) return this._noScope();
    lan.iq = id; this.iq = { pan, ch, ours: !set || kept };
    if (set && !kept) return;
    this._setRate();
    if (set) return;
    // Radio software differs in which of these it takes.
    const w = parseInt(p.waterfall, 16);
    for (const t of [`display pan set ${hex(pan)} daxiq_channel=${ch}`, w && `display panafall set ${hex(w)} daxiq_channel=${ch}`, `dax iq set ${ch} pan=${hex(pan)} rate=${this._rate() / 1000}`]) {
      if (t && (await this._cmd(t))?.ok) { if (this.lan === lan && this.pans[pan]) this.pans[pan].daxiq_channel = String(ch); return; }
      if (this.lan !== lan) return;
    }
    this._cmd('stream remove ' + hex(id)); lan.iq = 0; this.iq = null; this._noScope();
  }
  _noScope() { if (!this.told) this.emit('notice', 'The radio has no DAX IQ channel free for the band scope. Everything else works.'); this.told = true; }
  setScopeSpan(half) {
    if (!(half > 0)) return;
    const was = this._rate(); this.half = half; this.mix = null;
    if (this.online && this.iq?.ours && this._rate() !== was) return this._setRate();
  }
  async _setRate() {
    const lan = this.lan, id = hex(lan.iq), r = this._rate();
    // Written in Hz or in kHz, depending on the radio software. Smaller models stop at 96 kHz.
    for (const t of [r, r / 1000, ...(r > 96000 ? [96000, 96] : [])]) { const x = await this._cmd(`stream set ${id} daxiq_rate=${t}`, 'iq'); if (!x || this.lan !== lan) return; if (x.ok) { if (r > 96000 && t <= 96000 && t !== r / 1000) this.top = 96000; return; } }
  }
  _band(d, rate) {
    const p = this.pans[this.iq?.pan], c = Math.round(p?.center * 1e6), n = rate > 48000 ? 4096 : 2048, now = Date.now();
    if (!c) return;
    let m = this.mix;
    if (m?.rate !== rate || m.c !== c) m = this.mix = { rate, c, iq: new Float32Array(n * 2), at: 0, shown: 0, y: null };
    if (!m.at && now - m.shown < 70) return;
    for (let i = 0; i + 8 <= d.length && m.at < n * 2; i += 4) m.iq[m.at++] = d.readFloatLE(i) / 32768;
    if (m.at < n * 2) return;
    m.at = 0; m.shown = now;
    const y = spectrum(m.iq, n); m.y = m.y ? y.map((v, i) => m.y[i] * 0.4 + v * 0.6) : y;
    // Only the part asked for, in at most about a thousand points.
    const half = Math.min(this.half, rate / 2), room = rate / 2 - half, mid = Math.max(c - room, Math.min(c + room, this._aim() || c)), from = Math.max(0, Math.round((mid - c - half) / rate * n + n / 2)), show = Math.min(n - from, Math.round(2 * half / rate * n)), by = Math.ceil(show / 1200), out = new Float32Array(Math.floor(show / by)).fill(-300);
    for (let i = 0; i < out.length * by; i++) out[i / by | 0] = Math.max(out[i / by | 0], m.y[from + i]);
    // Keep the noise near the bottom whatever the band or antenna.
    const low = Float32Array.from(out).sort()[out.length >> 2];
    if (!this.state.ptt) this.floorDb = this.floorDb === null || Math.abs(low - this.floorDb) > 15 ? low : this.floorDb + (low - this.floorDb) * 0.1;
    const base = (this.floorDb ?? low) - 6, max = this.model.scope.max;
    this.emit('scope', { lo: Math.round(mid - half), hi: Math.round(mid + half), mode: 0, max, data: Buffer.from(out.map((v) => Math.max(0, Math.min(max, (v - base) / SPAN * max)))) });
  }
  // RADE replaces what is heard, so its raw signal is silenced in SmartSDR while it is on.
  hush(on) {
    if (on === this.quiet) return;
    this.quiet = on;
    if (!this.lan || (on && this.rx === null)) return;
    if (on && this.hushed === null && this.slices[this.rx]?.audio_mute === '0') { this.hushed = this.rx; this.slices[this.rx].audio_mute = '1'; this._cmd(`slice set ${this.rx} audio_mute=1`); this._fields('slice', this.slices[this.rx]); }
    if (!on && this.hushed !== null) { const n = this.hushed; this.hushed = null; if (this.slices[n]) { this.slices[n].audio_mute = '0'; this._cmd(`slice set ${n} audio_mute=0`); if (n === this.rx) this._fields('slice', this.slices[n]); } }
  }

  // ---- operator actions --------------------------------------------------------------------
  _other() { return this.state.vfo === 'A' ? 'B' : 'A'; }
  // The radio has slices, not VFOs. VFO A and B share the selected one, unless another slice is the transmitter of a split.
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
    // Every step of a turning wheel comes here; only the last one counts.
    const s = this.slices[n], was = { RF_frequency: s.RF_frequency }, job = this.wanted[n] = { from: this.wanted[n]?.from ?? was.RF_frequency }, lan = this.lan, to = mhz(hz);
    return this._cmd(`slice tune ${n} ${to} autopan=1`, 'tune' + n).then((x) => {
      if (this.wanted[n] !== job || this.lan !== lan) return;
      delete this.wanted[n];
      if (!x) return;
      if (!x.ok) { this.recent.delete('freq' + vfo); this._slice(n); return this.emit('notice', x.code === '50000068' ? 'The slice is locked. Unlock it to tune.' : 'The radio cannot tune there.'); }
      this._took(s, { RF_frequency: job.from }, { RF_frequency: to }); this._slice(n);
      clearTimeout(this.check);
      this.check = setTimeout(async () => {
        if (this.lan !== lan || this.wanted[n] || this.slices[n] !== s || this.state.ptt) return;
        // On a jump to another band the radio may put back the frequency last used there. Ask once more.
        if (Math.abs(hz / 1e6 - job.from) > 0.5 && Math.abs(s.RF_frequency - hz / 1e6) > 2e-6) { const had = { RF_frequency: s.RF_frequency }, y = await this._cmd(`slice tune ${n} ${to} autopan=1`, 'tune' + n); if (y?.ok && this.lan === lan) { this._took(s, had, { RF_frequency: to }); this._slice(n); } }
        if (this.lan === lan) this._see(n);
      }, 350);
    });
  }
  async setMode(mode, filter = null, vfo = this.state.vfo, data = null) {
    if (!this.online || !TO[mode]) return;
    const mine = vfo === this.state.vfo, n = this._sliceOf(vfo), had = this.state['mode' + vfo];
    const d = TO[mode][0] === TO[mode][1] ? 0 : data ?? (mode === had ? this.dat[vfo] : 0), p = passes(mode, d);
    this.dat[vfo] = d;
    if (n !== null) { this._hold('mode' + vfo); if (filter && mine) this._hold('filter'); }
    this.patch({ ['mode' + vfo]: mode, ...(mine ? { data: d, ...(filter ? { filter } : {}) } : {}) });
    if (n === null) return;
    const s = this.slices[n], was = { ...s }, w = filter && p?.[filter - 1], name = TO[mode][d];
    const jobs = [this._cmd(`slice set ${n} mode=${name}`, 'mode' + n).then((r) => { if (r?.ok && this.state['mode' + vfo] === mode && this.dat[vfo] === d) this._took(s, was, { mode: name }); })];
    if (w) jobs.push(this._cmd(`filt ${n} ${w.join(' ')}`, 'filt' + n).then((r) => { if (r?.ok) this._took(s, was, { filter_lo: String(w[0]), filter_hi: String(w[1]) }); }));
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
    const o = c.on === 'slice' ? this.slices[this.rx] : this.sent, was = { [c.field]: o?.[c.field] }, mine = this.setting[key] = { from: this.setting[key]?.from ?? was };
    return this._cmd(c.cmd(t, this.rx), 'set:' + key).then((r) => {
      if (r && !r.ok) { this.recent.delete(key); this._all(); }
      if (this.setting[key] !== mine) return;
      delete this.setting[key]; if (r?.ok) this._took(o, mine.from, { [c.field]: t });
    });
  }
  // Split is made of two slices, and those belong to SmartSDR. RigDeck only moves the transmitter between them.
  async _split(on) {
    if (this.state.ptt || this.busyVfo || on === !!this.state.split) return;
    this.busyVfo = true;                 // keying waits until this is settled
    try {
      const f = +this.slices[this.rx]?.RF_frequency, n = on ? Object.keys(this.slices).find((k) => k !== this.rx && this._own(this.slices[k]) && Math.abs(this.slices[k].RF_frequency - f) < 0.5) : this.rx;
      if (n === undefined || n === null) return this.emit('notice', `For split, open a second slice in ${this.app} and choose TX on it.`);
      const r = await this._toTx(n);
      if (!r?.ok) this.emit('notice', 'The radio did not change split.');
    } finally { this.busyVfo = false; }
  }
  setAntenna(n) { if (!this.online || this.state.ptt) return; this.patch({ ant: n }); for (const s of [this.rx, this.txs]) if (s !== null) { const o = this.slices[s], was = { ...o }, a = 'ANT' + (n + 1); this._cmd(`slice set ${s} rxant=${a} txant=${a}`).then((r) => { if (r?.ok) this._took(o, was, { rxant: a, txant: a }); }); } }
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
    const lan = this.lan;
    if (!on) {
      // Let the radio play out the sound it already has, or the last word is cut.
      const left = lan.stopTx();
      if (left) await nap(left);
      if (this.pttOwner) return { ok: true };         // keyed again meanwhile
      const r = await this._cmd('xmit 0');
      for (let i = 0; i < 50 && this._tx && this.online && !this.pttOwner; i++) await nap(10);
      if (!this.pttOwner && !this._tx) { this._giveBack(); this._catchUp(); }
      return this._tx && !this.pttOwner ? null : r;
    }
    if (this.inter.state === 'TRANSMITTING' && !this._us(this._who)) { this.emit('notice', 'Another station is transmitting with this radio.'); return { ok: false }; }
    const n = this.txs ?? this.rx;
    if (n === null) return { ok: false };
    if (audio) {
      // Sound from this computer. The transmit stream is opened only now, so other DAX programs keep theirs until RigDeck needs it.
      if (!lan.tx) { const r = await this._cmd('stream create type=dax_tx'); if (this.lan !== lan) return null; lan.tx = r?.ok ? parseInt(r.body, 16) || 0 : 0; if (!lan.tx) { this.emit('notice', 'The radio would not take sound from this computer.'); return { ok: false }; } }
      if (!this.pttOwner) return null;
      if (!this.claimed) { this._cmd(`dax audio set ${this.dax?.ch || 1} slice=${n} tx=1`); this.claimed = 1; }
      // The radio listens to one transmit stream at a time, and other programs choose theirs whenever they like.
      this.lent ||= +Object.keys(this.streams).find((k) => +k !== lan.tx && this.streams[k].type === 'dax_tx' && this.streams[k].tx === '1') || 0;
      this._cmd(`stream set ${hex(lan.tx)} tx=1`);
      if (this.sent.dax !== '1') { this.dax0 = this.sent.dax ?? '0'; this._cmd('transmit set dax=1'); this.sent.dax = '1'; }
    }
    if (this.slices[n]?.tx !== '1') this._toTx(n);
    this.inter.reason = '';
    if (audio) lan.startTx();
    const r = await this._cmd('xmit 1');
    for (let i = 0; r?.ok && i < 150 && this.online; i++) {
      if (!this.pttOwner) return null;                // let go while keying
      if (this._tx) return { ok: true };
      if (WHY[this.inter.reason]) break;
      await nap(10);
    }
    if (!this.pttOwner) return null;
    lan.stopTx(); this._cmd('xmit 0'); this._giveBack();
    if (WHY[this.inter.reason]) this.emit('notice', `The radio will not transmit: ${WHY[this.inter.reason]}.`);
    return { ok: false };
  }
  // The microphone chosen in SmartSDR works again after every over, and so does the transmit sound of another program.
  _giveBack() {
    if (this.lent && this.lan) { const id = this.lent; this.lent = 0; if (this.streams[id]) this._cmd(`stream set ${hex(id)} tx=1`); }
    if (this.dax0 === null || !this.lan) return; const v = this.dax0; this.dax0 = null; if (v !== '1') { this.sent.dax = v; this._cmd('transmit set dax=' + v); }
  }
  sendAudio(pcm) { this.lan?.sendAudio(pcm); }
}
FlexRig.prototype.selectBand = CatRig.prototype.selectBand;

module.exports = { FlexRig, FROM, TO, spectrum, audible };
