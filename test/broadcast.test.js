'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Broadcast, place, hints } = require('../src/broadcast');
test('broadcast: only broadcast bands in AM count, never the ham bands', () => {
  for (const f of [720e3, 6.07e6, 9.58e6, 15.14e6]) assert.deepEqual(place(f, 'AM'), { name: '' });
  for (const [f, m] of [[3.885e6, 'AM'], [7.2e6, 'AM'], [14.25e6, 'USB'], [9.58e6, 'USB'], [29.6e6, 'FM'], [146.52e6, 'FM']]) assert.equal(place(f, m), null);
  assert.equal(place(10e6, 'USB').name, 'WWV time signal'); assert.equal(place(101.1e6, 'FM').name, '');
});
test('broadcast: the name comes from what is said, and goes away on another frequency', () => {
  const told = [], b = new Broadcast((x) => told.push(x?.name ?? null));
  b.tune(720e3, 'AM'); b.listen('Good morning, the weather is next.'); b.listen('You are listening to WGN, the voice of Chicago'); b.tune(720.2e3, 'AM'); assert.deepEqual(told, ['', 'WGN']);
  b.tune(780e3, 'AM'); assert.equal(told.at(-1), ''); b.tune(14.2e6, 'USB'); assert.equal(told.at(-1), null); b.listen('This is WGN'); assert.equal(told.at(-1), null);
  b.tune(9.58e6, 'AM'); b.listen('This is the BBC World Service.'); assert.equal(told.at(-1), 'BBC World Service'); b.tune(9.58e6, 'AM', false); assert.equal(told.at(-1), null);
});
test('broadcast: ordinary talk names no station', () => {
  for (const t of ['The WHO said so', 'We know what to do', 'I was listening to him', 'Kids and WiFi', 'This is why']) assert.deepEqual(hints(t).filter((h) => h[1] > 1), [], t);
  assert.deepEqual(hints('News radio K D K A'), [['KDKA', 2]]); assert.deepEqual(hints('This is WHO radio'), [['WHO', 2]]);
});
