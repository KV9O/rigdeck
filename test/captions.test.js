'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { marks, isCall } = require('../src/speech/calls');
const { Captioner } = require('../src/speech/captioner');
const { ModelStore } = require('../src/speech/model');
const { Cleaner } = require('../src/speech/cleaner');
const say = (t) => marks(t).map((p) => (p.call ? `[${p.call}]` : p.fun ? `<${p.said}>` : p.t)).join('');

test('captions: spoken and written call signs are found, other words are left alone', () => {
  assert.equal(say('This is kilo victor nine oscar, standing by.'), 'This is [KV9O], standing by.');
  assert.equal(say('C Q C Q from Whiskey One Alpha Whiskey'), 'CQ CQ from [W1AW]');
  assert.equal(say('C two C two. This is W1AW'), 'CQ CQ. This is [W1AW]'); assert.equal(say('vitamin C two times'), 'vitamin C two times');
  assert.equal(say('VE3FTP and 2e0abc and W1AW/4, seventy three'), '[VE3FTP] and [2E0ABC] and [W1AW/4], 73');
  for (const t of ['Zero victor nine oscar', 'Victor nine oscar', 'two of the four golf courses in November', 'an IC7700, a K3, 100W on 40M, 5x9', 'Mike, one hotel in India']) assert.equal(say(t), t);
  assert.ok(isCall('KV9O') && isCall('G4ABC/P')); for (const c of ['../x', 'KV9O?x=1', '', null, 'HELLO']) assert.ok(!isCall(c));
});
test('captions: swear words are covered, harmless words that contain them are not', () => {
  assert.equal(say('Oh shit, goddamn it, that bastard'), 'Oh <shit>, <goddamn it>, that <bastard>');
  for (const t of ['I assess the class in Scunthorpe', 'the hell of it', 'a shitake mushroom', 'Dick and Mr. Pratt', 'a scrap dealer']) assert.equal(say(t), t);
  assert.notEqual(marks('shit', 1)[0].t, marks('shit', 2)[0].t);
});

// A stand-in for the engine: each piece of sound is one word, 0 is silence.
const engine = { open() { const said = []; return { hear(x) { if (x[0]) said.push('w' + x[0]); return { text: said.join(' ') }; }, end: () => ({ text: said.join(' ') }) }; } };
const words = (o) => o.segs.map((x) => x.parts.map((p) => p.t ?? p.call).join('')).join('|');
const piece = (v) => Float32Array.from({ length: 1600 }, () => v), drain = (c) => { while (c.step()); };
test('captions: a pause ends the line, and so does retuning', () => {
  const out = [], c = new Captioner(engine, (o) => out.push(o));
  for (const v of [1, 2, ...Array(17).fill(0), 3]) c.push(piece(v)); drain(c);
  const done = out.filter((o) => o.done); assert.deepEqual(done.map(words), ['w1 w2']);
  assert.deepEqual([words(out.at(-1)), out.at(-1).done, out.at(-1).id], ['w3', false, 2]);
  c.finish(); c.push(piece(4)); drain(c); assert.deepEqual(out.slice(-2).map((o) => [words(o), o.done, o.id]), [['w3', true, 2], ['w4', false, 3]]);
});
test('captions: silence makes no lines, and falling behind skips ahead', () => {
  const out = [], c = new Captioner(engine, (o) => out.push(o));
  for (let i = 0; i < 500; i++) { c.push(piece(0)); c.step(); } assert.deepEqual(out, []);
  for (let i = 0; i < 90; i++) c.push(piece(1)); assert.equal(out.filter((o) => o.late).length, 1); assert.ok(c.waiting < 80000);
});

const sum = (b) => createHash('sha256').update(b).digest('hex');
function shop(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigdeck-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const data = { a: Buffer.from('small'), b: Buffer.alloc(50000, 7) }, asked = [];
  const model = { id: 'm', from: 'x/', files: Object.fromEntries(Object.entries(data).map(([k, b]) => [k, [b.length, sum(b)]])) };
  const fetch = async (url, { headers, signal }) => {
    const b = data[url.slice(2)], at = +/\d+/.exec(headers.Range || '0')[0]; let i = at; asked.push([url, at]);
    return new Response(new ReadableStream({ pull(c) { if (i >= b.length) return c.close(); if (fetch.cut && i >= 20000) return c.error(new Error('cut')); c.enqueue(new Uint8Array(b.subarray(i, i + 10000))); i += 10000; } }, { highWaterMark: 0 }), { status: at ? 206 : 200 });
  };
  return { s: new ModelStore(path.join(dir, 'speech'), fetch, model), data, asked, fetch, dir };
}
test('speech file: an interrupted download carries on from where it stopped', async (t) => {
  const { s, asked, fetch } = shop(t); let last = 0;
  fetch.cut = true; await assert.rejects(s.get(() => {})); assert.ok(!s.ready);
  fetch.cut = false; await s.get((n) => { assert.ok(n >= last); last = n; }); assert.ok(s.ready); assert.equal(last, s.total);
  assert.ok(asked.at(-1)[1] > 0, 'asked only for the rest'); s.remove(); assert.ok(!s.ready);
});
test('speech file: a damaged or changed file is refused and removed', async (t) => {
  const { s, data } = shop(t); data.b = Buffer.alloc(50000, 8);
  await assert.rejects(s.get(() => {}), { code: 'DAMAGED' }); assert.ok(!s.ready); assert.deepEqual(fs.readdirSync(s.dir), ['a']);
  data.b = Buffer.alloc(60000, 7); await assert.rejects(s.get(() => {})); assert.ok(!s.ready);
});
test('cleaner: keeps time, and lowers steady noise', () => {
  const c = new Cleaner(), n = 16000 * 6, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = (Math.random() + Math.random() + Math.random() - 1.5) * 0.1;
  const y = []; for (let i = 0; i < n; i += 1600) y.push(...c.process(x.subarray(i, i + 1600)));
  assert.ok(Math.abs(y.length - n) < 2000); const p = (a) => a.reduce((s, v) => s + v * v, 0) / a.length; assert.ok(p(y.slice(n / 2)) < 0.3 * p([...x.slice(n / 2)])); assert.ok(y.every(Number.isFinite));
});
