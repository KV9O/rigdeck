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

test('voices: what people say helps, and the operator can split, join and choose how strict to be', () => {
  const { clues } = require('../src/speech/ident'), c = (x) => clues(marks(x));
  assert.deepEqual(c('W1AW this is KV9O, thanks Bob, back to you'), { over: true, calls: ['W1AW'], names: ['Bob'] });
  assert.deepEqual(c('My name is Bob and I live in Wisconsin'), { over: false, calls: [], names: [] });
  for (const x of ['How copy?', 'So over to you Jim.', 'Go ahead', 'Good signal, over']) assert.equal(c(x).over, true, x);
  for (const x of ['I drove over the hill', 'It is over there by the tree']) assert.equal(c(x).over, false, x);
  const v = new Voices({ SAME: 0.3, LOW: 0.25 }), a = [], b = []; for (let i = 0; i < 4; i++) { a.push(v.hear(at(0), 4)); b.push(v.hear(at(0, 0.6), 4)); }
  if (v.list.length === 1) { assert.equal(v.split(b[0]), true); assert.ok(v.list.length >= 2); assert.notEqual(a[0].voice, b[0].voice); v.hear(at(0), 4); assert.notEqual(a[0].voice, b[0].voice, 'and they stay apart');
    v.join(voice(v, a[0]), voice(v, b[0])); assert.equal(a[0].voice, b[0].voice); }
  else assert.fail('the two should start as one');
  v.strict(2); v.strict(0);
});

test('voices: splitting twice keeps all three apart, and joining takes only the two chosen', () => {
  const v = new Voices({ SAME: 0.3, LOW: 0.25, STRAY: 0 }), p = [at(0), at(0, 0.6), at(0, 1.1)].map((e) => [0, 1, 2].map(() => v.hear(e, 6))), id = (n) => p[n][0].voice;
  assert.equal(v.list.length, 1); assert.equal(v.split(p[2][0]), true); if (id(0) === id(1)) v.split(p[1][0]); else v.split(p[2][0]);
  const n = new Set([0, 1, 2].map(id)).size; assert.ok(n >= 2); for (let i = 0; i < 3; i++) v.hear(at(0), 6); assert.equal(new Set([0, 1, 2].map(id)).size, n, 'more speech does not undo it');
  const w = new Voices(), a = w.hear(at(0), 6), b = w.hear(at(1), 6), c = w.hear(at(2), 6); w.join(voice(w, a), voice(w, b)); assert.equal(a.voice, b.voice); assert.notEqual(a.voice, c.voice);
  assert.equal(w.split(b), true); w.join(voice(w, b), voice(w, c)); assert.equal(b.voice, c.voice); assert.notEqual(a.voice, b.voice, 'the third is left alone');
});

test('voices: giving two voices the same call makes them one', () => {
  const told = [], c = new Captioner({ open: () => ({}), feed() {}, close() {} }, (m) => told.push(m)), a = c.voices.hear(at(0), 6), b = c.voices.hear(at(1), 6);
  c.rename(a.voice, 'KV9O', ''); assert.equal(c.voices.list.length, 2); c.rename(b.voice, 'KV9O', ''); assert.equal(c.voices.list.length, 1); assert.equal(a.voice, b.voice); assert.equal(c.voices.list[0].name, 'KV9O');
});

// Captions of digital voice: words by the clock, a voice by who holds the microphone, and what the signal says.
const digital = () => {
  const out = [], engine = { open() { const tokens = [], times = []; let t = 0; const r = () => ({ text: tokens.join('').trim(), tokens: [...tokens], times: [...times] }); return { hear(x) { if (x[0]) { tokens.push(' w' + x[0]); times.push(t); } t += x.length / 16000; return r(); }, end: r }; } };
  const c = new Captioner(engine, (o) => out.push(o), (x) => at(Math.round(Math.max(...x)) - 1));
  return { out, c, people: () => c.voices.list.map((v) => v.name), feed: (who, s) => { for (let i = 0; i < s * 10; i++) c.push(new Float32Array(1600).fill(who)); while (c.step()); } };
};
test('voices: a call sign inside the signal names the voice, even when it comes with the last frame', () => {
  const { c, people, feed } = digital();
  c.signal({ on: true }); feed(1, 6); c.signal({ call: 'W1AW' }); c.signal({ on: false }); feed(0, 3);
  assert.deepEqual(people(), ['W1AW']);
  c.signal({ on: true }); feed(2, 6); feed(0, 3); assert.deepEqual(people(), ['W1AW', ''], 'nobody is named before the call has come');
  c.signal({ call: 'KV9O' }); c.signal({ on: false }); assert.deepEqual(people(), ['W1AW', 'KV9O'], 'words already on the screen get their name');
  c.signal({ on: true }); feed(1, 6); c.signal({ on: false }); feed(0, 3); assert.deepEqual(people(), ['W1AW', 'KV9O'], 'known by voice when the call was lost');
  assert.equal(c.voices.list[0].lines, 2);
});
test('voices: the signal decides over the ear, and the operator over the signal', () => {
  const { out, c, people, feed } = digital(), over = (who, call, s = 5) => { c.signal({ on: true }); feed(who, 0.3); c.signal({ call }); feed(who, s); c.signal({ on: false }); feed(0, 3); };
  over(1, 'W1AW'); over(1, 'K2ABC'); assert.deepEqual(people(), ['W1AW', 'K2ABC'], 'two calls are two people however alike they sound');
  over(3, 'W1AW'); assert.deepEqual(people(), ['W1AW', 'K2ABC'], 'one call is one person however different it sounds');
  over(1, 'K2ABC', 0.7); assert.deepEqual(people(), ['W1AW', 'K2ABC']); assert.equal(c.said.at(-1).segs[0].ticket.voice, c.voices.list[1].id, 'a word or two is enough');
  c.signal({ on: true }); feed(1, 0.5); c.signal({ call: 'K2ABC' }); assert.equal(out.filter((o) => o.segs).at(-1).segs[0].voice, c.voices.list[1].id, 'and the line has its color while they talk'); feed(0, 3);
  const id = c.voices.list[0].id; c.rename(id, 'N0XYZ', 'Bob'); over(1, 'W1AW'); assert.equal(c.voices.list.find((v) => v.id === id).name, 'N0XYZ');
  c.forget(); over(1, 'K9ZZ'); assert.deepEqual(people(), ['K9ZZ']);
});
test('voices: stations straight after each other keep their own words', () => {
  const { c, feed } = digital(); c.signal({ on: true }); feed(1, 4); c.signal({ call: 'W1AW' }); feed(0, 2); feed(2, 4); feed(0, 2); c.signal({ call: 'KV9O' }); c.signal({ on: false });
  const named = c.said.map((l) => c.voices.list.find((v) => v.id === l.segs[0].ticket.voice)?.name); assert.deepEqual(named, ['W1AW', 'KV9O']);
  c.signal({ on: false }); c.signal({ on: false }); feed(0, 3); c.signal({ call: 'N0XYZ' }); assert.equal(c.voices.list.length, 2, 'a call long after an over names nobody');
});
