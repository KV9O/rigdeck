'use strict';
// Speech to text runs in a program of its own. If it ever failed, the radio would not be affected.
const port = process.parentPort;
const { load, loadVoices } = require('./engine');
const { Captioner, RATE } = require('./captioner');
const { Cleaner } = require('./cleaner');
const { Resampler } = require('../audio/resample');
let cleaner, clean = true, cap = null, down = null, from = 0, running = false;
function run() {
  if (running) return;
  running = true;
  (function next() { if (cap.step()) setImmediate(next); else running = false; })();
}
// Captions matter more than colors: without the voice model they carry on in one color.
const voicesFrom = (file) => { try { return file ? loadVoices(file) : null; } catch { return null; } };
port.on('message', ({ data: m }) => {
  if (m.t === 'open') { cleaner = new Cleaner(); cap = new Captioner(load(m.dir), (o) => { if (o.late && clean) { clean = false; return; } port.postMessage({ t: 'say', ...o }); }, voicesFrom(m.voices)); port.postMessage({ t: 'ready' }); }
  else if (!cap) return;
  else if (m.t === 'audio') {
    if (from !== m.rate) { from = m.rate; down = new Resampler(m.rate, RATE); }
    const f = Float32Array.from(down.process(m.f), (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0));
    // Is someone talking? The cleaner can tell; digital voice is silent in between anyway.
    let sum = 0; for (const v of f) sum += v * v; const loud = Math.sqrt(sum / (f.length || 1)) > 0.003;
    if (m.clean || !clean) cap.push(f, loud ? 1 : 0); else { const y = cleaner.process(f); cap.push(y, cleaner.talk); } run();      // a slow computer does without the cleaning
  } else if (m.t === 'break') { cleaner.reset(); cap.finish(); if (m.sent) cap.sent(); }
  else if (m.t === 'signal') cap.signal(m);
  else if (m.t === 'forget') { cleaner.reset(); cap.finish(); cap.forget(); }
  else if (m.t === 'name') cap.rename(m.id, m.name, m.first);
  else if (m.t === 'set') cap.set(m);
  else if (m.t === 'answer') cap.answer(m.m);
  else if (m.t === 'split') cap.split(m.line, m.part);
  else if (m.t === 'join') cap.join(m.id, m.other);
});
