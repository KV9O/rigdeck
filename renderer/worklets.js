// Speaker: a small jitter buffer. Mic: hands 20 ms blocks to the page.
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(sampleRate);
    this.r = this.n = 0;
    this.run = false;
    this.port.onmessage = ({ data }) => {
      for (const v of data) {
        if (this.n === this.buf.length) { this.r = (this.r + 1) % this.buf.length; this.n--; }
        this.buf[(this.r + this.n++) % this.buf.length] = v;
      }
      if (this.n > sampleRate * 0.35) { const cut = this.n - Math.floor(sampleRate * 0.1); this.r = (this.r + cut) % this.buf.length; this.n -= cut; }
    };
  }
  process(_, [out]) {
    const o = out[0];
    if (!this.run && this.n > sampleRate * 0.08) this.run = true;
    if (this.run && this.n < o.length) this.run = false;
    if (this.run) { for (let i = 0; i < o.length; i++) { o[i] = this.buf[this.r]; this.r = (this.r + 1) % this.buf.length; } this.n -= o.length; }
    for (let c = 1; c < out.length; c++) out[c].set(o);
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
