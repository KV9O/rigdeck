// AM listening: steady volume through fading, and warmth. It changes only what you hear.
class Biquad {
  constructor() { this.b0 = 1; this.b1 = this.b2 = this.a1 = this.a2 = this.z1 = this.z2 = 0; }
  // From the Audio EQ Cookbook by Robert Bristow-Johnson.
  set(type, f, q, db, fs) {
    const A = 10 ** (db / 40), w = 2 * Math.PI * Math.min(f, fs * 0.45) / fs, c = Math.cos(w), al = Math.sin(w) / (2 * q); let b0, b1, b2, a0, a1, a2;
    if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
    else { const r = 2 * Math.sqrt(A) * al; b0 = A * ((A + 1) - (A - 1) * c + r); b1 = 2 * A * ((A - 1) - (A + 1) * c); b2 = A * ((A + 1) - (A - 1) * c - r); a0 = (A + 1) + (A - 1) * c + r; a1 = -2 * ((A - 1) + (A + 1) * c); a2 = (A + 1) + (A - 1) * c - r; }   // low shelf
    Object.assign(this, { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 });
  }
  run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
}
const dB = (p) => 10 * Math.log10(p + 1e-12);
class AmSound {
  constructor(fs) {
    this.fs = fs; this.on = false; this.level = 0; this.warm = 0;
    this.hum = new Biquad(); this.body = new Biquad(); this.edge = new Biquad(); this.side = new Biquad();
    this.hum.set('hp', 70, 0.7, 0, fs); this.side.set('hp', 300, 0.7, 0, fs);
    this.delay = new Float32Array(Math.round(fs * 0.011)); this.di = 0; this.dc = 0;
    this.fast = -60; this.gain = 0; this.rel = 0.8; this.wait = 0; this.meter = { n: 0, i: 0, o: 0 };
    this.set({});
  }
  set({ on = this.on, level = this.level, warm = this.warm }) {
    Object.assign(this, { on, level, warm });
    this.body.set('shelf', 220, 0.7, 6 * warm, this.fs); this.edge.set('peak', 3000, 0.8, -2.5 * warm, this.fs);
  }
  // A block of one channel in; left and right out. The volume is judged every block and moved smoothly across it.
  run(x, L, R) {
    const n = x.length, T = n / this.fs;
    if (!this.on) { L.set(x); R?.set(x); return null; }
    let p = 0; for (let i = 0; i < n; i++) { x[i] = this.hum.run(x[i]); p += x[i] * x[i]; }
    const now = dB(p / n);
    // The station's level: follows a fade within a fraction of a second, but not every syllable.
    this.fast += (now - this.fast) * (1 - Math.exp(-T / (now > this.fast ? 0.05 : this.rel)));
    // The noise underneath: falls at once, rises over half a minute. In a pause, with only noise left, the lift relaxes
    // so the noise is not pulled up.
    this.floor = this.floor === undefined || now < this.floor ? now : this.floor + (now - this.floor) * (T / 30);
    const talk = this.fast > this.floor + 8; this.hush = now > this.floor + 4 ? 0 : (this.hush || 0) + T;
    // The station at full strength: rises within a couple of seconds, forgets slowly. Fades are dips below it.
    if (talk) this.top = this.top === undefined || this.fast > this.top ? this.top === undefined ? this.fast : this.top + (this.fast - this.top) * (1 - Math.exp(-T / 1.5)) : this.top + (this.fast - this.top) * (T / 20);
    const pick = [0, { amount: 0.6, boost: 12, up: 10 }, { amount: 0.9, boost: 20, up: 20 }][this.level];
    let want = this.gain;
    if (pick) {
      const pause = !talk || this.hush > 0.25, goal = pause ? 0 : Math.min(pick.boost, Math.max(0, (this.top - this.fast) * pick.amount));
      want = goal < this.gain ? Math.max(goal, this.gain - (pause ? 15 : 30) * T) : Math.min(goal, this.gain + pick.up * T);
    } else want = this.gain + (0 - this.gain) * Math.min(1, 4 * T);
    const g0 = 10 ** (this.gain / 20), g1 = 10 ** (want / 20); this.gain = want;
    const w = this.warm, k = 0.3 * w, d = 0.3 * w; let q = 0;
    for (let i = 0; i < n; i++) {
      let v = x[i] * (g0 + (g1 - g0) * i / n);
      if (w) { v = this.edge.run(this.body.run(v)); v += k * v * Math.abs(v); this.dc += (v - this.dc) * 0.002; v -= this.dc; }   // a little of what a tube adds
      v = Math.tanh(v * 1.2) / 1.2;                                   // never too loud
      const s = this.side.run(this.delay[this.di]) * d; this.delay[this.di] = v; this.di = (this.di + 1) % this.delay.length;
      L[i] = v + s; if (R) R[i] = v - s; q += v * v;                   // the two sides add back to the same sound
    }
    const m = this.meter; m.n += T; m.i += p; m.o += q; m.c = (m.c || 0) + n;
    if (m.n < 0.05) return null;
    const r = { station: dB(m.i / m.c), heard: dB(m.o / m.c), gain: this.gain }; this.meter = { n: 0, i: 0, o: 0 }; return r;
  }
}
// Speaker: a small jitter buffer. Mic: hands 20 ms blocks to the page.
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(sampleRate * 5);
    this.r = this.n = 0;
    this.run = false;
    this.room = 0;                // seconds of speech that came in a burst (the first words of a RADE over) and may wait their turn
    this.lead = 0.08;             // decoded speech arrives in lumps and needs a longer start
    this.am = new AmSound(sampleRate);
    this.port.onmessage = ({ data }) => {
      if (data.lead !== undefined) { this.lead = data.lead; return; }
      if (data.am) { this.am.set(data.am); return; }
      if (data.length > sampleRate * 0.2) this.room = Math.min(4, this.room + data.length / sampleRate);
      for (const v of data) {
        if (this.n === this.buf.length) { this.r = (this.r + 1) % this.buf.length; this.n--; }
        this.buf[(this.r + this.n++) % this.buf.length] = v;
      }
      if (this.n > sampleRate * (this.lead + 0.27 + this.room)) { const cut = this.n - Math.floor(sampleRate * (this.lead + 0.02 + this.room)); this.r = (this.r + cut) % this.buf.length; this.n -= cut; }
    };
  }
  process(_, [out]) {
    const o = out[0]; if (this.room > 0) this.room = Math.max(0, this.room - 0.09 * o.length / sampleRate);
    if (!this.run && this.n > sampleRate * this.lead) this.run = true;
    if (this.run && this.n < o.length) this.run = false;
    if (this.run) { for (let i = 0; i < o.length; i++) { o[i] = this.buf[this.r]; this.r = (this.r + 1) % this.buf.length; } this.n -= o.length; }
    else o.fill(0);
    const m = this.am.run(o, o, out[1]);
    if (m) this.port.postMessage(m);
    for (let c = 2; c < out.length; c++) out[c].set(o);
    return true;
  }
}
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(Math.round(sampleRate / 50)); this.n = 0; }
  process([input]) {
    if (input[0]) for (const v of input[0]) {
      this.buf[this.n++] = v;
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('player', Player);
registerProcessor('mic', Mic);
if (typeof module === 'object') module.exports = { AmSound };
