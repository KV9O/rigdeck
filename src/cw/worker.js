'use strict';
// Decoding has its own thread, so it can never delay the radio or the window.
const { parentPort } = require('node:worker_threads');
const { open } = require('./network');
const { Reader, RATE } = require('./reader');
const { Resampler } = require('../audio/resample');
let reader = null, down = null, from = 0, running = false;
const ready = open().then((infer) => { reader = new Reader(infer); parentPort.postMessage({ t: 'ready' }); });
ready.catch((e) => { setImmediate(() => { throw e; }); });
async function run() {
  if (running) return;
  running = true;
  try { for (let list; (list = await reader.work());) { parentPort.postMessage({ t: 'heard', list, load: reader.n }); await new Promise((r) => setImmediate(r)); } } finally { running = false; }
}
parentPort.on('message', (m) => {
  if (!reader) return;                       // sound that arrives while loading is skipped
  if (m.t === 'audio') {
    if (from !== m.rate) { from = m.rate; down = new Resampler(m.rate, RATE); }
    reader.push(down.process(m.f)); run();
  } else if (m.t === 'choose') reader.choose(m.f);
  else if (m.t === 'pitch') reader.pitch = m.f;
  else if (m.t === 'reset') reader.wipe = true;
  if (reader.wipe && !reader.busy) { reader.wipe = false; reader.reset(); }
});
