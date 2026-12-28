'use strict';
// Yaesu and Kenwood radios: short text commands ending in ";". Reads are
// answered with the same letters; changes are not answered at all.
const { Rig } = require('./rig');
const { widthsFor } = require('./civ');

const REPLY_MS = 350, WRITE_MS = 25, REFUSE_MS = 200;
const ERR = new Set(['?', 'E', 'O', 'N']);

class CatRig extends Rig {
  constructor(model) {
    super(model);
    this.cat = model.cat;
    this.text = '';
    this.refused = new Map();
    this.slow = Object.keys(this.cat).filter((k) => !this.cat[k].ro);
    this.codes = Object.fromEntries(Object.entries(model.modeCodes).reverse().map(([c, [m, d]]) => [m + d, c]));
    this.bandMem = {};
    this.txGauges = [...new Set(['poMeter', ...model.gauges.map((g) => g.key)])].filter((k) => this.cat[k]);
  }
  get yaesu() { return this.model.family === 'yaesu'; }

  // ---- wire -----------------------------------------------------------
  _pump() {
    if (this.inflight || !this.queue.length || !this.lan) return;
    const job = this.inflight = this.queue.shift();
    this.emit('wire', '>', job.body, this);
    this.lan.sendCiv(Buffer.from(job.body, 'latin1'));
    if (job.write) job.timer = setTimeout(() => this._finish({ ok: true }), job.wait || WRITE_MS);
    else job.timer = setTimeout(() => this._finish(null), REPLY_MS);
  }
  // A change. Nothing comes back, so it only has to wait its turn.
  // With `wait`, nothing else is sent for that long, so a refusal can only be about this.
  _write(cmd, key = null, wait = 0) {
    const p = this._ask(cmd, 0, key);
    const job = this.queue.find((q) => q.promise === p) || this.inflight;
    if (job?.promise === p) {
      job.write = true; job.wait = wait;
      if (job === this.inflight) { clearTimeout(job.timer); job.timer = setTimeout(() => this._finish({ ok: true }), wait || WRITE_MS); }
    }
    return p;
  }
  _bytes(b) {
    this.text += b.toString('latin1');
    for (let i; (i = this.text.indexOf(';')) >= 0;) {
      const m = this.text.slice(0, i).replace(/^[\s\0]+/, '');
      this.text = this.text.slice(i + 1);
      if (m) this._message(m);
    }
    if (this.text.length > 2000) this.text = '';
  }
  _message(m) {
    const job = this.inflight;
    this.emit('wire', '<', m + ';', this);
    if (ERR.has(m)) { if (job && (!job.write || job.wait)) this._finish({ ok: false }); return; }
    this._parse(m);
    if (job && !job.write && m.startsWith(job.body.slice(0, -1))) this._finish({ ok: true, body: m });
  }

