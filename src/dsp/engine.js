'use strict';
// Loads the signal engine: RADE digital voice and neural noise reduction,
// compiled to WebAssembly so every computer runs exactly the same code.
const fs = require('node:fs');
const path = require('node:path');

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
      let wait = new Float32Array(0), closing = false;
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
            done(got ? view(io, got).slice() : null, { sync: !!s[0], snr: s[1], offset: s[2], ppm: s[3], mistune: s[4], gain: s[5], timing: s[6], ended: !!s[7] && !closing, symbol: s[8], valid: !!s[9] });
            if (s[7]) closing = true; else if (s[9]) closing = false;
          }
          wait = all.slice(at);
        },
        // 160 speech samples at 16 kHz in; modem audio at 8 kHz out, or null until a frame is full.
        send(block) { view(io, 160).set(block); const n = x.ra_tx(h); return n ? view(io, n).slice() : null; },
        symbol: (s) => x.ra_symbol(h, s),
        finish() { return view(io, x.ra_end(h)).slice(); }
      };
    }
  };
}
module.exports = { load };
