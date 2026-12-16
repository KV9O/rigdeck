'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { marks, mend } = require('../src/speech/calls');
const { Captioner } = require('../src/speech/captioner');
const { Voices } = require('../src/speech/voices');
const { mel } = require('../src/speech/mel');
const { untar } = require('../src/speech/unpack');
const { SECOND, LANGUAGE } = require('../src/speech/model');
const PACKED = 'QlpoOTFBWSZTWTuDZlEADmXbgtmQQAH3gAAgckXeQAACCAgwALgMaYjCNMAAAY0xGEaYAAAKkkUeKHqHqDyjT0jeqX6vFhhZWdHTFJNnLRsptpqplJKGYQllAhN+OWzveFIyURwsjXBx7V75Me5vXFs1YrHG6ugSIaghOJJBL/gSIchIhbrYJENL7uy67su9WaP8XckU4UJA7g2ZRA==';
const words = (o) => o.segs.map((x) => x.parts.map((p) => p.t ?? p.call).join('')).join('|');
// An engine that hears one word in each piece of sound above zero; `deaf` hears nothing, as with a foreign language.
const engine = (deaf) => ({ open() { const tokens = [], times = []; let t = 0; const r = () => ({ text: tokens.join('').trim(), tokens: [...tokens], times: [...times] }); return { hear(x) { if (x[0] && !deaf) { tokens.push(' w' + x[0]); times.push(t); } t += x.length / 16000; return r(); }, end: r }; } });
const rig = (deaf) => { const out = [], c = new Captioner(engine(deaf), (o) => out.push(o), null, () => 0); c.set({ smart: true, translate: true }); return { out, c, feed: (v, n, talk = 0) => { for (let i = 0; i < n; i++) { c.push(new Float32Array(1600).fill(v), talk); while (c.step()); } }, asks: () => out.filter((o) => o.ask).map((o) => o.ask) }; };
const reply = (a, o) => ({ key: a.key, part: a.part, final: a.final, to: a.to, ms: 100, sure: 0.95, known: 1, lang: 'en', ...o });

test('second reader: corrects a line while it is spoken, then once more at the end', () => {
  const { out, c, feed, asks } = rig(); feed(1, 20, 1); const [a] = asks(); assert.equal(a.final, false); assert.ok(a.f.length > 16000);
  c.answer(reply(a, { text: 'hello there' })); assert.match(words(out.at(-1)), /^hello there/); assert.equal(out.at(-1).done, false);
  feed(0, 20); const end = asks().at(-1); assert.equal(end.final, true); assert.equal(out.filter((o) => o.done).at(-1).wait, true);
  c.answer(reply(end, { text: 'hello there my friend' })); const last = out.filter((o) => o.done).at(-1); assert.equal(words(last), 'hello there my friend'); assert.equal(last.wait, false);
});
test('second reader: an unsure answer changes nothing, a late one is ignored', () => {
  const { out, c, feed, asks } = rig(); feed(1, 20, 1); const [a] = asks(), before = out.length; c.answer(reply(a, { text: 'nonsense', sure: 0.3 })); assert.equal(out.length, before);
  feed(0, 20); const n = out.length; c.answer(reply(a, { text: 'too late' })); assert.equal(out.length, n);
});
test('second reader: another language is noticed by the voice alone and shown in English', () => {
  const { out, c, feed, asks } = rig(true); feed(0, 20, 0.05); assert.equal(asks().length, 0, 'noise is not a voice'); feed(1, 25, 0.9);
  c.answer(reply(asks()[0], { text: 'Buenas noches', lang: 'es', english: 'Good evening' })); let s = out.at(-1).segs[0]; assert.deepEqual([s.parts[0].t, s.lang, s.from], ['Good evening', 'es', 'Buenas noches']);
  feed(0, 20); c.answer(reply(asks().at(-1), { text: 'Buenas noches a todos', lang: 'es', english: 'Good evening everyone' })); s = out.filter((o) => o.done).at(-1).segs[0]; assert.deepEqual([s.parts[0].t, s.from], ['Good evening everyone', 'Buenas noches a todos']);
});
test('second reader: a call sign one sign off is mended when it was heard before', () => {
  assert.equal(mend('this is Kilo Victor 9 Oster. Hello', ['KV9O']), 'this is KV9O. Hello'); assert.equal(mend('Whiskey One Elsa Whiskey, and I', ['W1AW']), 'W1AW, and I');
  assert.equal(mend('this is Kilo Victor 9 Papa', ['KV9O']), 'this is Kilo Victor 9 Papa', 'a proper call of its own stays'); assert.equal(mend('nine of us', ['KV9O']), 'nine of us');
  assert.equal(marks('This is Whiskey One Alpha Whiskey, I changed it')[1].call, 'W1AW'); assert.equal(marks('kilo victor nine oscar a nice day')[0].call, 'KV9O');
});
test('people: no call is noted after ten quiet minutes and cleared by a call', () => {
  const at = (i) => { const e = new Array(16).fill(0); e[i] = 1; return e; }, v = new Voices(); v.hear(at(0), 5, null, null, 0); v.hear(at(0), 5, null, null, 500); assert.equal(v.list[0].silent, false);
  const t = v.hear(at(0), 5, null, null, 700); assert.equal(v.list[0].silent, true); v.learn(t, { call: 'KV9O', sure: 2 }, null, 700); assert.deepEqual([v.list[0].silent, v.list[0].name], [false, 'KV9O']);
});
test('people: swear words are counted for the person who said them', () => {
  const out = [], e = new Array(16).fill(0); e[0] = 1; const c = new Captioner({ open() { let t = 0; const tokens = [], times = []; const r = () => ({ text: tokens.join('').trim(), tokens: [...tokens], times: [...times] }); return { hear(x) { if (x[0]) { tokens.push(' damn'); times.push(t); } t += 0.5; return r(); }, end: r }; } }, (o) => out.push(o), () => e);
  for (const v of [1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0]) { c.push(new Float32Array(8000).fill(v)); while (c.step()); } assert.equal(out.filter((o) => o.people).at(-1).people[0].rude, 8);
});
test('second reader: the picture of sound has the right size and level', () => {
  const m = mel(Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i * 0.4))); assert.deepEqual(m.dims, [1, 128, 100]); assert.ok(m.data.every(Number.isFinite)); assert.ok(Math.abs(m.data.subarray(0, 100).reduce((a, b) => a + b)) < 0.1);
});
test('downloads: an archive gives only the files asked for, and damage is noticed', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigdeck-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Two small files, packed with tar and bzip2.
  const file = path.join(dir, 'x.tar.bz2'), data = Buffer.from(PACKED, 'base64'); fs.writeFileSync(file, data); untar(file, dir, ['a.txt']);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'hello hello hello\n'.repeat(400)); assert.ok(!fs.existsSync(path.join(dir, 'b.txt')));
  fs.writeFileSync(file, data.subarray(0, data.length >> 1)); assert.throws(() => untar(file, dir, ['a.txt']));
  assert.equal(Object.keys(LANGUAGE).length, 14); for (const l of Object.values(LANGUAGE)) for (const [n, sum, at] of Object.values(l.files)) assert.ok(n > 1000 && /^[0-9a-f]{64}$/.test(sum) && at.startsWith('main-workspace/')); assert.ok(SECOND.inside['tokens.txt']);
});
