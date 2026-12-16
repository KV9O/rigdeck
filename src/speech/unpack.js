'use strict';
// Unpacks a .tar.bz2 archive, in a thread of its own because it takes a while. Only the files asked
// for are written, each under the plain name given for it, so an archive can never write elsewhere.
const fs = require('node:fs');
const path = require('node:path');
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
// The bzip2 format, read straight from a file. `give` receives the unpacked bytes piece by piece.
function bunzip(file, give) {
  const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(1 << 20); let len = 0, pos = 0, hold = 0, held = 0;
  const byte = () => { if (pos === len) { len = fs.readSync(fd, buf, 0, buf.length, null); pos = 0; if (!len) throw new Error('The archive ends too early'); } return buf[pos++]; };
  const bits = (n) => { let r = 0; while (n > 0) { if (!held) { hold = byte(); held = 8; } const k = Math.min(n, held); r = r * (1 << k) + ((hold >> (held - k)) & ((1 << k) - 1)); held -= k; n -= k; } return r; };
  try {
    if (bits(24) !== 0x425a68) throw new Error('Not a bzip2 file');
    const size = (bits(8) - 48) * 100000, tt = new Uint32Array(size), out = Buffer.alloc(1 << 20); let o = 0;
    const put = (b) => { out[o++] = b; if (o === out.length) { give(out); o = 0; } };
    for (;;) {
      const a = bits(24), b = bits(24); bits(32);
      if (a === 0x177245 && b === 0x385090) break;
      if (a !== 0x314159 || b !== 0x265359) throw new Error('The archive is damaged');
      if (bits(1)) throw new Error('This kind of archive is not supported');
      const start = bits(24), used = bits(16), syms = [];
      for (let i = 0; i < 16; i++) if (used & (0x8000 >> i)) { const m = bits(16); for (let j = 0; j < 16; j++) if (m & (0x8000 >> j)) syms.push(i * 16 + j); }
      const groups = bits(3), count = bits(15), mtf = Array.from({ length: groups }, (_, i) => i), pick = new Uint8Array(count), N = syms.length + 2;
      for (let i = 0; i < count; i++) { let j = 0; while (bits(1)) j++; if (j >= groups) throw new Error('The archive is damaged'); const [v] = mtf.splice(j, 1); mtf.unshift(v); pick[i] = v; }
      const tables = Array.from({ length: groups }, () => {
        const lens = new Uint8Array(N); let l = bits(5); for (let i = 0; i < N; i++) { while (bits(1)) l += bits(1) ? -1 : 1; if (l < 1 || l > 20) throw new Error('The archive is damaged'); lens[i] = l; }
        const limit = new Int32Array(22).fill(-1), base = new Int32Array(22), perm = []; let code = 0;
        for (let k = 1; k <= 20; k++) { base[k] = perm.length - code; for (let i = 0; i < N; i++) if (lens[i] === k) { perm.push(i); code++; } limit[k] = code - 1; code <<= 1; }
        return { limit, base, perm };
      });
      const list = Uint8Array.from(syms), freq = new Uint32Array(256); let n = 0, g = 0, left = 0, t = null, run = 0, step = 1;
      for (;;) {
        if (!left) { if (g >= count) throw new Error('The archive is damaged'); t = tables[pick[g++]]; left = 50; } left--;
        let k = 0, c = 0; do { if (!held) { hold = byte(); held = 8; } held--; c = (c << 1) | ((hold >> held) & 1); k++; if (k > 20) throw new Error('The archive is damaged'); } while (c > t.limit[k]);
        const s = t.perm[c + t.base[k]];
        if (s < 2) { run += step << s; step <<= 1; continue; }
        if (run) { const v = list[0]; if (n + run > size) throw new Error('The archive is damaged'); freq[v] += run; tt.fill(v, n, n + run); n += run; run = 0; step = 1; }
        if (s === N - 1) break;
        const v = list[s - 1]; list.copyWithin(1, 0, s - 1); list[0] = v; freq[v]++; if (n >= size) throw new Error('The archive is damaged'); tt[n++] = v;
      }
      let sum = 0; const at = new Uint32Array(256); for (let i = 0; i < 256; i++) { at[i] = sum; sum += freq[i]; }
      for (let i = 0; i < n; i++) { const v = tt[i] & 255; tt[at[v]++] |= i << 8; }
      let p = tt[start] >>> 8, same = 0, prev = -1;
      for (let i = 0; i < n; i++) {
        const e = tt[p], v = e & 255; p = e >>> 8;
        if (same === 4) { for (let j = 0; j < v; j++) put(prev); same = 0; prev = -1; continue; }
        same = v === prev ? same + 1 : 1; prev = v; put(v);
      }
    }
    if (o) give(out.subarray(0, o));
  } finally { fs.closeSync(fd); }
}
function untar(file, dir, names, told = () => {}) {
  let head = Buffer.alloc(0), left = 0, pad = 0, fd = null, all = 0;
  const close = () => { if (fd !== null) { fs.closeSync(fd); fd = null; } };
  try {
    bunzip(file, (b) => {
      all += b.length; let p = 0;
      while (p < b.length) {
        if (left) { const n = Math.min(left, b.length - p); if (fd !== null) fs.writeSync(fd, b, p, n); left -= n; p += n; if (!left) close(); continue; }
        if (pad) { const n = Math.min(pad, b.length - p); pad -= n; p += n; continue; }
        const n = Math.min(512 - head.length, b.length - p); head = Buffer.concat([head, b.subarray(p, p + n)]); p += n; if (head.length < 512) break;
        const name = path.posix.basename(head.toString('latin1', 0, 100).replace(/\0.*$/s, '')), type = head[156]; left = parseInt(head.toString('latin1', 124, 136), 8) || 0; pad = (512 - (left % 512)) % 512;
        if (names.includes(name) && (type === 0 || type === 48)) { fd = fs.openSync(path.join(dir, name), 'w'); if (!left) close(); }
        head = Buffer.alloc(0);
      }
      told(all);
    });
  } finally { close(); }
}
const unpack = (file, dir, names, told = () => {}, signal) => new Promise((ok, no) => {
  const w = new Worker(__filename, { workerData: { unpack: true, file, dir, names } }), stop = () => { w.terminate(); no(signal.reason); };
  signal?.addEventListener('abort', stop, { once: true });
  w.on('message', (m) => (m.done ? ok() : told(m.all))); w.on('error', no); w.on('exit', (c) => { signal?.removeEventListener('abort', stop); if (c) no(new Error('Unpacking stopped')); });
});
if (!isMainThread && workerData?.unpack) { let last = 0; untar(workerData.file, workerData.dir, workerData.names, (all) => { if (all - last > 2e7) { last = all; parentPort.postMessage({ all }); } }); parentPort.postMessage({ done: true }); }
module.exports = { unpack, untar, bunzip };
