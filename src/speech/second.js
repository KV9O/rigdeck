'use strict';
// The second reader and the translator run in a program of their own, at a low priority. However busy
// they are, the radio's sound and the first captions are not held up.
const os = require('node:os');
const { Reader, LANGS } = require('./reader');
const { Translator } = require('./translate');
const port = process.parentPort, CPUS = Math.max(2, Math.min(6, Math.floor(os.cpus().length / 2)));
let reader = null, speaker = null, files = {}, busy = false, wasm = '';
const jobs = new Map();   // one for each piece of speech; a newer look at the same piece replaces an older one
const say = (m) => port.postMessage(m);
const tone = () => { const f = new Float32Array(16000 * 5); let s = 7; for (let i = 0; i < f.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; f[i] = 0.2 * Math.sin(i * 0.05 * (1 + Math.sin(i / 3000))) * (i % 8000 < 5000) + 0.02 * (s / 2 ** 32 - 0.5); } return f; };
const time = async (r, x) => { await r.look(x); let best = 1e9; for (let i = 0; i < 2; i++) { const t = performance.now(); await r.look(x); best = Math.min(best, performance.now() - t); } return best; };
// A graphics card is used only if it is really faster on this computer and gives the same answer.
async function open(m) {
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
  const ort = require('onnxruntime-node'); wasm = m.wasm;
  reader = await Reader.open(ort, m.dir, { threads: CPUS }); let gpu = null;
  if (m.gpu) {
    say({ t: 'testing' }); const x = tone(), cpu = await time(reader, x); let fast = null;
    for (const kind of process.platform === 'win32' ? ['dml', 'webgpu'] : ['webgpu']) try {
      const enc = await Reader.encoder(ort, m.dir, { threads: CPUS, providers: [kind, 'cpu'] });
      const other = Object.assign(Object.create(Reader.prototype), reader, { enc }), a = await reader.look(x), b = await other.look(x); let off = 0, all = 0;
      for (let i = 0; i < a.n_layer_cross_k.data.length; i++) { off += Math.abs(a.n_layer_cross_k.data[i] - b.n_layer_cross_k.data[i]); all += Math.abs(a.n_layer_cross_k.data[i]); }
      fast = off / all < 0.1 ? await time(other, x) : null;
      gpu = { cpu: Math.round(cpu), card: fast && Math.round(fast), used: !!fast && fast < cpu * 0.85, kind };
      if (gpu.used) { reader = other; break; } await enc.release();
    } catch (e) { gpu ??= { error: String(e.message || e).slice(0, 200) }; }
  }
  say({ t: 'ready', gpu });
}
async function english(lang, text) {
  if (!files[lang]) { say({ t: 'need', lang }); return null; }
  speaker ??= await Translator.start(wasm); speaker.add(lang, files[lang]); return speaker.run(lang, text);
}
async function run() {
  if (busy || !reader) return; busy = true;
  while (jobs.size) {
    // A finished line comes before one that is still being spoken.
    const [key, j] = [...jobs].find(([, x]) => x.final) ?? jobs.entries().next().value; jobs.delete(key);
    const t = performance.now();
    try {
      const r = j.text != null ? { text: j.text, lang: j.lang, sure: 1, known: 1 } : await reader.read(j.f, j.lang || null), out = { t: 'read', key: j.key, part: j.part, final: j.final, to: j.to, text: r.text, sure: r.sure, lang: r.lang, known: r.known };
      if (j.translate && r.lang !== 'en' && r.text && r.sure >= 0.74) { try { out.english = await english(r.lang, r.text); } catch (e) { speaker = null; say({ t: 'trouble', text: String(e.message || e).slice(0, 200) }); } }
      say({ ...out, ms: performance.now() - t });
    } catch (e) { say({ t: 'read', key: j.key, part: j.part, final: j.final, to: j.to, text: '', sure: 0, ms: performance.now() - t }); say({ t: 'trouble', text: String(e.message || e).slice(0, 200) }); }
  }
  busy = false;
}
port.on('message', ({ data: m }) => {
  if (m.t === 'open') open(m).then(run).catch((e) => { say({ t: 'failed', missing: process.platform === 'win32' && e.code === 'ERR_DLOPEN_FAILED', text: String(e.message || e).slice(0, 300) }); setTimeout(() => process.exit(3), 50); });
  else if (m.t === 'read') { jobs.set(m.key + ':' + m.part, m); run(); }
  else if (m.t === 'files') { files[m.lang] = m.files; }
  else if (m.t === 'drop') for (const [k, j] of jobs) if (!j.final) jobs.delete(k);
});
module.exports = { LANGS };
