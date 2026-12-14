'use strict';
// Loads the Morse network. Everything runs on this computer, in one thread.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const here = (f) => path.join(__dirname, f);
async function open() {
  const ort = await import(pathToFileURL(here('ort.mjs')).href);
  ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = fs.readFileSync(here('ort.wasm'));
  const make = (f) => ort.InferenceSession.create(fs.readFileSync(here(f)), { executionProviders: ['wasm'] });
  const narrow = await make('deepcw-narrow.onnx'), wide = await make('deepcw.onnx');
  return async (big, data, frames, bins) => {
    const x = new ort.Tensor('float32', data, [1, 1, frames, bins]), r = await (big ? wide : narrow).run({ spectrogram: x });
    return r.log_probs.data;
  };
}
module.exports = { open };
