'use strict';
// The second reader. It looks at a whole piece of speech at once, which takes longer than reading
// along but makes far fewer mistakes, and it understands fourteen languages.
const fs = require('node:fs');
const path = require('node:path');
const { mel } = require('./mel');
const LANGS = ['ar', 'de', 'el', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'vi', 'zh'], END = 3;
class Reader {
  static async open(ort, dir, { threads = 4, providers = ['cpu'] } = {}) {
    const r = new Reader(), o = { intraOpNumThreads: threads, logSeverityLevel: 3 };
    r.ort = ort; r.words = []; r.ids = {};
    for (const l of fs.readFileSync(path.join(dir, 'tokens.txt'), 'utf8').split('\n')) { const i = l.lastIndexOf(' '); if (i > 0) { const n = +l.slice(i + 1); r.words[n] = l.slice(0, i); r.ids[l.slice(0, i)] = n; } }
    r.enc = await Reader.encoder(ort, dir, { threads, providers });
    r.dec = await ort.InferenceSession.create(path.join(dir, 'cohere-decoder.int8.onnx'), { ...o, executionProviders: ['cpu'] });
    return r;
  }
  static encoder(ort, dir, { threads, providers }) { return ort.InferenceSession.create(path.join(dir, 'cohere-encoder.int8.onnx'), { intraOpNumThreads: threads, logSeverityLevel: 3, executionProviders: providers }); }
  look(sound) { const m = mel(sound); return this.enc.run({ mel: new this.ort.Tensor('float32', m.data, m.dims) }); }
  text(ids) {
    const b = []; for (const i of ids) { const w = this.words[i] ?? ''; if (/^<\|.*\|>$/.test(w)) continue; const h = /^<0x([0-9A-F]{2})>$/i.exec(w); if (h) b.push(Buffer.from([parseInt(h[1], 16)])); else b.push(Buffer.from(w)); }
    return Buffer.concat(b).toString('utf8').replace(/▁/g, ' ').trim();
  }
  // Returns { text, sure, lang, known }: `sure` is how certain the words are, `known` how clear the language is, both 0 to 1.
  async read(sound, want = null) {
    const T = this.ort.Tensor, m = mel(sound); if (m.dims[2] < 20) return { text: '', sure: 0, lang: want || 'en', known: 0 };
    const e = await this.enc.run({ mel: new T('float32', m.data, m.dims) }), say = (n) => this.ids[`<|${n}|>`], SIZE = this.words.length;
    const shape = [4, 1, 4, 1024, 128], size = 4 * 4 * 1024 * 128; let at = 0, k = new T('float32', new Float32Array(size), shape), v = new T('float32', new Float32Array(size), shape);
    const step = async (give) => {
      const d = await this.dec.run({ tokens: new T('int64', BigInt64Array.from(give, BigInt), [1, give.length]), in_n_layer_self_k_cache: k, in_n_layer_self_v_cache: v, n_layer_cross_k: e.n_layer_cross_k, n_layer_cross_v: e.n_layer_cross_v, offset: new T('int64', BigInt64Array.of(BigInt(at)), []) });
      k = d.out_n_layer_self_k_cache; v = d.out_n_layer_self_v_cache; at += give.length; return d.logits.data.subarray(d.logits.data.length - SIZE);
    };
    // The place where the language belongs is left open first, and the model's own choice is filled in.
    const p = await step([this.ids['\u2581'], say('startofcontext'), say('startoftranscript'), say('pnc'), say('verbatim')]);
    const rank = LANGS.map((l) => [p[say(l)], l]).sort((a, b) => b[0] - a[0]), known = 1 / rank.reduce((a, [x]) => a + Math.exp(x - rank[0][0]), 0), lang = LANGS.includes(want) ? want : rank[0][1];
    const out = [], most = Math.min(Math.max(32, Math.floor(m.dims[2] * 0.12)), 1000); let give = say(lang), sum = 0;
    for (let n = 0; n <= most; n++) {
      const q = await step([give]); let best = 0; for (let i = 1; i < SIZE; i++) if (q[i] > q[best]) best = i;
      if (best === END) break;
      let z = 0; for (let i = 0; i < SIZE; i++) z += Math.exp(q[i] - q[best]);
      sum += 1 / z; out.push(best); give = best;
    }
    return { text: this.text(out), sure: out.length ? sum / out.length : 0, lang, known };
  }
}
module.exports = { Reader, LANGS };
