'use strict';
// Loads the signal engine: RADE digital voice and neural noise reduction,
// compiled to WebAssembly so every computer runs exactly the same code.
const fs = require('node:fs');
const path = require('node:path');

// The AM broadcast filter: a network of its own, made for speech and music. It looks like the others from outside.
function broadcast(dir = __dirname) {
  const mod = new WebAssembly.Module(fs.readFileSync(path.join(dir, 'am.wasm'))), imports = {};
  for (const { module, name } of WebAssembly.Module.imports(mod)) (imports[module] ??= {})[name] = name === 'proc_exit' ? () => { throw new Error('The AM filter stopped'); } : () => 8;
  const x = new WebAssembly.Instance(mod, imports).exports; x._initialize?.();
  const b = fs.readFileSync(path.join(dir, 'am.bin')), w = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), p = x.am_weights(w.length);
  new Float32Array(x.memory.buffer, p, w.length).set(w);
  if (x.am_ready()) throw new Error('The AM filter file does not fit this version');
  const h = x.am_new(), io = x.am_io(h), size = 256; let keep = 0.05;
  return {
    am: true, rate: 16000, size, delayMs: 1000 * 1536 / 16000,
    set(slot, floorDb) { keep = 10 ** (floorDb / 20); },
    flush: () => x.am_flush(h),
    run(block) { new Float32Array(x.memory.buffer, io, size).set(block); x.am_run(h, keep); return new Float32Array(x.memory.buffer, io, size).slice(); }
  };
}

