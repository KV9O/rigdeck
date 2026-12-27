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
      let h = x.ra_new(v2 ? 1 : 0), io = h && x.ra_io(h), name = '';
      if (!h) throw new Error('RADE could not start');
      let wait = new Float32Array(0), closing = false, calls = 0, part = false;
      const mover = v2 ? new Mover() : null; let past = new Float32Array(0), held = -1, fixes = 0, sure = false;
      const setCall = (s) => { const b = bytes(x.ra_name(h), 40); b.fill(0); for (let i = 0; i < Math.min(39, s.length); i++) b[i] = s.charCodeAt(i) & 127; x.ra_call(h); };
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
            // Locked, but perhaps on the wrong carriers: then it looks fine and the speech is nonsense. Look as soon as it
            // locks, and a few times after that. If so, start afresh at the right frequency and read this over again.
            if (mover) {
              const was = held; held = s[0] ? Math.max(0, held) + (was < 0 ? 0 : n) : -1;
              if (held < 0) sure = false; else if (s[10] !== calls) sure = true;      // a call sign was read, so this is right
              if (held > 8000 * 5) fixes = 0;
              const due = held === 0 || (held > 0 && held < 8000 * 6 && Math.floor(held / 4000) !== Math.floor(was / 4000));
              if (due && !sure && fixes < 3 && !part) {
                const seen = past.subarray(-Math.min(past.length, held + 4800)), by = held === 0 && Math.abs(s[2]) > EDGE ? -s[2] : -STEP * wrongBy(seen, s[2] - mover.hz, held > 8000 && !fixes ? 0.1 : 0.15);
                if (by && Math.abs(mover.hz + by) <= FAR) {
                  fixes++; held = -1; calls = 0; x.ra_free(h); h = x.ra_new(1); io = x.ra_io(h); if (name) setCall(name);
                  mover.move(mover.hz + by); const back = past.slice(-Math.min(past.length, was + n + 8000));
                  x.ra_again(h, back.length); all = mover.run(back); at = 0; continue;
                }
              }
            }
            done(got ? view(io, got).slice() : null, { sync: !!s[0], snr: s[1], offset: s[2] - (mover?.hz || 0), moved: mover?.hz || 0, ppm: s[3], mistune: s[4], gain: s[5], timing: s[6], there: s[11], ended: !!s[7] && !closing, symbol: s[8], valid: !!s[9], heard: s[10] !== calls ? (calls = s[10], text(x.ra_heard(h))) : null });
            // Moved: what was said until now went by unread. Go back and read it at the right frequency.
            if (mover?.steer(!!s[0], s[4], n / 8000)) { x.ra_again(h, past.length); all = mover.run(past); at = 0; }
            if (s[7]) closing = true; else if (s[9]) closing = false;
          }
          wait = all.slice(at);
        },
        // 160 speech samples at 16 kHz in; modem audio at 8 kHz out, or null until a frame is full.
        send(block) { view(io, 160).set(block); const n = x.ra_tx(h); part = !n; return n ? view(io, n).slice() : null; },
        // Our call sign, sent inside the signal: V1 at the end of each over, V2 all through it.
        // V1 has room for 8 characters and no slash, so it gets the main part of the call.
        call(s) { if (!v2) s = s.split('/').sort((a, b) => b.length - a.length)[0].slice(0, 8); name = s; setCall(s); },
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
const BACK = 8000 * 2.5, STEP = 62.5, TAPS = 65, MID = 32, EDGE = 29, FAR = 260;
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
  move(hz) { this.hz = hz; this.off = 0; this.rest = 3; this.old.fill(0); }
  // Each step of the receiver: `mistune` is 1 for a station too high, -1 for too low. `s` is the seconds it covered.
  steer(sync, mistune, s) {
    this.rest = Math.max(0, this.rest - s);
    if (sync || !mistune) { this.off = 0; this.idle = sync ? 0 : this.idle + s; if (this.idle > 3) this.hz = 0; return; }
    this.idle = 0; this.off += s;
    // Its hint outlasts a move by up to two seconds, so wait before believing it again.
    if (this.off < 0.25 || this.rest) return;
    const most = Math.max(STEP * 1.5, Math.abs(this.hz)); this.move(Math.max(-most, Math.min(most, this.hz - Math.sign(mistune) * STEP))); return true;
  }
}
// V2's own checks cannot tell a station from one two carriers (125 Hz) away. But its carriers are strong in the middle
// and weak at the edges, so the shape of the signal shows where it really is. SHAPE: carriers 11 to 36 of 62.5 Hz.
const SHAPE = [0.02, 0.03, 0.03, 0.04, 0.07, 0.24, 0.9, 2.19, 5.12, 9.83, 15.77, 23.03, 25.56, 19.59, 18.47, 21.03, 19, 11.17, 5.77, 2.5, 0.55, 0.13, 0.07, 0.05, 0.04, 0.03].map(Math.sqrt);
const HANN = Float32Array.from({ length: 128 }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 128));
// How many carriers off: 0 when it is right, or when there is any doubt. `off` is where carrier 0 lies, in Hz.
// `margin` is how much better another place must fit: an echo can bend the shape of a station that is right.
function wrongBy(f, off, margin = 0.15) {
  if (f.length < 2400) return 0;
  const lo = 5, power = [];
  for (let k = lo; k <= 42; k++) {
    const w = 2 * Math.PI * (k * STEP + off) / 8000, c = Float32Array.from(HANN, (h, i) => h * Math.cos(w * i)), d = Float32Array.from(HANN, (h, i) => h * Math.sin(w * i)); let p = 0;
    for (let s = 0; s + 128 <= f.length; s += 96) { let a = 0, b = 0; for (let i = 0; i < 128; i++) { a += f[s + i] * c[i]; b += f[s + i] * d[i]; } p += a * a + b * b; }
    power.push(p);
  }
  const floor = power.slice().sort((a, b) => a - b)[5], amp = power.map((p) => Math.sqrt(Math.max(0, p - floor)));
  const fit = (k) => { let ss = 0, tt = 0, st = 0, sa = 0, ta = 0; const n = SHAPE.length; SHAPE.forEach((t, i) => { const v = amp[11 + i + k - lo] || 0; sa += v; ta += t; ss += v * v; tt += t * t; st += v * t; }); return (st - sa * ta / n) / (Math.sqrt((ss - sa * sa / n) * (tt - ta * ta / n)) + 1e-12); };
  const all = [-4, -2, 0, 2, 4].map((k) => ({ k, fit: fit(k) })).sort((a, b) => b.fit - a.fit), here = all.find((x) => !x.k).fit;
  return all[0].k && all[0].fit > 0.75 && all[0].fit - here > margin ? all[0].k : 0;
}
module.exports = { wrongBy, load, broadcast, AM: 4 };
