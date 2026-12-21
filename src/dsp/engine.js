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
      let wait = new Float32Array(0), closing = false, calls = 0;
      const bytes = (p, n) => new Uint8Array(x.memory.buffer, p, n), text = (p) => { const b = bytes(p, 40); return String.fromCharCode(...b.subarray(0, b.indexOf(0))); };
      return {
        v2, free: () => x.ra_free(h),
        // Modem audio at 8 kHz in; calls back with speech at 16 kHz and the receiver's state.
        receive(f, done) {
          const all = new Float32Array(wait.length + f.length);
          all.set(wait); all.set(f, wait.length);
          let at = 0;
          for (let n = x.ra_nin(h); at + n <= all.length; n = x.ra_nin(h)) {
            view(io, n).set(all.subarray(at, at + n)); at += n;
            const got = x.ra_rx(h), s = view(x.ra_stats(h), 12);
            done(got ? view(io, got).slice() : null, { sync: !!s[0], snr: s[1], offset: s[2], ppm: s[3], mistune: s[4], gain: s[5], timing: s[6], ended: !!s[7] && !closing, symbol: s[8], valid: !!s[9], heard: s[10] !== calls ? (calls = s[10], text(x.ra_heard(h))) : null });
            if (s[7]) closing = true; else if (s[9]) closing = false;
          }
          wait = all.slice(at);
        },
        // 160 speech samples at 16 kHz in; modem audio at 8 kHz out, or null until a frame is full.
        send(block) { view(io, 160).set(block); const n = x.ra_tx(h); return n ? view(io, n).slice() : null; },
        // Our call sign, sent inside the signal: V1 at the end of each over, V2 all through it.
        // V1 has room for 8 characters and no slash, so it gets the main part of the call.
        call(s) { if (!v2) s = s.split('/').sort((a, b) => b.length - a.length)[0].slice(0, 8); const b = bytes(x.ra_name(h), 40); b.fill(0); for (let i = 0; i < Math.min(39, s.length); i++) b[i] = s.charCodeAt(i) & 127; x.ra_call(h); },
        symbol: (s) => x.ra_symbol(h, s),
        finish() { return view(io, x.ra_end(h)).slice(); }
      };
    }
  };
}
module.exports = { load, broadcast, AM: 4 };
