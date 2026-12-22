'use strict';
// The main program's side of the signal engine.
const { EventEmitter } = require('node:events');
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { AM } = require('./engine');

// 0 passes the most noise, 100 removes the most. The scale follows AetherSDR.
const floorDb = (s) => (s <= 50 ? -10 - s * 0.3 : -25 - (s - 50) * 0.5);
// The Broadcast filter is gentler up to the middle: in tests, more than about 10 dB cost words on very weak stations.
const amFloorDb = (s) => (s <= 50 ? -4 - s * 0.12 : -10 - (s - 50) * 0.8);

class Dsp extends EventEmitter {
  constructor() { super(); this.c = { slot: -1, rade: 0 }; this.ends = new Map(); this.id = 0; this.late = 0; }
  get active() { return this.c.slot >= 0 || this.c.rade > 0; }

  configure({ rxRate, txRate, slot = -1, strength = 50, rade = 0, call = '' }) {
    const c = { rxRate, txRate, slot: rade ? -1 : slot, floor: (slot === AM ? amFloorDb : floorDb)(strength), rade, call: rade ? call : '', nrRate: slot === AM || rxRate % 16000 ? 16000 : Math.min(rxRate, 48000) };
    if (JSON.stringify(c) === JSON.stringify(this.c)) return;
    this.c = c; this.late = 0;
    if (!this.active && !this.worker) return;
    if (!this.worker) this._start();
    this.worker.postMessage({ t: 'cfg', c });
  }
  _start() {
    const w = this.worker = new Worker(path.join(__dirname, 'worker.js'));
    w.unref();
    w.on('message', (m) => {
      if (w !== this.worker) return;
      if (m.t === 'voice') this.emit('voice', m.f);
      else if (m.t === 'air') this.emit('air', m.f);
      else if (m.t === 'heard') this.emit('heard', m);
      else if (m.t === 'over') this.emit('over', m.on);
      else if (m.t === 'stats') this.emit('stats', m.s);
      else if (m.t === 'end') { this.ends.get(m.id)?.(m.f); this.ends.delete(m.id); }
      else if (m.t === 'load') {
        this.load = m.load;
        // Seconds of falling behind, not one hiccup, mean this computer is too slow.
        this.late = m.lag > 300 ? this.late + 1 : 0;
        if (this.late >= 4) { this.late = 0; this.emit('slow'); }
      }
    });
    const gone = (e) => {
      if (w !== this.worker) return;
      this.worker = null; this.c = { slot: -1, rade: 0 };
      for (const f of this.ends.values()) f(null);
      this.ends.clear();
      this.emit('failed', e);
    };
    w.on('error', gone); w.on('exit', () => gone(new Error('The signal engine stopped')));
  }
  rx(f) { if (this.active) this.worker?.postMessage({ t: 'rx', f, at: performance.timeOrigin + performance.now() }); }
  tx(f) { this.worker?.postMessage({ t: 'tx', f }); }
  // Ask for the closing frame of an over. Never waits long: the radio must be let go.
  finish(ms = 700) {
    if (!this.worker) return Promise.resolve(null);
    const id = ++this.id;
    return new Promise((done) => {
      const t = setTimeout(() => { this.ends.delete(id); done(null); }, ms);
      this.ends.set(id, (f) => { clearTimeout(t); done(f); });
      this.worker.postMessage({ t: 'end', id });
    });
  }
  stop() { const w = this.worker; this.worker = null; this.c = { slot: -1, rade: 0 }; return w?.terminate(); }
}
module.exports = { Dsp, floorDb, amFloorDb };
