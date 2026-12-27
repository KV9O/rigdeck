'use strict';
// The level of this computer's microphone, before RADE or the radio gets it. Automatic: speech is brought to one level,
// gently, and only while somebody speaks, so the room does not swell up between words. By hand: a fixed gain.
// Peaks are held under full scale either way.
const TARGET = -20, TOP = 0.89, MOST = 30, LEAST = -20, FLOOR = -50;      // dB; TARGET is the loudness of plain speech
const dB = (p) => 10 * Math.log10(p + 1e-12);

class MicLevel {
  constructor() { this.auto = true; this.hand = 0; this.reset(); }
  // Another microphone, or another way of setting it: what was learned no longer holds.
  reset() { this.gain = 0; this.noise = null; this.loud = null; this.heard = 0; this.last = 1; this.duck = 1; }
  set(auto, hand) { if (auto !== this.auto) this.reset(); this.auto = auto; this.hand = hand; }
  get now() { return this.auto ? this.gain : this.hand; }
  // One chunk of 20 ms.
  process(f) {
    let sum = 0; for (const v of f) sum += v * v;
    const level = dB(sum / f.length);
    if (this.auto && level > -90) {
      // The room: falls to the quietest at once, and creeps up in case the room gets louder.
      this.noise = this.noise === null ? Math.min(level, -45) : level < this.noise ? this.noise + (level - this.noise) * 0.3 : this.noise + 0.03;
      if (level > Math.max(this.noise + 10, -62)) {
        this.heard++;
        this.loud = this.loud === null ? level : this.loud + (level - this.loud) * (level > this.loud ? 0.12 : 0.02);
        // Raise it only as far as the room stays a whisper. The first second learns fast, later it moves slowly.
        const want = Math.max(LEAST, Math.min(MOST, FLOOR - this.noise > 0 ? Math.min(TARGET - this.loud, FLOOR - this.noise) : Math.min(TARGET - this.loud, 0))), step = this.heard < 50 ? 1.2 : 0.1;
        this.gain += Math.max(-Math.max(step, 0.3), Math.min(step, want - this.gain));
      }
    }
    const to = 10 ** (this.now / 20), from = this.last, n = f.length, out = new Float32Array(n), part = Math.ceil(n / 10); this.last = to;
    // Hold peaks down: each tenth of the chunk looks one ahead, so it is already turned down when the peak comes.
    const need = []; for (let i = 0; i < n; i += part) { let p = 0; for (let j = i; j < Math.min(n, i + part); j++) p = Math.max(p, Math.abs(f[j]) * Math.max(from, to)); need.push(p > TOP ? TOP / p : 1); }
    for (let k = 0; k < need.length; k++) {
      const goal = Math.min(need[k], need[k + 1] ?? 1, this.duck + 0.02), was = this.duck; this.duck = goal;
      const a = k * part, b = Math.min(n, a + part);
      for (let i = a; i < b; i++) { const v = f[i] * (from + (to - from) * i / n) * (was + (goal - was) * (i - a + 1) / (b - a)); out[i] = Math.max(-0.95, Math.min(0.95, v)); }
    }
    return out;
  }
}
module.exports = { MicLevel };
