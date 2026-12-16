'use strict';
// Speech to text runs in a program of its own. If it ever failed, the radio would not be affected.
const port = process.parentPort;
const { load } = require('./engine');
const { Captioner, RATE } = require('./captioner');
const { Cleaner } = require('./cleaner');
const { Resampler } = require('../audio/resample');
let cleaner, clean = true, cap = null, down = null, from = 0, running = false;
function run() {
  if (running) return;
  running = true;
  (function next() { if (cap.step()) setImmediate(next); else running = false; })();
}
port.on('message', ({ data: m }) => {
  if (m.t === 'open') { cleaner = new Cleaner(); cap = new Captioner(load(m.dir), (o) => { if (o.late && clean) { clean = false; return; } port.postMessage({ t: 'say', ...o }); }); port.postMessage({ t: 'ready' }); }
  else if (!cap) return;
  else if (m.t === 'audio') {
    if (from !== m.rate) { from = m.rate; down = new Resampler(m.rate, RATE); }
    const f = Float32Array.from(down.process(m.f), (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0));
    cap.push(m.clean || !clean ? f : cleaner.process(f)); run();      // a slow computer does without the cleaning
  } else if (m.t === 'break') { cleaner.reset(); cap.finish(); }
});
