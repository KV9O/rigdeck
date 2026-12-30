'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { Updates, newer } = require('../src/update');
const make = (answer, more = {}) => { const o = { asked: 0, told: [], t: 0, on: true }; o.u = new Updates({ get: async (url, opt) => { o.asked++; o.url = url; o.opt = opt; return typeof answer === 'function' ? answer() : answer; }, mine: '0.10.30', wanted: () => o.on, tell: (v) => o.told.push(v), now: () => o.t, ...more }); return o; };
const tag = (tag_name) => ({ ok: true, json: async () => ({ tag_name }) });

test('update: versions compare by number, not by letter', () => {
  for (const [a, b] of [['0.10.31', '0.10.30'], ['0.11.0', '0.10.99'], ['1.0.0', '0.99.99'], ['0.10.100', '0.10.30']]) { assert.ok(newer(a, b)); assert.ok(!newer(b, a)); }
  assert.ok(!newer('0.10.30', '0.10.30')); for (const bad of ['', 'x', '1.2', '0.10.31-test', null, undefined]) assert.ok(!newer(bad, '0.10.30'));
});
test('update: tells about a newer version, and only a newer one', async () => {
  let o = make(tag('v0.10.31')); assert.equal(await o.u.look(), 'new'); assert.deepEqual(o.told, ['0.10.31']);
  for (const v of ['v0.10.30', 'v0.10.29']) { o = make(tag(v)); assert.equal(await o.u.look(), 'same'); assert.equal(o.u.found, ''); }
});
test('update: no internet or a strange answer is quiet', async () => {
  for (const a of [() => { throw new Error('offline'); }, { ok: false, json: async () => ({}) }, tag('<img src=x>'), tag(undefined), { ok: true, json: async () => null }, { ok: true, json: async () => { throw new Error('not JSON'); } }]) { const o = make(a); assert.equal(await o.u.look(), 'failed'); assert.deepEqual(o.told, []); }
});
test('update: looks once a day, hourly after a failure, and never when turned off', async () => {
  const o = make(tag('v0.10.30')), H = 3600e3; await o.u.tick(); await o.u.tick(); assert.equal(o.asked, 1);
  o.t = 23 * H; await o.u.tick(); assert.equal(o.asked, 1); o.t = 24 * H; await o.u.tick(); assert.equal(o.asked, 2);
  o.on = false; o.t = 99 * H; await o.u.tick(); assert.equal(o.asked, 2);
  const f = make({ ok: false }); await f.u.tick(); f.t = H / 2; await f.u.tick(); assert.equal(f.asked, 1); f.t = H; await f.u.tick(); assert.equal(f.asked, 2);
});
test('update: the question says nothing about the operator', async () => {
  const o = make(tag('v0.10.30')); await o.u.look();
  assert.equal(o.url, 'https://api.github.com/repos/KV9O/rigdeck/releases/latest'); assert.equal(o.opt.credentials, 'omit'); assert.equal(o.opt.body, undefined);
  assert.deepEqual(Object.keys(o.opt.headers).sort(), ['Accept', 'User-Agent']); assert.equal(o.opt.headers['User-Agent'], 'RigDeck');
});