  _parse(m) {
    const s = this.state, md = this.model, f = /^F([AB])(\d{8,11})$/.exec(m);
    if (f) { if (!this._held('freq' + f[1])) this.patch({ ['freq' + f[1]]: +f[2] }); return; }
    const mode = this.yaesu ? /^MD([01])(\w)$/.exec(m) : md.om ? /^OM([01])(\w)$/.exec(m) : /^MD()(\w)$/.exec(m);
    if (mode) {
      const got = md.modeCodes[mode[2].toUpperCase()]; if (!got) return;
      // Yaesu numbers the VFOs; Kenwood's 0 is whichever one is in use.
      const v = this.yaesu ? (mode[1] === '1' ? 'B' : 'A') : mode[1] === '1' ? this._other() : s.vfo;
      if (this._held('mode' + v)) return;
      this.patch({ ['mode' + v]: got[0], ...(v === s.vfo && (this.yaesu || md.om) ? { data: got[1] } : {}) });
      return;
    }
    if (!this.yaesu) {
      if (/^DA\d$/.test(m)) { if (!this._held('data')) this.patch({ data: +m[2] }); return; }
      if (/^FR[01]$/.test(m)) { this.frSeen = m[2]; if (!this._held('vfo')) this.patch({ vfo: m[2] === '1' ? 'B' : 'A' }); return; }
      if (/^FT[01]$/.test(m)) { if (!md.tb && this.frSeen !== undefined && !this._held('split')) this.patch({ split: m[2] !== this.frSeen }); return; }
      if (/^TB[01]$/.test(m)) { if (!this._held('split')) this.patch({ split: m[2] === '1' }); return; }
      if (m.startsWith('IF') && m.length >= 35) return this._txSeen(m[28] !== '0');
      const r = /^RM(\d)(\d{4})$/.exec(m);
      if (r) { const k = md.rm[r[1]]; if (k) this.patch({ [k]: +r[2] }); return; }
    } else {
      if (/^RI0\d{7}$/.test(m)) return;                                    // read in _follow
      if (/^TX[012]$/.test(m)) return this._txSeen(m[2] !== '0');
      if (/^VS[01]$/.test(m)) { if (!this._held('vfo')) this.patch({ vfo: m[2] === '1' ? 'B' : 'A' }); return; }
      if (md.st ? /^ST[012]$/.test(m) : /^FT[01]$/.test(m)) { if (!this._held('split')) this.patch({ split: m[2] !== '0' }); return; }
    }
    for (const [k, c] of Object.entries(this.cat)) {
      if (!m.startsWith(c.cmd)) continue;
      const d = m.slice(c.cmd.length, c.cmd.length + c.len);
      if (d.length !== c.len || !/^\d+$/.test(d)) continue;
      const key = k === 'sMeter' && !this.yaesu && s.ptt ? 'poMeter' : k;   // one meter, two jobs
      if (key === 'tuner' && this.tuneRun) return;                         // _follow knows better
      if (!this._held(key)) this.patch({ [key]: c.dec(d) });
      return;
    }
  }
  _txSeen(on) { this.rawTx = on; if (!this._held('ptt')) this._pttSeen(on); }
  _other() { return this.state.vfo === 'A' ? 'B' : 'A'; }

  // ---- reading ----------------------------------------------------------
  async _hello() {
    for (let i = 0; i < 4 && this.lan; i++) {
      const r = await this._ask('ID;', 0);
      if (!r?.ok) continue;
      const id = r.body.slice(2);
      if (!this.model.ids.includes(id)) return `That port has a different radio on it (it answers "${id}", not as a ${this.model.name}). Choose the right model.`;
      return null;
    }
    return `No answer from the ${this.model.name} on this port. Check the port, and that the speed matches the radio's ${this.yaesu ? 'CAT RATE' : 'USB baud rate'} menu.`;
  }
  _pttQuery() { return this._ask(this.yaesu ? 'TX;' : 'IF;', 1, 'ptt'); }
  read(key, prio = 2) {
    const c = this.cat[key];
    if (!c || (key === 'filterWidth' && !this._widths())) return Promise.resolve(null);
    const cmd = !this.yaesu && key === 'poMeter' ? this.cat.sMeter.cmd : c.cmd;
    return this._ask(cmd + ';', prio, 'get:' + key).then((r) => {
      // One refusal may belong to the change sent just before, so wait for two.
      const no = this.refused.get(key) || 0;
      this.refused.set(key, r && !r.ok ? no + 1 : 0);
      if (r && !r.ok && no) { this.unsupported.set(key, Date.now() + 15000); this.patch({ unsupported: [...this.unsupported.keys()] }); }
      else if (r?.ok && this.unsupported.delete(key)) this.patch({ unsupported: [...this.unsupported.keys()] });
      return r;
    });
  }
  _widths() { const s = this.state; return widthsFor(this.model.widths, s['mode' + s.vfo], s.data); }
  // Every mode has a width of its own, so ask again as soon as the mode changes.
  _widthNow() {
    const s = this.state, now = [s.vfo, s['mode' + s.vfo], s.data].join();
    if (!this.cat.filterWidth || now === this.widthOf) return;
    this.widthOf = now; this.refused.delete('filterWidth'); this.recent.delete('filterWidth');
    if (this.unsupported.delete('filterWidth')) this.patch({ unsupported: [...this.unsupported.keys()] });
    this.read('filterWidth', 1);
  }
  _readModes(prio) {
    const md = this.model;
    if (this.yaesu) { this._ask('MD0;', prio, 'modeA'); if (md.modeB) this._ask('MD1;', prio, 'modeB'); }
    else if (md.om) { this._ask('OM0;', prio, 'modeA'); this._ask('OM1;', prio, 'modeB'); }
    else { this._ask('MD;', prio, 'modeA'); this._ask('DA;', prio, 'data'); }
  }
  _readVfo(prio) {
    const md = this.model;
    if (this.yaesu) { if (md.vs) this._ask('VS;', prio, 'vfo'); this._ask(md.st ? 'ST;' : 'FT;', prio, 'split'); }
    else { if (md.fr) this._ask('FR;', prio, 'vfo'); this._ask(md.tb ? 'TB;' : 'FT;', prio, 'split'); }
  }

