'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Voices } = require('../src/speech/voices');
const { Captioner } = require('../src/speech/captioner');
const { marks } = require('../src/speech/calls');
const { ownCall, note } = require('../src/speech/ident');
const own = (t) => ownCall(marks(t))?.call ?? null;
// Voices as directions in space: `at(0, 0.2)` is person 0, a little off.
const at = (who, off = 0) => { const e = new Array(16).fill(0); e[who] = 1; e[15] = off; return e; };

test('voices: each person keeps one number, and short or unclear speech names nobody new', () => {
  const v = new Voices(), a = v.hear(at(0), 5), b = v.hear(at(1), 5);
  assert.deepEqual([a.num, b.num], [1, 2]); assert.equal(v.hear(at(0, 0.4), 3), a); assert.equal(v.hear(at(1, 0.4), 3), b);
  assert.equal(v.hear(at(2), 1), null, 'one second is too little for a new person');
  const between = at(0); between[1] = 1; assert.equal(v.hear(between, 5), null, 'halfway between two people'); assert.equal(v.list.length, 2);
  v.clear(); const c = v.hear(at(3), 5); assert.equal(c.num, 1); assert.notEqual(c.id, a.id, 'old lines keep their own voice');
});
test('voices: two numbers that prove to be one person are joined, unless their names differ', () => {
  const v = new Voices(), a = v.hear(at(0), 4), b = v.hear(at(1), 4); a.name = 'KV9O'; b.at = a.at;
  b.name = 'W1AW'; assert.equal(v.merge(), null); b.name = ''; assert.deepEqual(v.merge(), [a, b]); assert.deepEqual(v.list, [a]);
});
test('voices: no two people in a conversation ever share a color', () => {
  const far = (i) => { const e = new Array(40).fill(0); e[i] = 1; return e; }, v = new Voices();
  for (let i = 0; i < 10; i++) v.hear(far(i), 5);
  v.join(v.list[0], v.list[4]); v.join(v.list[1], v.list[6]);
  for (let i = 12; i < 40; i++) v.hear(far(i), 5);
  assert.equal(v.list.length, 24); assert.equal(new Set(v.list.map((x) => x.color)).size, 24);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../renderer/app.js'), 'utf8'), colors = /COLORS = (\[[^\]]+\])/.exec(src)[1].match(/#\w{6}/g);
  assert.equal(new Set(colors).size, 24, 'the window has a color for each');
});
test('names: only a call sign the speaker gives as their own counts', () => {
  for (const t of ['W1AW, this is kilo victor nine oscar, good evening', 'Thanks W1AW, 73, KV9O clear', 'KV9O, standing by', 'CQ CQ this is KV9O calling CQ']) assert.equal(own(t), 'KV9O', t);
  for (const t of ['Back to you KV9O', 'Is this KV9O?', 'This is the KV9O net', 'I heard KV9O this morning', 'Thanks KV9O, over']) assert.equal(own(t), null, t);
});
test('names: a wrong one is corrected, two voices never share one, and the operator has the last word', () => {
  const v = new Voices(), a = v.hear(at(0), 4), b = v.hear(at(1), 4), hear = (x, call, sure = 2) => note(x, { call, sure }, v.list);
  hear(a, 'W1AW', 1); assert.equal(a.name, '', 'a weak hint alone is not enough'); hear(a, 'W1AW'); assert.equal(a.name, 'W1AW');
  hear(a, 'KV9O'); assert.equal(a.name, 'W1AW'); hear(a, 'KV9O'); hear(a, 'KV9O'); assert.equal(a.name, 'KV9O');
  hear(b, 'KV9O'); assert.equal(b.name, '', 'already taken by the voice that said it more'); b.name = 'JIM'; b.mine = true; for (let i = 0; i < 5; i++) hear(b, 'W1AW'); assert.equal(b.name, 'JIM');
});
// Sound in which every sample holds the number of its speaker, and an engine that "hears" one word each 0.4 s.
test('captions: a line is split where the voice changes, then named, counted and forgotten', () => {
  const RATE = 16000, script = { 1: ' this is KV9O hello to all of you', 2: ' KV9O this is W1AW nice to hear you' };
  const engine = { open() { let t = 0; const tokens = [], times = [], i = {}; const r = () => ({ text: tokens.join('').trim(), tokens: [...tokens], times: [...times] });
    return { hear(x) { const who = x[0]; if (who && Math.round(t * 10) % 4 === 0) { const w = script[who].trim().split(' '); i[who] ??= 0; if (i[who] < w.length) { tokens.push(' ' + w[i[who]++]); times.push(t); } } t += x.length / RATE; return r(); }, end: r }; } };
  const out = [], c = new Captioner(engine, (o) => out.push(o), (f) => { let n = 0, s = 0; for (const x of f) if (x) { n++; s += x; } return at(Math.round(s / n)); });
  const talk = (who, sec) => { for (let i = 0; i < sec * 10; i++) c.push(new Float32Array(1600).fill(who)); while (c.step()); };
  talk(1, 3.2); talk(0, 1.2); talk(2, 3.2); talk(0, 2); 
  const line = out.find((o) => o.done); assert.equal(line.segs.length, 2); assert.notEqual(line.segs[0].voice, line.segs[1].voice);
  assert.deepEqual(out.at(-1).people.map((p) => p.name), ['KV9O', 'W1AW']);
  c.sent(); assert.equal(out.at(-1).you, true); c.rename(line.segs[0].voice, 'JIM'); assert.equal(out.at(-1).people[0].name, 'JIM');
  c.join(line.segs[0].voice, line.segs[1].voice); assert.equal(out.at(-1).people.length, 1); c.forget(); assert.deepEqual(out.at(-1), { people: [], you: false });
});
