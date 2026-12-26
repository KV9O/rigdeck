'use strict';
// Nothing here reaches the real PSK Reporter: messages go to a listener on this computer.
const test = require('node:test'), assert = require('node:assert'), dgram = require('node:dgram');
const { Psk, packet } = require('../src/psk');
const me = { call: 'KV9O', grid: 'EN53', software: 'RigDeck 1' }, T = 1766000000000, heard = (call, o = {}) => ({ call, freq: 14236000, snr: -3.4, mode: 'FREEDV', at: T, ...o });
const quiet = (o) => { const p = new Psk({ host: '127.0.0.1', port: 9, soon: 1e6, spread: 0, ...o }); p.out = []; p.post = async (b) => { p.out.push(b); }; p.use(me); return p; };

// Reads a message the way the server does: templates first, then records by those templates.
function read(b) {
  const r = { len: b.readUInt16BE(2), seq: b.readUInt32BE(8), me: null, list: [] }, shape = {}; let i = 16;
  assert.equal(b.readUInt16BE(0), 10); assert.equal(r.len, b.length);
  while (i < b.length) {
    const id = b.readUInt16BE(i), end = i + b.readUInt16BE(i + 2); let p = i + 4; assert.equal((end - i) % 4, 0);
    if (id === 2 || id === 3) { const t = b.readUInt16BE(p), n = b.readUInt16BE(p + 2); p += id === 3 ? 6 : 4; shape[t] = []; for (let k = 0; k < n; k++) { const f = b.readUInt16BE(p), l = b.readUInt16BE(p + 2); p += 4; if (f & 0x8000) { assert.equal(b.readUInt32BE(p), 30351); p += 4; } shape[t].push([f & 0x7fff, l]); } } else {
      while (end - p > 3) { const o = {}; for (const [f, l] of shape[id]) { const n = l === 65535 ? b[p++] : l; o[f] = l === 65535 ? b.toString('utf8', p, p + n) : n === 1 ? b.readInt8(p) : b.readUInt32BE(p); p += n; } if (id === 0x9992) r.me = o; else r.list.push(o); }
    }
    i = end;
  }
  return r;
}
test('a message reads back with the right fields', () => {
  const r = read(packet(me, [heard('W1AW'), heard('VE3ABC/P', { snr: 12, freq: 7177000 })], 5, 9, T));
  assert.deepEqual(r.me, { 2: 'KV9O', 4: 'EN53', 8: 'RigDeck 1' }); assert.equal(r.seq, 5);
  assert.deepEqual(r.list, [{ 1: 'W1AW', 5: 14236000, 6: -3, 10: 'FREEDV', 11: 1, 150: T / 1000 }, { 1: 'VE3ABC/P', 5: 7177000, 6: 12, 10: 'FREEDV', 11: 1, 150: T / 1000 }]);
});
test('a station is reported once an hour on each band, and never this station', async () => {
  const p = quiet();
  assert.ok(p.add(heard('W1AW'), T)); assert.ok(!p.add(heard('W1AW'), T + 1000)); assert.ok(p.add(heard('W1AW', { freq: 7177000 }), T + 2000));
  for (const bad of [heard('KV9O'), heard('KV9O/P'), heard('HELLO'), heard('K1ABC', { snr: NaN }), heard('K1ABC', { freq: 0 })]) assert.ok(!p.add(bad, T));
  await p.flush(T + 3000); assert.equal(read(p.out[0]).list.length, 2); assert.equal(p.info().sent.length, 2); assert.equal(p.info().waiting.length, 0);
  p.use(null); p.use(me); assert.ok(!p.add(heard('W1AW'), T + 6e5), 'not again after reconnecting'); assert.ok(p.add(heard('W1AW'), T + 37e5));
  await p.flush(T + 37e5); assert.equal(read(p.out[1]).seq, 3); p.use(null);
});
test('messages are five minutes apart, and off means nothing is sent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T });
  const p = quiet({ soon: 20000 }), step = async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 5; i++) await null; };
  p.add(heard('W1AW')); await step(19000); assert.equal(p.out.length, 0); await step(2000); assert.equal(p.out.length, 1);
  p.add(heard('K1ABC')); await step(290000); assert.equal(p.out.length, 1); await step(10000); assert.equal(p.out.length, 2);
  p.add(heard('N1DQ')); p.use(null); await step(9e5); assert.equal(p.out.length, 2); assert.ok(!p.add(heard('N2DQ')));
});
test('a failed message is kept and tried again', async () => {
  const p = quiet(), good = p.post; p.post = async () => { throw new Error(); }; p.add(heard('W1AW'), T); await p.flush(T);
  assert.ok(p.info().failed); assert.equal(p.info().waiting.length, 1); p.post = good; await p.flush(T + 3e5); assert.ok(!p.info().failed); assert.equal(p.info().sent[0].call, 'W1AW'); p.use(null);
});
test('it leaves over the network', async (t) => {
  const s = dgram.createSocket('udp4'); t.after(() => s.close()); await new Promise((r) => s.bind(0, '127.0.0.1', r));
  const p = new Psk({ host: '127.0.0.1', port: s.address().port, soon: 10, spread: 0 }), got = new Promise((r) => s.on('message', r)); p.use(me); p.add(heard('W1AW'));
  assert.equal(read(await got).list[0][1], 'W1AW'); p.use(null);
});