  async _begin() {
    if (this.model.om) for (const n of Object.keys(this.model.rm)) this._write(`RM${n}1;`, 'rm' + n);
    this._readVfo(0); this._ask('FA;', 0, 'freqA'); this._ask('FB;', 0, 'freqB'); this._readModes(0); this._pttQuery();
    for (const k of this.slow) this.read(k, 2);
    this.slowAt = 0;
    let n = 0;
    this.poll = setInterval(() => {
      if (this.queue.length > 10) return;
      n++;
      this._widthNow();
      const tx = this.state.ptt;
      if (!tx) { this.read('sMeter', 1); if (this.cat.tempMeter && n % 20 === 0) this.read('tempMeter', 2); }
      else if (this.yaesu) this.read(this.txGauges[n % this.txGauges.length], 1);
      else { this._ask(this.cat.sMeter.cmd + ';', 1, 'get:sMeter'); this._ask('RM;', 1, 'rm'); }
      if (n % 2 === 0) { this._ask(this.state.vfo === 'B' ? 'FB;' : 'FA;', 1, 'freq' + this.state.vfo); this._pttQuery(); }
      if (n % 6 === 0) { const o = this._other(); this._ask(`F${o};`, 2, 'freq' + o); this._readModes(1); this._readVfo(1); }
      if (n % 3 === 0 && this.slow.length) {
        const k = this.slow[this.slowAt++ % this.slow.length];
        if ((this.unsupported.get(k) || 0) < Date.now()) this.read(k, 2);
      }
    }, 90);
    this.emit('online');
  }
  syncVfos() { this._readVfo(1); }

