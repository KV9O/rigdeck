'use strict';
// Takes some of the band noise out before the words are read. A little of the original sound stays
// in: tests showed that fully cleaned speech is harder for the model, and untouched noise is too.
const { load } = require('../dsp/engine');
const { Resampler } = require('../audio/resample');
const KEEP = 0.3, FLOOR = -30, VOICE = 1;
class Cleaner {
  constructor() { this.nr = load().noise(48000); this.nr.set(VOICE, FLOOR); this.reset(); }
  reset() {
    this.nr.flush(); this.talk = 0; this.up = new Resampler(16000, 48000); this.down = new Resampler(48000, 16000); this.hold = new Float32Array(0);
    this.raw = new Float32Array(Math.round(this.nr.delayMs * 16) + 24);      // the original waits for the cleaned copy
  }
  process(x) {
    const join = (a, b) => { const c = new Float32Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };
    this.raw = join(this.raw, x); const all = join(this.hold, this.up.process(x)), out = []; let at = 0;
    for (; at + this.nr.size <= all.length; at += this.nr.size) { const b = this.down.process(this.nr.run(all.slice(at, at + this.nr.size))); for (let i = 0; i < b.length; i++) out.push(b[i]); }
    this.hold = all.slice(at);
    // How much of the sound the filter kept: nearly all of it while someone talks, little in plain noise.
    let kept = 0, all2 = 1e-9; for (let i = 0; i < out.length; i++) { kept += out[i] ** 2; all2 += (this.raw[i] || 0) ** 2; } if (out.length) this.talk = all2 / out.length < 1e-7 ? 0 : Math.min(1, kept / all2);
    const y = Float32Array.from(out, (v, i) => (1 - KEEP) * v + KEEP * (this.raw[i] || 0)); this.raw = this.raw.slice(out.length);
    return y;
  }
}
module.exports = { Cleaner };
