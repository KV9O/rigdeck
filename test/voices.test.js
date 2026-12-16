'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Voices } = require('../src/speech/voices');
const { Captioner } = require('../src/speech/captioner');
const { marks } = require('../src/speech/calls');
const { ownCall, ownName } = require('../src/speech/ident');
const own = (t) => ownCall(marks(t))?.call ?? null;
// Voices as directions in space: `at(0, 0.2)` is person 0, a little off.
const at = (who, off = 0) => { const e = new Array(16).fill(0); e[who] = 1; e[15] = off; return e; };

const voice = (v, t) => v.list.find((x) => x.id === t.voice);
test('voices: each person keeps one number, and short speech names nobody new', () => {
  const v = new Voices(), a = v.hear(at(0), 5), b = v.hear(at(1), 5);
  assert.deepEqual([voice(v, a).num, voice(v, b).num], [1, 2]); assert.equal(v.hear(at(0, 0.4), 3).voice, a.voice); assert.equal(v.hear(at(1, 0.4), 3).voice, b.voice);
  assert.equal(v.hear(at(2), 1).voice, null, 'one second is too little for a new person'); assert.equal(v.list.length, 2);
  v.clear(); const c = v.hear(at(3), 5); assert.equal(voice(v, c).num, 1); assert.notEqual(c.voice, a.voice, 'old lines keep their own voice');
});
test('voices: an early mistake is put right, and what the operator joined stays joined', () => {
  const v = new Voices({ SAME: 0.5, STRAY: 0 }), odd = at(0, 2), a = v.hear(at(0), 4), b = v.hear(odd, 4); assert.notEqual(a.voice, b.voice);
  for (const x of [0.6, 1, 1.4]) v.hear(at(0, x), 6);
  assert.equal(a.voice, b.voice, 'more speech showed they are one person');
  const w = new Voices(), p = w.hear(at(0), 4), q = w.hear(at(1), 4); w.join(voice(w, p), voice(w, q)); w.hear(at(2), 4); assert.equal(p.voice, q.voice); assert.equal(w.list.length, 2);
});
test('voices: a whole evening stays quick', () => {
  const v = new Voices(), t = Date.now(); for (let i = 0; i < 500; i++) v.hear(at(i % 5, 0.3), 4); assert.equal(v.list.length, 5); assert.ok(v.bits.length <= 150); assert.ok(Date.now() - t < 8000);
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
test('names: a first name counts only when the speaker gives it as their own', () => {
  const name = (t) => ownName(marks(t))?.name ?? null;
  for (const t of ['W1AW this is KV9O, my name is Bob, over', 'The name here is Bob in Wisconsin', "Good evening, name's Bob", 'This is Bob, KV9O', "Hi everyone, I'm Bob", 'Bob here, good evening', 'Handle here is Bob', 'Thanks Jim. This is Bob']) assert.equal(name(t), 'Bob', t);
  assert.deepEqual([ownName(marks('My name is Sanjay')).sure, ownName(marks('My name is Dog')).sure], [2, 1], 'an unknown name must be heard twice'); assert.equal(name('my name is Mike, KV9O'), 'Mike');
  for (const t of ['Thanks Bob, good to hear you', 'Your name is Bob, right?', 'Is this Bob?', "This is Bob's radio", 'This is Wisconsin', "I'm Good", 'Back to you Bob', 'His name is Bob', 'My name is not important', 'This is KV9O', 'Is Bob here?', 'My name is spelled wrong']) assert.equal(name(t), null, t);
});
test('names: a wrong one is corrected, two voices never share a call, and the operator has the last word', () => {
  const v = new Voices({ SAME: 0.5, STRAY: 0 }), a = v.hear(at(0), 4), b = v.hear(at(1), 4), hear = (who, call, sure = 2, first = null) => v.hear(at(who), 4, call && { call, sure }, first && { name: first, sure: 2 }), A = () => voice(v, a), B = () => voice(v, b);
  hear(0, 'W1AW', 1); assert.equal(A().name, '', 'a weak hint alone is not enough'); hear(0, 'W1AW', 2, 'Bob'); assert.deepEqual([A().name, A().first], ['W1AW', 'Bob']);
  hear(0, 'KV9O', 2, 'Rob'); assert.deepEqual([A().name, A().first], ['W1AW', 'Bob'], 'one mishearing changes nothing'); hear(0, 'KV9O'); hear(0, 'KV9O', 2, 'Rob'); assert.deepEqual([A().name, A().first], ['KV9O', 'Rob']);
  hear(1, 'KV9O'); assert.equal(B().name, '', 'already taken by the voice that said it more');
  B().first = 'Jim'; B().mineFirst = true; for (let i = 0; i < 4; i++) hear(1, null, 0, 'Bob'); assert.equal(B().first, 'Jim');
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
  c.sent(); assert.equal(out.at(-1).you, true); c.rename(line.segs[0].voice, 'KV9O', 'Jim'); assert.deepEqual([out.at(-1).people[0].first, out.at(-1).people[0].name], ['Jim', 'KV9O']);
  c.join(line.segs[0].voice, line.segs[1].voice); assert.equal(out.at(-1).people.length, 1); c.forget(); assert.deepEqual(out.at(-1), { people: [], you: false });
});

// Real voice descriptions from simulated conversations, under wide, clear and narrow radio sound. Tuning on one kind only made 0.9.0 join different people.
test('voices: people stay apart whatever the radio sounds like', () => {
  const all = JSON.parse(require('node:zlib').gunzipSync(require('node:fs').readFileSync(require('node:path').join(__dirname, 'voices.json.gz')))); let lost = 0, extra = 0, people = 0;
  for (const d of all) {
    const v = new Voices(), got = d.segs.map((s) => [v.hear(s.e.map((x) => x / 1000), s.s), s.w]), of = {};
    for (const [k, w] of got) if (k.voice) (of[k.voice] ??= {})[w] = (of[k.voice][w] || 0) + 1;
    const found = new Set(Object.values(of).map((o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0])).size; people += d.n; lost += d.n - found; extra += v.list.length - found;
  }
  assert.ok(lost <= 2, `${lost} of ${people} people were taken for someone else`); assert.ok(extra <= 8, `${extra} extra voices`);
});