  // ---- operator actions ---------------------------------------------------
  setFreq(hz, vfo = this.state.vfo) {
    if (!this.online || !Number.isFinite(hz)) return;
    hz = Math.max(this.model.fmin, Math.min(this.model.fmax, Math.round(hz)));
    if (this.state.ptt && vfo !== this.state.vfo) return;
    this._hold('freq' + vfo);
    this.patch({ ['freq' + vfo]: hz });
    return this._write(`F${vfo}${String(hz).padStart(this.model.fdigits, '0')};`, 'set:freq' + vfo);
  }
  async setMode(mode, _filter = null, vfo = this.state.vfo, data = null) {
    if (!this.online || !this.model.modes.includes(mode)) return;
    const mine = vfo === this.state.vfo, md = this.model;
    if (!mine && !md.modeB) return this.emit('notice', `The ${md.name} can only change the mode of the VFO in use.`);
    // Picking the mode already in use must not drop out of its data version.
    let d = data ?? (mine && mode === this.state['mode' + vfo] ? this.state.data || 0 : 0);
    const split = !this.yaesu && !md.om;                            // TS-590: data is its own switch
    if (d && !split && !this.codes[mode + 1]) d = 0;
    const c = this.codes[mode + (split ? 0 : d)];
    if (!c) return;
    this._hold('mode' + vfo); if (mine) this._hold('data');
    this.patch({ ['mode' + vfo]: mode, ...(mine ? { data: d } : {}) });
    if (this.yaesu) await this._write(`MD${vfo === 'B' && md.modeB ? 1 : 0}${c};`, 'set:mode' + vfo);
    else if (md.om) await this._write(`OM${mine ? 0 : 1}${c};`, 'set:mode' + vfo);
    else { await this._write(`MD${c};`, 'set:mode'); if (['LSB', 'USB', 'FM'].includes(mode)) await this._write(`DA${d};`, 'set:data'); }
  }
  setData(n) {
    const mode = this.state['mode' + this.state.vfo];
    return ['LSB', 'USB', 'AM', 'FM'].includes(mode) ? this.setMode(mode, null, this.state.vfo, n ? 1 : 0) : undefined;
  }
  set(key, value) {
    if (!this.online) return;
    if (key === 'ptt') return this.setPtt(value, 'app');
    if (key === 'split') return this._setSplit(!!value);
    const c = this.cat[key];
    if (!c || c.ro) return;
    if (key === 'filterWidth') { const list = this._widths(); if (!list || !(value >= 0)) return; value = Math.min(list.length, Math.round(value)); }
    if (key === 'tuner') { if (value !== 2) this.tuneRun = null; else if (this.tuneRun) return; }
    const d = String(c.enc(value)).padStart(c.len, '0');
    this._hold(key);
    this.patch({ [key]: c.dec(d) });
    if (key === 'tuner' && value === 2) return this._tune(c);
    return this._write(c.cmd + d + ';', 'set:' + key);
  }
  // A radio can refuse to tune. Switch its tuner on and ask once more, then say so.
  async _tune(c) {
    const go = () => this._write(c.cmd + c.enc(2) + ';', 'set:tuner', REFUSE_MS);
    let r = await go();
    if (r && !r.ok && this.online) { await this._write(c.cmd + c.enc(1) + ';', 'set:tuner', REFUSE_MS); if (this.online) r = await go(); }
    if (!this.online) return;
    if (r && !r.ok) { this.emit('notice', `The ${this.model.name} refused to start its antenna tuner.`); this.recent.delete('tuner'); return this.read('tuner', 1); }
    if (this.model.status && this.state.tuner === 2) return this._follow();
    setTimeout(() => this.read('tuner', 1), 1500);
  }
  // The radio says when its tuner is at work. Watch until it is done, and keep the last SWR it had while tuning.
  async _follow() {
    const run = this.tuneRun = {}, t0 = Date.now(), mine = () => this.online && this.tuneRun === run;
    let seen = false, done = false, swr = 0, no = 0;
    while (mine() && Date.now() - t0 < 60000) {
      const r = await this._ask('RI0;', 1, 'ri');
      if (!mine()) return;
      if (!r?.ok || !/^RI0\d{7}$/.test(r.body)) { if (++no >= 4) break; }
      else {
        no = 0;
        if (r.body[7] === '1') seen = true; else if (seen) { done = true; break; } else if (Date.now() - t0 > 1500) break;
        if (seen) { const m = await this._ask('RM6;', 1, 'get:swrMeter'), v = m?.ok ? +m.body.slice(3, 6) : 0; if (v > 0) swr = v; }
      }
      await new Promise((q) => setTimeout(q, 100));
    }
    if (!mine()) return;
    this.tuneRun = null; this.recent.delete('tuner');
    if (done) this.patch({ tuned: { at: Date.now(), swr } });
    // Without a status to go by, keep asking about the tuner itself until it is done.
    const ask = async () => {
      await this.read('tuner', 1);
      if (this.online && !this.tuneRun && this.state.tuner === 2 && Date.now() - t0 < 60000) setTimeout(ask, 500);
    };
    return ask();
  }
  _setSplit(on) {
    const md = this.model, v = this.state.vfo;
    this._hold('split'); this.patch({ split: on });
    if (this.yaesu) return this._write(md.st ? `ST${on ? 1 : 0};` : `FT${on ? 3 : 2};`, 'set:split');
    if (md.tb) return this._write(`TB${on ? 1 : 0};`, 'set:split');
    return this._write(`FT${(v === 'B') !== on ? 1 : 0};`, 'set:split');
  }
  setAntenna() {}
  async selectVfo(v) {
    if (!this.online || this.state.ptt || v === this.state.vfo) return;
    const md = this.model;
    if (this.yaesu ? !md.vs : !md.fr) return this.swapVfos();
    this._hold('vfo');
    this.patch({ vfo: v });
    if (this.yaesu) await this._write(`VS${v === 'B' ? 1 : 0};`);
    else { const n = v === 'B' ? 1 : 0; this.frSeen = String(n); await this._write(`FR${n};`); }
    this._readVfo(1); this._readModes(1);
  }
  async swapVfos() {
    if (!this.online || this.state.ptt) return;
    const s = this.state, { freqA, freqB, modeA, modeB } = s;
    if (this.yaesu) await this._write('SV;');
    else if (freqA && freqB) { this.setFreq(freqB, 'A'); this.setFreq(freqA, 'B'); if (this.model.modeB && modeA && modeB) { this.setMode(modeB, null, 'A'); this.setMode(modeA, null, 'B'); } return; }
    this._ask('FA;', 0); this._ask('FB;', 0); this._readModes(0);
  }
  async equalVfos() {
    if (!this.online || this.state.ptt) return;
    const s = this.state, to = this._other();
    if (this.yaesu) await this._write(s.vfo === 'A' ? 'AB;' : 'BA;');
    else { this.setFreq(s['freq' + s.vfo], to); if (this.model.modeB) this.setMode(s['mode' + s.vfo], null, to); return; }
    this._ask('FA;', 0); this._ask('FB;', 0); this._readModes(0);
  }
  // These radios are not asked for their own band memories; remember our own.
  async selectBand(id) {
    const band = this.model.bands.find((b) => b.id === id), s = this.state;
    if (!this.online || !band || s.ptt) return;
    const f = s['freq' + s.vfo], now = this.model.bands.find((b) => f >= b.lo && f <= b.hi);
    if (now) this.bandMem[now.id] = [f, s['mode' + s.vfo], s.data];
    const [hz, mode, data] = this.bandMem[id] || [band.home, band.mode, 0];
    await this.setFreq(hz);
    if (mode) await this.setMode(mode, null, s.vfo, data);
  }

