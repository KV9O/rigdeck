'use strict';
// Streaming rational resampler (polyphase windowed sinc), mono Float32.
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

class Resampler {
  constructor(from, to, zeros = 12) {
    const g = gcd(from, to);
    this.L = to / g;
    this.M = from / g;
    this.same = this.L === this.M;
    const cut = Math.min(1, to / from) * 0.92;
    this.half = Math.ceil(zeros / cut);
    this.taps = [];
    for (let p = 0; p < this.L; p++) {
      const t = new Float32Array(this.half * 2);
      let sum = 0;
      for (let i = 0; i < t.length; i++) {
        const x = i - this.half + 1 - p / this.L;
        const s = x === 0 ? 1 : Math.sin(Math.PI * x * cut) / (Math.PI * x * cut);
        const w = Math.abs(x) >= this.half ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * x / this.half);
        sum += t[i] = s * w;
      }
      for (let i = 0; i < t.length; i++) t[i] /= sum;
      this.taps.push(t);
    }
    this.reset();
  }
  reset() { this.hist = new Float32Array(this.half * 2 - 1); this.phase = 0; this.pos = 0; }
  process(input) {
    if (this.same) return input;
    const n = this.half * 2;
    const buf = new Float32Array(this.hist.length + input.length);
    buf.set(this.hist); buf.set(input, this.hist.length);
    const out = [];
    let { pos, phase } = this;
    while (pos + n <= buf.length) {
      const t = this.taps[phase];
      let a = 0;
      for (let i = 0; i < n; i++) a += buf[pos + i] * t[i];
      out.push(a);
      phase += this.M;
      pos += Math.floor(phase / this.L);
      phase %= this.L;
    }
    const keep = Math.min(pos, buf.length);
    this.hist = buf.slice(keep);
    this.pos = pos - keep;
    this.phase = phase;
    return Float32Array.from(out);
  }
}

function pcmToFloat(buf) {
  const out = new Float32Array(buf.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  return out;
}
function floatToPcm(f) {
  const b = Buffer.alloc(f.length * 2);
  for (let i = 0; i < f.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(f[i] * 32767))), i * 2);
  return b;
}

// Feeds the radio exact 20 ms frames on a steady clock, whatever the source's
// block size. Silence fills a gap so the stream never stalls mid-over.
class TxPacer {
  constructor(rate, send) {
    this.frame = rate / 50;
    this.max = rate / 2;         // never hold more than half a second
    this.send = send;
    this.fifo = new Float32Array(0);
  }
  get left() { return this.fifo.length; }
  push(f) {
    const all = new Float32Array(this.fifo.length + f.length);
    all.set(this.fifo); all.set(f, this.fifo.length);
    this.fifo = all.length > this.max ? all.slice(all.length - this.max) : all;
  }
  start(prefillMs = 60) {
    if (this.timer) return;
    this.fifo = new Float32Array(0);
    this.t0 = performance.now() + prefillMs;
    this.count = 0;
    this.timer = setInterval(() => {
      const due = Math.floor((performance.now() - this.t0) / 20) + 1;
      if (due - this.count > 10) this.count = due - 10;
      while (this.count < due) {
        const f = new Float32Array(this.frame);
        f.set(this.fifo.subarray(0, this.frame));
        this.fifo = this.fifo.slice(this.frame);
        this.send(floatToPcm(f));
        this.count++;
      }
    }, 5);
  }
  stop() { clearInterval(this.timer); this.timer = null; this.fifo = new Float32Array(0); }
}

module.exports = { Resampler, TxPacer, pcmToFloat, floatToPcm };
