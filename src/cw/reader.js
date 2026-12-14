'use strict';
// Reads every Morse signal in the receive audio at once. The network (DeepCW, by e04) was trained
// near 25 words a minute, so each signal is measured with a window that stretches with its own
// speed: to the network, 5 and 80 words a minute then look the same.
const RATE = 8000, NATIVE = 25, HOP = 0.015, WIN = 0.08, BIN = 12.5;
const CHARS = [...',./0123456789?ABCDEFGHIJKLMNOPQRSTUVWXYZ '], BLANK = 41, CLASSES = 42, SPACE = 40;
const { UNITS, CODE } = require('./morse');
const SCAN = [6, 9.5, 15, 24, 38, 60, 85];
const KEEP = 70 * RATE;          // a minute of sound, enough for the slowest signal
const LO = 150, HI = 3300;       // the pitches searched, in Hz
const median = (a) => { const s = Float64Array.from(a).sort(); return s.length ? s[s.length >> 1] : 0; };

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let s = 2; s <= n; s <<= 1) for (let k = 0, h = s >> 1; k < h; k++) {
    const c = Math.cos(-2 * Math.PI * k / s), d = Math.sin(-2 * Math.PI * k / s);
    for (let i = k; i < n; i += s) { const a = re[i + h] * c - im[i + h] * d, b = re[i + h] * d + im[i + h] * c; re[i + h] = re[i] - a; im[i + h] = im[i] - b; re[i] += a; im[i] += b; }
  }
}