  // ---- CW -------------------------------------------------------------------
  sendCw(text) {
    if (!this.online) return;
    const clean = String(text).toUpperCase().replace(/[^A-Z0-9/?., @=+\-:'"()]/g, ''), size = this.yaesu ? 50 : 24;
    const parts = [];
    for (let i = 0; i < clean.length; i += size) parts.push(clean.slice(i, i + size));
    const run = this.cwRun = (this.cwRun || 0) + 1;
    this.cwChain = (this.cwChain || Promise.resolve()).then(async () => {
      for (const p of parts) {
        if (!this.online || run < (this.cwFrom || 0)) return;
        if (this.yaesu) { await this._write(`KM1${p};`); await this._write('KY6;'); }
        else await this._write(`${this.model.kyPrefix}${this.model.om ? p : p.padEnd(24)};`);
        // Wait about as long as it takes to send: 1.2 s / wpm per dit, 10 dits a letter.
        const wpm = 6 + (this.state.keySpeed ?? 97) / 255 * 42, end = Date.now() + p.length * 10 * 1200 / wpm * 0.9;
        while (Date.now() < end && this.online && run >= (this.cwFrom || 0)) await new Promise((r) => setTimeout(r, 40));
      }
    });
  }
  stopCw() { this.cwFrom = (this.cwRun || 0) + 1; if (this.online) this._write(this.yaesu ? 'TX0;' : 'KY0;'); }
  power() {}

  // ---- transmit ---------------------------------------------------------------
  // Kenwood picks the audio source by how it is keyed: TX1 is the USB side.
  _onCmd(audio) { return this.yaesu ? 'TX1;' : audio || this.state.data ? 'TX1;' : 'TX0;'; }
  _offCmd() { return this.yaesu ? 'TX0;' : 'RX;'; }
  async _key(on, audio) {
    await this._write(on ? this._onCmd(audio) : this._offCmd());
    let r = null;
    for (let i = 0; i < 4 && this.online; i++) {
      if (on && !this.pttOwner) return null;            // let go while we were asking
      await new Promise((q) => setTimeout(q, 40));
      this.rawTx = undefined;
      r = await this._ask(this.yaesu ? 'TX;' : 'IF;', 0);
      if (this.rawTx === on) return { ok: true };
    }
    if (on && this.online) this._write(this._offCmd());
    return r ? { ok: false } : null;
  }
  _goodbye() { return Buffer.from(this._offCmd(), 'latin1'); }
}

module.exports = { CatRig };
