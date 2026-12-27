'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const { MicLevel } = require('../src/dsp/mic');
const b = fs.readFileSync(path.join(__dirname, 'speech.wav')).subarray(44), speech = Float32Array.from({ length: b.length >> 1 }, (_, i) => b.readInt16LE(i * 2) / 32768);
const db = (f) => 10 * Math.log10(f.reduce((s, v) => s + v * v, 0) / f.length + 1e-12), peak = (f) => f.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
let seed = 1; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 * 2 - 1; };
const run = (m, x, size = 320) => { const out = []; for (let i = 0; i + size <= x.length; i += size) out.push(...m.process(x.subarray(i, i + size))); return Float32Array.from(out); };
const talk = (gain, noise = 0.0005, times = 3) => Float32Array.from({ length: speech.length * times }, (_, i) => speech[i % speech.length] * gain + rnd() * noise);
const tail = (f) => f.subarray(f.length - speech.length);

test('quiet, normal and loud voices come out alike, and never clip', () => {
  const all = [0.03, 0.1, 0.3, 1].map((g) => { const y = run(new MicLevel(), talk(g, 0.0002)); assert.ok(peak(y) <= 0.951, 'no clipping'); return db(tail(y)); });
  assert.ok(Math.max(...all) - Math.min(...all) < 5, 'within 5 dB: ' + all.map((v) => v.toFixed(1)));
  assert.ok(all.every((v) => v > -25 && v < -12), all.join());
});
test('a quiet voice is up to level within about a second of speech', () => {
  const y = run(new MicLevel(), talk(0.05, 0.0002)), x = talk(0.05, 0.0002), g = (a, c) => db(y.subarray(a, c)) - db(x.subarray(a, c)), end = g(y.length - 48000, y.length);
  assert.ok(end > 10); assert.ok(Math.abs(g(32000, 48000) - end) < 6, `${g(32000, 48000).toFixed(1)} then ${end.toFixed(1)}`);
});
test('silence does not swell, and a noisy room is not raised', () => {
  const m = new MicLevel(); run(m, talk(0.1, 0.0005)); const was = m.now; run(m, Float32Array.from({ length: 16000 * 20 }, () => rnd() * 0.0005)); assert.ok(Math.abs(m.now - was) < 1, `${was} ${m.now}`);
  const n = new MicLevel(); run(n, Float32Array.from({ length: 16000 * 10 }, () => rnd() * 0.02)); assert.ok(n.now <= 1, 'noise alone: ' + n.now);
});
test('by hand it is a plain gain, at every rate', () => {
  for (const size of [160, 320, 480, 960]) { const m = new MicLevel(); m.set(false, 6); const x = Float32Array.from({ length: size * 50 }, (_, i) => 0.1 * Math.sin(i / 9)), y = run(m, x, size); assert.ok(Math.abs(db(y.subarray(size * 5)) - db(x.subarray(size * 5)) - 6) < 0.05); assert.equal(y.length, x.length); }
  const z = new MicLevel(); z.set(false, 0); const x = talk(0.3, 0, 1), y = run(z, x); assert.ok(y.every((v, i) => Math.abs(v - x[i]) < 1e-6), 'untouched at 0 dB');
});