class Reader {
  // `infer(wide, data, frames, bins)` resolves to the network's log probabilities.
  constructor(infer, { most = 8 } = {}) {
    Object.assign(this, { infer, most });
    this.ring = new Float32Array(KEEP); this.n = 0; this.tracks = []; this.id = 0; this.pin = null; this.chosen = 0; this.next = RATE; this.pitch = 600; this.since = 0;
    this.size = 1024; this.every = 160; this.df = RATE / this.size; this.b0 = Math.floor(LO / this.df); this.bn = Math.ceil(HI / this.df) - this.b0;
    this.win = Float64Array.from({ length: this.size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / this.size));
    this.rows = []; this.seenTo = this.size;
  }
  reset() { this.n = 0; this.tracks = []; this.rows = []; this.seenTo = this.size; this.next = RATE; this.ring.fill(0); this.pin = null; this.chosen = 0; this.shown = 0; this.first = undefined; }
  // 8 kHz sound in. Await `work()` afterwards; it does something about 2.5 times a second of sound.
  push(f) {
    for (let i = 0; i < f.length; i++) this.ring[(this.n + i) % KEEP] = f[i];
    this.n += f.length;
    for (; this.seenTo <= this.n; this.seenTo += this.every) this.row(this.seenTo - this.size);
  }
  row(from) {
    const re = new Float64Array(this.size), im = new Float64Array(this.size), out = new Float32Array(this.bn);
    for (let i = 0; i < this.size; i++) re[i] = this.ring[(from + i) % KEEP] * this.win[i];
    fft(re, im);
    for (let b = 0; b < this.bn; b++) out[b] = re[b + this.b0] ** 2 + im[b + this.b0] ** 2;
    this.rows.push(out);
    if (this.rows.length > 250) this.rows.shift();     // 5 seconds
  }
  // Keyed signals: peaks that are strong part of the time and gone the rest of it.
  find() {
    const T = this.rows.length; if (T < 60) return [];
    const up = new Float64Array(this.bn), dip = new Float64Array(this.bn), mid = new Float64Array(this.bn), col = new Float64Array(T);
    for (let b = 0; b < this.bn; b++) { for (let t = 0; t < T; t++) col[t] = this.rows[t][b]; col.sort(); up[b] = col[Math.floor(T * 0.88)]; dip[b] = col[Math.floor(T * 0.2)]; mid[b] = col[T >> 1]; }
    // The noise level is judged nearby, because the radio's filter shapes it.
    const floor = new Float64Array(this.bn);
    for (let b = 0; b < this.bn; b += 8) { const near = []; for (let k = Math.max(0, b - 40); k < Math.min(this.bn, b + 41); k += 2) near.push(dip[k]); near.sort((x, y) => x - y); floor.fill(Math.max(near[near.length >> 2] * 3.1, 1e-12), b, Math.min(this.bn, b + 8)); }
    this.floor = floor;
    const found = [];
    for (let b = 2; b < this.bn - 2; b++) {
      if (up[b] < up[b - 1] || up[b] <= up[b + 1] || up[b] < up[b - 2] || up[b] < up[b + 2]) continue;
      const snr = 10 * Math.log10(up[b] / floor[b]), keyed = 10 * Math.log10(up[b] / Math.max(dip[b], 1e-15));
      if (snr < 10 || keyed < 9) continue;
      const a = Math.log(up[b - 1]), c = Math.log(up[b]), d = Math.log(up[b + 1]);
      found.push({ f: (b + this.b0 + 0.5 * (a - d) / (a - 2 * c + d)) * this.df, p: up[b], snr });
    }
    found.sort((x, y) => y.p - x.p);
    // Keying clicks of a strong signal look like weak neighbours.
    const keep = [];
    for (const x of found) if (keep.every((k) => Math.abs(k.f - x.f) > 35 && (Math.abs(k.f - x.f) > 250 || k.p / x.p < 10 ** (2 + Math.abs(k.f - x.f) / 125)))) keep.push(x);
    return keep;
  }
  // Read one pitch from now on, or 0 to follow the strongest signal.
  choose(f) {
    if (!(f > 0)) { this.pin = null; this.chosen = 0; return; }
    const near = this.tracks.filter((t) => Math.abs(t.f - f) < 40).sort((a, b) => Math.abs(a.f - f) - Math.abs(b.f - f))[0];
    const t = near || this.add(f);
    this.pin = t.id; this.chosen = t.id;
  }
  add(f, snr = 0) { const t = { id: ++this.id, f, snr, wpm: 0, said: [], at: Math.max(0, this.n - 6 * RATE), from: Math.max(0, this.n - 6 * RATE), seen: this.n, miss: 0, good: 0, trust: 0, draft: '' }; this.tracks.push(t); return t; }
  follow() {
    const found = this.find(), free = new Set(found);
    for (const t of [...this.tracks].sort((a, b) => b.snr - a.snr)) {
      const p = [...free].filter((x) => Math.abs(x.f - t.f) < 25).sort((a, b) => Math.abs(a.f - t.f) - Math.abs(b.f - t.f))[0];
      if (p) { free.delete(p); t.f += (p.f - t.f) * 0.5; t.snr = p.snr; t.seen = this.n; }
    }
    for (const p of free) if (this.tracks.length < this.most) this.add(p.f, p.snr);
    this.tracks = this.tracks.filter((t) => t.id === this.pin || this.n - t.seen < (t.said.length ? 20 : 8) * RATE);
    if (this.pin === null) {
      const now = this.tracks.find((t) => t.id === this.chosen), worth = (t) => t.snr + (Math.abs(t.f - this.pitch) < 60 ? 15 : 0), best = this.tracks.filter((t) => t.good > 0 && this.n - t.seen < 2 * RATE).sort((a, b) => worth(b) - worth(a))[0];
      if (best) this.first ??= this.n;
      if (!now && best && Math.abs(best.f - this.pitch) >= 60 && this.n - this.first < 3 * RATE) return;
      // The station on the radio's own pitch is most likely the one wanted. Settle soon, then stay.
      if (best && best !== now && (!now || this.n - now.seen > 8 * RATE || (this.n - this.since < 12 * RATE && worth(best) > worth(now) + 6))) { if (!now || this.n - now.seen > 8 * RATE) this.since = this.n; this.chosen = best.id; } else if (!now) this.chosen = 0;
    }
  }
  // The network's picture of one signal, between two moments.
  picture(f0, from, to, scale, half) {
    const L = Math.round(RATE * WIN / scale), hop = RATE * HOP / scale, bins = 2 * half + 1, frames = Math.floor((to - from) / hop) + 1, out = new Float32Array(frames * bins);
    from = Math.round(from);
    const C = [], S = [];
    for (let b = 0; b < bins; b++) { const w = 2 * Math.PI * (f0 + (b - half) * BIN * scale) / RATE, c = new Float32Array(L), s = new Float32Array(L); for (let i = 0; i < L; i++) { const h = (0.5 - 0.5 * Math.cos(2 * Math.PI * i / L)) / L; c[i] = Math.cos(w * i) * h; s[i] = Math.sin(w * i) * h; } C.push(c); S.push(s); }
    const x = new Float32Array(L), old = Math.max(0, this.n - KEEP);
    for (let t = 0; t < frames; t++) {
      const at = from + Math.round(t * hop) - (L >> 1);
      for (let i = 0; i < L; i++) { const k = at + i; x[i] = k >= old && k < this.n ? this.ring[k % KEEP] : 0; }
      for (let b = 0; b < bins; b++) { let p = 0, q = 0; const c = C[b], s = S[b]; for (let i = 0; i < L; i++) { p += x[i] * c[i]; q += x[i] * s[i]; } out[t * bins + b] = Math.sqrt(p * p + q * q); }
    }
    return { data: out, frames, bins };
  }
  async read(f0, from, to, wpm, wide) {
    const scale = wpm / NATIVE, half = wide ? 3 : 1, { data, frames, bins } = this.picture(f0, from, to, scale, half);
    const s = Float32Array.from(data).sort(), level = Math.max(s[Math.floor(0.9 * (s.length - 1))] / Math.sqrt(-2 * Math.log(0.1)), s[s.length - 1] * 1e-3, 1e-7);
    let pic = data.map((v) => Math.log1p(v / level)), width = bins;
    if (wide) { const full = new Float32Array(frames * 65); for (let t = 0; t < frames; t++) full.set(pic.subarray(t * bins, t * bins + bins), t * 65 + 32 - half); pic = full; width = 65; }
    const p = await this.infer(wide, pic, frames, width), T = p.length / CLASSES, out = [], per = RATE * HOP * 2 / scale;
    let prev = BLANK, gap = 0, space = false, sure = 0, n = 0;
    for (let t = 0; t < T; t++) {
      let k = 0; for (let c = 1; c < CLASSES; c++) if (p[t * CLASSES + c] > p[t * CLASSES + k]) k = c;
      const v = Math.exp(p[t * CLASSES + k]);
      sure += v; n++;
      if (k === BLANK) gap++;
      else {
        if (k === SPACE) space = true;
        else if (k !== prev) { out.push({ c: CHARS[k], at: from + t * per, space: space || gap >= 67, p: v }); space = false; } else { const o = out[out.length - 1]; o.p = Math.max(o.p, v); o.at = (o.at + from + t * per) / 2; }
        gap = 0;
      }
      prev = k;
    }
    return { out, sure: n ? sure / n : 0, wpm: this.pace(out, wpm) };
  }
  // Speed from the distance between the ends of letters inside words, in dits.
  pace(out, guess) {
    const d = [];
    for (let i = 1; i < out.length; i++) if (!out[i].space) d.push((out[i].at - out[i - 1].at) / RATE / (UNITS[out[i].c] + 3));
    return d.length >= 2 ? 1.2 / median(d) : 0;
  }
  // Try every speed and keep the one whose answer agrees with itself.
  async measure(t) {
    let best = null;
    for (const w of SCAN) {
      const from = Math.max(this.n - Math.round(12 * NATIVE / w * RATE), t.from, this.n - KEEP + RATE);
      if (this.n - from < 1.5 * RATE) continue;
      const r = await this.read(t.f, from, this.n, w, false); if (r.out.length < 3 || !r.wpm) continue;
      const off = Math.abs(Math.log(r.wpm / w)), score = r.out.reduce((a, o) => a + o.p, 0) / r.out.length - 0.9 * Math.max(0, off - 0.25) + Math.min(r.out.length, 8) * 0.01;
      if (!best || score > best.score) best = { score, wpm: r.wpm, w, off };
    }
    return best && best.score > 0.72 && best.off < 0.6 ? Math.max(4, Math.min(100, best.wpm)) : 0;
  }
  async step(t) {
    const heard = this.n - t.seen < 3 * RATE || t.id === this.pin;
    const n = this.n;      // more sound may arrive while the network works
    if (n < (t.due || 0)) return;
    if (!t.wpm) { if (!heard) return; t.due = n + 1.2 * RATE; t.wpm = await this.measure(t); if (!t.wpm) return; t.at = t.from - RATE; }
    const k = NATIVE / t.wpm, sec = (s) => Math.round(s * k * RATE);
    const from = Math.max(t.at - sec(4), n - sec(12), t.from, n - KEEP + RATE, 0);
    t.due = n + Math.min(1.2 * RATE, Math.max(0.3 * RATE, sec(0.45)));
    if (n - from < sec(1)) return;
    if (n - t.seen > sec(6) && t.at < t.seen - sec(6) && !t.draft && t.id !== this.pin) return;     // nothing new to hear
    const r = await this.read(t.f, from, n, t.wpm, t.id === this.chosen), unit = 1.2 / t.wpm * RATE;
    // A letter cannot end sooner than its own length after the one before it, so this is never the same one twice.
    const fresh = r.out.filter((o) => o.at > t.at + 0.7 * (UNITS[o.c] + 3) * unit && o.p > 0.45);
    const done = n - sec(1.6), firm = fresh.filter((o) => o.at < done), soft = fresh.filter((o) => o.at >= done);
    for (const o of firm) { t.said.push({ c: o.c, space: t.said.length > 0 && o.space, p: o.p, at: o.at }); t.at = o.at; }
    if (t.said.length > 4000) t.said.splice(0, 1000);
    t.fresh = firm; t.draft = soft.map((o) => (o.space && (t.said.length || o !== soft[0]) ? ' ' : '') + o.c).join('');
    if (fresh.length) t.trust = t.trust * 0.7 + 0.3 * (fresh.reduce((a, o) => a + o.p, 0) / fresh.length);
    if (firm.length) t.good += firm.length;
    if (r.wpm && r.out.length >= 4) {
      const off = Math.abs(Math.log(r.wpm / t.wpm));
      if (off < 0.35) { t.wpm += (r.wpm - t.wpm) * 0.3; t.miss = 0; } else t.miss++;
    } else if (heard && n - t.at > sec(6) && n - t.seen < RATE) t.miss++; else t.miss = 0;
    // Someone else may have started on the same pitch at another speed.
    if (t.miss >= 5) { t.miss = 0; const w = await this.measure(t); if (w) t.wpm = w; }
  }
  async work() {
    if (this.busy || this.n < this.next) return null;
    this.busy = true; this.next = this.n + 0.3 * RATE;
    try {
      this.follow();
      for (const t of this.tracks) { t.fresh = []; await this.step(t); }
      // When another signal is picked, what it has already said comes with it.
      const pick = this.tracks.find((t) => t.id === this.chosen), start = !!pick && this.shown !== pick.id;
      if (start) { this.shown = pick.id; pick.fresh = pick.said.slice(-200); }
      return this.tracks.map((t) => ({ start: start && t === pick,  id: t.id, f: t.f, snr: t.snr, wpm: t.wpm, chosen: t.id === this.chosen, pinned: t.id === this.pin, quiet: this.n - t.seen > 1.5 * RATE, trust: t.trust, fresh: t.fresh.map(({ c, space, p, at }) => ({ c, space, p, ago: (this.n - at) / RATE })), draft: t.draft, tail: t.said.slice(-28).map((o) => (o.space ? ' ' : '') + o.c).join('') }));
    } finally { this.busy = false; }
  }
}
module.exports = { Reader, RATE, UNITS, CODE };
