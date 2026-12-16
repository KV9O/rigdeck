'use strict';
// Turns text in another language into English with the small translators made for Firefox.
// Everything runs on this computer; nothing that was heard is sent anywhere.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const ALIGN = { model: 256, lex: 64, vocab: 64, srcvocab: 64, trgvocab: 64 };
const open = (f) => { const b = fs.readFileSync(f); return f.endsWith('.zst') ? zlib.zstdDecompressSync(b) : b; };
const config = (o) => '\n' + Object.entries(o).map(([k, v]) => `            ${k}: ${v}\n`).join('') + '            ';
class Translator {
  static async start(wasm) {
    const t = new Translator(); t.models = new Map();
    t.x = await new Promise((ok, no) => {
      const x = require('./vendor/bergamot-translator')({
        INITIAL_MEMORY: 41943040, print() {}, printErr() {}, wasmBinary: open(wasm),
        onAbort() { no(new Error('The translator could not start')); }, onRuntimeInitialized() { queueMicrotask(() => ok(x)); }
      });
    });
    t.service = new t.x.BlockingService({ cacheSize: 0 });
    return t;
  }
  // `files` says where the parts are: { model, lex, vocab } or { model, lex, srcvocab, trgvocab }.
  add(lang, files) {
    if (this.models.has(lang)) return;
    const x = this.x, mem = {};
    for (const [kind, file] of Object.entries(files)) { const b = open(file), m = new x.AlignedMemory(b.length, ALIGN[kind]); m.getByteArrayView().set(b); mem[kind] = m; }
    const words = new x.AlignedMemoryList();
    if (mem.vocab) words.push_back(mem.vocab); else { words.push_back(mem.srcvocab); words.push_back(mem.trgvocab); }
    this.models.set(lang, new x.TranslationModel(lang, 'en', config({
      'beam-size': 1, normalize: '1.0', 'word-penalty': 0, 'max-length-break': 128, 'mini-batch-words': 1024, workspace: 128, 'max-length-factor': '2.0',
      'skip-cost': true, 'cpu-threads': 0, quiet: true, 'quiet-translation': true, 'gemm-precision': path.basename(files.model).includes('intgemm8') ? 'int8shiftAll' : 'int8shiftAlphaAll', alignment: 'soft'
    }), mem.model, mem.lex ?? null, words, null));
  }
  has(lang) { return this.models.has(lang); }
  run(lang, text) {
    const x = this.x, model = this.models.get(lang); if (!model || !text.trim()) return '';
    const said = new x.VectorString(), how = new x.VectorResponseOptions(); let out;
    try {
      said.push_back(text.replace(/\s+/g, ' ').trim()); how.push_back({ qualityScores: false, alignment: false, html: false });
      out = this.service.translate(model, said, how); return out.get(0).getTranslatedText().trim();
    } finally { said.delete(); how.delete(); out?.delete(); }
  }
}
module.exports = { Translator };
