'use strict';
const test = require('node:test'), assert = require('node:assert'), { EventEmitter } = require('node:events');
const { Station } = require('../src/radio/station');
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
// A pretend keying port that notes every change of its lines, and can be slow or fail.
function port(o = {}) {
  const log = []; let made = null;
  class Port extends EventEmitter {
    constructor(p) { super(); made = this; this.opts = p; }
    open(cb) { setImmediate(() => { if (o.noOpen) return cb(new Error('No such file')); this.isOpen = true; cb(null); }); }
    set(l, cb) { if (o.dead) return; setTimeout(() => { if (o.fail && (l.rts || l.dtr)) return cb(new Error('x')); log.push(l.rts ? 'rts' : l.dtr ? 'dtr' : 'off'); cb(null); }, o.slow ? (l.rts || l.dtr ? 60 : 5) : 1); }
    write() { log.push('WRITE'); } drain(cb) { setImmediate(cb); }
    close(cb) { if (this.isOpen) { this.isOpen = false; log.push('closed'); this.emit('close'); } cb?.(null); }
  }
  return { Port, log, get made() { return made; } };
}
async function on(t, key, o = {}, opts = {}) {
  const p = port(o), rig = new Station('other'), notes = [], sent = []; rig.on('notice', (n) => notes.push(n)); rig.on('tx-audio', (b) => sent.push(b));
  rig.connect('other', { path: '/dev/x', key, to: 'dev', Port: p.Port, ...opts }); t.after(() => rig.disconnect()); await nap(40);
  return { rig, p, notes, sent };
}
const pcm = Buffer.alloc(4);
test('connecting never raises a keying line, and nothing is ever written to the port', async (t) => {
  const { rig, p } = await on(t, 'rts'); assert.ok(rig.online); assert.ok(p.log.every((x) => x === 'off'));
  await rig.setPtt(true); await rig.setPtt(false); assert.ok(!p.log.includes('WRITE'));
});
for (const key of ['rts', 'dtr']) test(`${key} keys with only its own line`, async (t) => {
  const { rig, p } = await on(t, key); p.log.length = 0;
  assert.equal(await rig.setPtt(true), true); assert.equal(rig.state.ptt, true); assert.equal(await rig.setPtt(false), true); assert.deepEqual(p.log, [key, 'off']);
});
test('a quick press and release ends unkeyed even when the port is slow to key', async (t) => {
  const { rig, p } = await on(t, 'rts', { slow: true }); for (let i = 0; i < 5; i++) { rig.setPtt(true); await nap(3); await rig.setPtt(false); }
  await nap(150); assert.equal(p.log.at(-1), 'off'); assert.equal(rig.state.ptt, false);
});
test('disconnecting while transmitting drops the line before the port closes', async (t) => {
  const { rig, p } = await on(t, 'dtr'); await rig.setPtt(true); rig.disconnect(); await nap(600);
  assert.deepEqual(p.log.slice(-2), ['off', 'closed']); assert.equal(rig.state.ptt, false);
});
test('the time limit unkeys', async (t) => { const { rig, p, notes } = await on(t, 'rts'); rig.txLimitMs = 60; await rig.setPtt(true); await nap(120); assert.equal(p.log.at(-1), 'off'); assert.equal(rig.state.ptt, false); assert.match(notes.join(), /time limit/); });
test('a port that fails to key, or dies, is reported and not shown as transmitting', async (t) => {
  const a = await on(t, 'rts', { fail: true }); assert.equal(await a.rig.setPtt(true), false); assert.equal(a.rig.state.ptt, false);
  const b = await on(t, 'rts'); await b.rig.setPtt(true); b.p.made.close(); await nap(10); assert.equal(b.rig.state.link, 'failed'); assert.equal(b.rig.state.ptt, false);
  const c = await on(t, 'rts', { noOpen: true }); assert.equal(c.rig.state.link, 'failed');
});
test('receive only, or no sound device, never keys', async (t) => {
  for (const [key, o] of [['none', {}], ['rts', { to: '' }], ['nonsense', {}]]) { const { rig, p, notes, sent } = await on(t, key, {}, o); assert.equal(rig.state.canTx, false); for (const who of ['app', 'tci:1']) assert.equal(await rig.setPtt(true, who, true), false); rig.sendAudio(pcm); assert.equal(sent.length, 0); assert.ok(!p.log.includes('rts')); assert.match(notes[0], /receive only/); }
});
test('voice keying opens no port, needs sound, and lets none out between overs', async (t) => {
  const { rig, p, notes, sent } = await on(t, 'vox', {}, { path: '' }); assert.ok(rig.online); assert.equal(p.made, null);
  assert.equal(await rig.setPtt(true, 'app', false), false); assert.match(notes[0], /Microphone/);
  rig.sendAudio(pcm); assert.equal(sent.length, 0);
  assert.equal(await rig.setPtt(true, 'app', true), true); rig.sendAudio(pcm); await rig.setPtt(false); rig.sendAudio(pcm); assert.equal(sent.length, 1);
});
test('one program cannot take or drop another\'s over', async (t) => {
  const { rig } = await on(t, 'rts'); await rig.setPtt(true, 'tci:1'); assert.equal(await rig.setPtt(true, 'tci:2'), false); assert.equal(await rig.setPtt(false, 'tci:2'), false); assert.equal(rig.state.ptt, true); await rig.setPtt(false); assert.equal(rig.state.ptt, false);
});
test('frequency, mode and bands are remembered by hand', async (t) => {
  const { rig } = await on(t, 'none', {}, { start: { freq: 7174000, mode: 'USB' } }); const s = () => rig.state;
  assert.equal(s().freqA, 7174000); rig.setFreq(7180000); await rig.selectBand(rig.model.bands.find((b) => b.lo <= 14.1e6 && b.hi >= 14.1e6).id); assert.ok(s().freqA >= 14e6 && s().freqA < 14.35e6);
  await rig.selectBand(rig.model.bands.find((b) => b.lo <= 7.1e6 && b.hi >= 7.1e6).id); assert.equal(s().freqA, 7180000);
  await rig.selectVfo('B'); rig.setFreq(3800000); await rig.swapVfos(); assert.equal(s().freqA, 3800000); rig.setFreq(NaN); assert.equal(s().freqB, 7180000);
});