function load(file = path.join(__dirname, 'engine.wasm')) {
  const mod = new WebAssembly.Module(fs.readFileSync(file));
  // The engine needs nothing from the system: no files, no network. "8" answers "there is no such file".
  const imports = {};
  for (const { module, name } of WebAssembly.Module.imports(mod)) (imports[module] ??= {})[name] = name === 'proc_exit' ? () => { throw new Error('The signal engine stopped'); } : () => 8;
  const x = new WebAssembly.Instance(mod, imports).exports;
  x._initialize?.();
  const view = (p, n) => new Float32Array(x.memory.buffer, p, n);      // memory can move, so never keep one

  return {
    // Neural noise reduction on blocks of any length; `slot` 0-1 voice, 2-3 CW.
    noise(rate) {
      const size = rate / 50, h = x.nr_new(rate, size), io = x.nr_io(h);
      return {
        rate, size, delayMs: 1000 * x.nr_delay(h) / rate,
        set: (slot, floorDb) => x.nr_set(h, slot, floorDb),
        flush: () => x.nr_flush(h),
        run(block) { view(io, size).set(block); x.nr_run(h); return view(io, size).slice(); }
      };
    },
    rade(v2) {
      const h = x.ra_new(v2 ? 1 : 0);
      if (!h) throw new Error('RADE could not start');
      const io = x.ra_io(h);
      let wait = new Float32Array(0), closing = false, calls = 0, part = false;
      const mover = v2 ? new Mover() : null; let past = new Float32Array(0);
      const bytes = (p, n) => new Uint8Array(x.memory.buffer, p, n), text = (p) => { const b = bytes(p, 40); return String.fromCharCode(...b.subarray(0, b.indexOf(0))); };
      return {
        v2, free: () => x.ra_free(h),
        // Modem audio at 8 kHz in; calls back with speech at 16 kHz and the receiver's state.
        receive(f, done) {
          if (mover) { const p = new Float32Array(Math.min(BACK, past.length + f.length)); const keep = p.length - f.length; if (keep > 0) p.set(past.subarray(past.length - keep)); p.set(keep < 0 ? f.subarray(-keep) : f, Math.max(0, keep)); past = p; f = mover.run(f); }
          let all = new Float32Array(wait.length + f.length);
          all.set(wait); all.set(f, wait.length);
          let at = 0;
          for (let n = x.ra_nin(h); at + n <= all.length; n = x.ra_nin(h)) {
            view(io, n).set(all.subarray(at, at + n)); at += n;
            const got = x.ra_rx(h), s = view(x.ra_stats(h), 12);
            done(got ? view(io, got).slice() : null, { sync: !!s[0], snr: s[1], offset: s[2] - (mover?.hz || 0), moved: mover?.hz || 0, ppm: s[3], mistune: s[4], gain: s[5], timing: s[6], there: s[11], ended: !!s[7] && !closing, symbol: s[8], valid: !!s[9], heard: s[10] !== calls ? (calls = s[10], text(x.ra_heard(h))) : null });
            // Moved: what was said until now went by unread. Go back and read it at the right frequency.
            if (mover?.steer(!!s[0], s[4], n / 8000)) { mover.old.fill(0); x.ra_again(h, past.length); all = mover.run(past); at = 0; }
            if (s[7]) closing = true; else if (s[9]) closing = false;
          }
          wait = all.slice(at);
        },
        // 160 speech samples at 16 kHz in; modem audio at 8 kHz out, or null until a frame is full.
        send(block) { view(io, 160).set(block); const n = x.ra_tx(h); part = !n; return n ? view(io, n).slice() : null; },
        // Our call sign, sent inside the signal: V1 at the end of each over, V2 all through it.
        // V1 has room for 8 characters and no slash, so it gets the main part of the call.
        call(s) { if (!v2) s = s.split('/').sort((a, b) => b.length - a.length)[0].slice(0, 8); const b = bytes(x.ra_name(h), 40); b.fill(0); for (let i = 0; i < Math.min(39, s.length); i++) b[i] = s.charCodeAt(i) & 127; x.ra_call(h); },
        symbol: (s) => x.ra_symbol(h, s),
        // The end of an over. The last packet is rarely full: silence fills it up, so that the last word gets out too.
        finish() {
          let last = null; while (part) last = this.send(new Float32Array(160));
          const end = view(io, x.ra_end(h)).slice(); if (!last) return end;
          const all = new Float32Array(last.length + end.length); all.set(last); all.set(end, last.length); return all;
        }
      };
    }
  };
}
// V2 only locks within 31 Hz of its own frequency, but two radios often differ by more. It can tell which
// way it is off, so the sound is moved by one carrier spacing (62.5 Hz) to bring the station into reach.
const BACK = 8000 * 2.5, STEP = 62.5, TAPS = 65, MID = 32;
const HILBERT = Array.from({ length: TAPS }, (_, i) => { const k = i - MID; return k % 2 ? 2 / (Math.PI * k) * (0.54 + 0.46 * Math.cos(Math.PI * k / 33)) : 0; });
class Mover {
  constructor() { this.hz = 0; this.phase = 0; this.old = new Float32Array(TAPS - 1); this.off = 0; this.idle = 0; this.rest = 0; }
  run(f) {
    const x = new Float32Array(this.old.length + f.length), o = new Float32Array(f.length); x.set(this.old); x.set(f, this.old.length);
    const w = 2 * Math.PI * this.hz / 8000;
    for (let i = 0; i < f.length; i++) {
      const c = x[i + TAPS - 1 - MID];
      if (!this.hz) { o[i] = c; continue; }
      let q = 0; for (let j = 1; j < TAPS; j += 2) q += HILBERT[j] * x[i + TAPS - 1 - j];
      this.phase = (this.phase + w) % (2 * Math.PI); o[i] = c * Math.cos(this.phase) - q * Math.sin(this.phase);
    }
    this.old = x.slice(-(TAPS - 1)); return o;
  }
  // Each step of the receiver: `mistune` is 1 for a station too high, -1 for too low. `s` is the seconds it covered.
  steer(sync, mistune, s) {
    this.rest = Math.max(0, this.rest - s);
    if (sync || !mistune) { this.off = 0; this.idle = sync ? 0 : this.idle + s; if (this.idle > 3) this.hz = 0; return; }
    this.idle = 0; this.off += s;
    // Its hint outlasts a move by up to two seconds, so wait before believing it again.
    if (this.off < 0.25 || this.rest) return;
    this.hz = Math.max(-STEP, Math.min(STEP, this.hz - Math.sign(mistune) * STEP)); this.off = 0; this.rest = 3; return true;
  }
}
module.exports = { load, broadcast, AM: 4 };
