// Automatic levels for the picture of the received audio: static stays dark, and what stands out of it is bright.
// `line` is a spectrum in dB, and `from` to `to` the bins on show. Most radios don't say how wide their filter is, and
// what it cuts away is silent, so the static is measured only where there is sound. `known` says the bins are all inside it,
// and `wide` that a FreeDV signal may fill most of them, so the static beside it can be far weaker.
// `least` is how many bins the narrowest filter lets through: few in CW, so there a small part of the picture can be all the sound.
const BLOCK = 12, at = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))], up = (a, b) => a - b;
export class Levels {
  constructor() { this.reset(); }
  reset() { this.quiet = null; this.key = ''; this.count = 0; this.noise = this.noise ?? -90; this.top = this.top ?? -60; }
  update(line, from, to, { known = false, wide = false, least = 0 } = {}) {
    const n = Math.floor((to - from) / BLOCK); if (n < 4) return;
    const now = new Float32Array(n);
    for (let b = 0; b < n; b++) { let s = 0; for (let i = 0; i < BLOCK; i++) s += 10 ** (line[from + b * BLOCK + i] / 10); now[b] = 10 * Math.log10(s / BLOCK + 1e-13); }
    // Silence, as with the squelch closed, says nothing about the noise.
    if (at([...now].sort(up), 0.97) < -115) return;
    const key = `${from} ${to} ${known} ${least}`; if (key !== this.key) { this.key = key; this.quiet = null; this.count = 0; }
    // The level each part falls back to between words: quick to go down, slow to come up.
    if (!this.quiet) this.quiet = now; else for (let b = 0; b < n; b++) this.quiet[b] += (now[b] - this.quiet[b]) * (now[b] < this.quiet[b] ? 0.25 : this.count < 10 ? 0.5 : 0.03);
    const all = [...this.quiet].sort(up), loud = least ? all[Math.max(0, n - Math.max(2, Math.round(least / BLOCK * 0.6)))] : at(all, 0.85), heard = known ? all : all.filter((v) => v > loud - (wide ? 35 : 20));
    const noise = at(heard, 0.3), peak = at([...now].sort(up), 0.97), first = this.count++ < 10;
    this.noise += (noise - this.noise) * (first ? 0.7 : 0.1);
    this.top += (peak - this.top) * (first ? 0.7 : peak > this.top ? 0.15 : 0.015);
  }
  // Where the waterfall is black, and how many dB above that it is white.
  get low() { return this.noise - 4; }
  get range() { return Math.min(60, Math.max(32, this.top + 6 - this.low)); }
}
