'use strict';
// The speech model is too large to ship in the installers. It is fetched once, when the operator
// says yes, from one fixed version, and every file must match the fingerprint listed here.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const MODEL = {
  id: 'nemotron-en-560',
  from: 'https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25/resolve/52056fdc070914a48dcd68b31b44d6a6f5b85902/',
  files: {
    'tokens.txt': [8952, 'dc0b4584ab2e4ddbf888425c076c61b736e7356a015250db7d307e6f1a8188ff'],
    'joiner.int8.onnx': [1735862, 'a35eac38a22ebceb04d230ed7afe0d68f446ba6914a036b97f14fece95967e23'],
    'decoder.int8.onnx': [7257753, '0be9702c2f427a2b6bb241d298e0d3836a558de1f5b9fd3018f1cce6e2b3fa98'],
    'encoder.int8.onnx': [652916849, '7d932213491ad355c6e5576705dc3494731a52af87d7a1b954559340147909d8']
  }
};
const sizeOf = (f) => { try { return fs.statSync(f).size; } catch { return -1; } };

class ModelStore {
  constructor(dir, fetch, model = MODEL) { this.root = dir; this.dir = path.join(dir, model.id); this.fetch = fetch; this.model = model; this.total = Object.values(model.files).reduce((a, [n]) => a + n, 0); }
  get ready() { return Object.entries(this.model.files).every(([f, [n]]) => sizeOf(path.join(this.dir, f)) === n); }
  // Downloads what is missing. A stopped download carries on from where it was.
  async get(progress, signal) {
    fs.mkdirSync(this.dir, { recursive: true });
    const free = fs.statfsSync(this.dir), room = free.bavail * free.bsize;
    let done = 0;
    for (const [f, [n]] of Object.entries(this.model.files)) done += sizeOf(path.join(this.dir, f)) === n ? n : Math.max(0, sizeOf(path.join(this.dir, f + '.part')));
    if (room < this.total - done + 3e8) throw Object.assign(new Error('Not enough free space'), { code: 'ENOSPC' });
    for (const [f, [n, sum]] of Object.entries(this.model.files)) {
      const to = path.join(this.dir, f), part = to + '.part';
      if (sizeOf(to) === n) continue;
      const hash = createHash('sha256');
      let have = Math.max(0, sizeOf(part));
      if (have > n) { fs.rmSync(part); done -= have; have = 0; }
      if (have) for await (const b of fs.createReadStream(part)) hash.update(b);
      if (have < n) {
        const r = await this.fetch(this.model.from + f, { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
        if (!r.ok || !r.body) throw new Error('The download site answered ' + r.status);
        if (have && r.status !== 206) { await r.body.cancel(); fs.rmSync(part); done -= have; progress(done, this.total); return this.get(progress, signal); }
        const out = fs.openSync(part, 'a');
        try {
          for await (const b of r.body) {
            if (signal?.aborted) throw signal.reason;
            have += b.length; if (have > n) throw new Error('The file is larger than expected');
            fs.writeSync(out, b); hash.update(b); done += b.length; progress(done, this.total);
          }
        } finally { fs.closeSync(out); }
        if (have < n) throw new Error('The download stopped early');
      }
      if (hash.digest('hex') !== sum) { fs.rmSync(part, { force: true }); throw Object.assign(new Error('A downloaded file was damaged'), { code: 'DAMAGED' }); }
      fs.renameSync(part, to);
    }
  }
  remove() { fs.rmSync(this.root, { recursive: true, force: true }); }
}
module.exports = { ModelStore, MODEL };
