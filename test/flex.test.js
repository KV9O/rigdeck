'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { MODELS } = require('../src/radio/models');
const { Station } = require('../src/radio/station');
const { SimFlex } = require('../src/sim/flex');
const { Recorder } = require('../src/diag');
const { pack, unpack, findFlex, KIND } = require('../src/radio/flex-link');

const M = MODELS.flex6000, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 5000) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await sleep(5); } assert.fail('timed out waiting for ' + what); }
async function join(t, o = {}, opts = {}, wait = true) {
  const sim = new SimFlex({ model: M, ...o }), st = new Station('flex6000'), said = [];
  t.after(async () => { st.disconnect(); await sleep(60); sim.stop(); });
  st.on('notice', (x) => said.push(x));
  const at = await sim.start();
  st.connect('flex6000', { ...at, ...opts });
  if (wait) await until(() => st.online && st.state.rfPower !== undefined && st.rig.pan, 'the radio');
  return { sim, st, said, mine: () => sim.slices[st.rig.rx] };
}

test('Flex packets survive a round trip, and others are ignored', () => {
  const p = unpack(pack(KIND.AUDIO, 0x84000001, 21, Buffer.from('12345678')));
  assert.deepEqual([p.stream, p.kind, p.count, p.data.toString()], [0x84000001, KIND.AUDIO, 5, '12345678']);
  assert.equal(pack(KIND.AUDIO, 1, 0, Buffer.alloc(1024))[0], 0x18);
  for (const b of [Buffer.alloc(1), Buffer.alloc(28, 0xff), pack(KIND.AUDIO, 1, 0, Buffer.alloc(64)).subarray(0, 20)]) assert.ok(!unpack(b)?.data.length);
});

test('a Flex on the network is found by what it announces', async (t) => {
  const s = dgram.createSocket('udp4'); t.after(() => s.close());
  const text = 'model=FLEX-6600 serial=1 version=3.8.19.0 nickname=My_Shack callsign=N0SIM ip=192.168.1.50 port=4992';
  const p = pack(KIND.FOUND, 0x800, 0, Buffer.from(text), 3);
  const timer = setInterval(() => s.send(p, 45992, '127.0.0.1'), 50); t.after(() => clearInterval(timer));
  assert.deepEqual(await findFlex(400, 45992), [{ host: '192.168.1.50', model: 'FLEX-6600', name: 'My Shack' }]);
});

test('Flex: joins, tunes, changes mode, keeps both VFOs', async (t) => {
  const { sim, st, mine } = await join(t, {}, { last: '7074000|USB|1|ANT2' });
  assert.equal(st.state.radioName, 'FLEX-6600');
  assert.deepEqual([st.state.freqA, st.state.modeA, st.state.data, mine().mode], [7074000, 'USB', 1, 'DIGU']);
  for (let i = 0; i < 40; i++) st.setFreq(14200000 + i * 10);
  await until(() => mine().RF_frequency === '14.200390', 'the last frequency');
  assert.ok(sim.log.filter((x) => x.startsWith('slice tune')).length < 30, 'a burst of tuning is thinned out');
  await st.setMode('LSB', 3); assert.equal(mine().mode, 'LSB'); assert.equal(mine().filter_lo, '-2100');
  await st.setMode('USB', 1); await st.setData(1);          // what RADE does
  assert.deepEqual([mine().mode, mine().filter_lo, mine().filter_hi], ['DIGU', '50', '3550']);
  st.setFreq(3573000, 'B'); await sleep(50); assert.equal(mine().RF_frequency, '14.200390');
  st.selectVfo('B'); await until(() => mine().RF_frequency === '3.573000', 'VFO B');
  st.selectVfo('A'); await until(() => mine().RF_frequency === '14.200390' && mine().mode === 'DIGU', 'VFO A');
  await sleep(800); assert.deepEqual([st.state.freqA, st.state.freqB, st.state.data], [14200390, 3573000, 1]);
  // Somebody turns the knob on the radio itself.
  mine().RF_frequency = '14.250000'; sim.tell('slice ' + st.rig.rx, { RF_frequency: '14.250000', mode: 'CW' });
  await until(() => st.state.freqA === 14250000 && st.state.modeA === 'CW', 'the radio\'s own change');
});

test('Flex: sound comes in on time, with silence where packets were lost', async (t) => {
  const { sim, st } = await join(t);
  let n = 0, loud = 0; st.on('audio', (p) => { n += p.length / 2; for (let i = 0; i < p.length; i += 2) loud = Math.max(loud, Math.abs(p.readInt16LE(i))); });
  sim.drop = (c) => c % 20 < 3; const t0 = performance.now();
  await sleep(1500);
  const want = (performance.now() - t0) * 24;
  assert.ok(Math.abs(n - want) < 2400, `${n} of ${want}`); assert.ok(loud > 300);
  await until(() => st.state.lost > 0, 'the count of lost packets');
});

test('Flex: band picture and meters', async (t) => {
  const { sim, st } = await join(t);
  let s; st.on('scope', (x) => { s = x; });
  st.setFreq(21200000); await until(() => s && Math.abs((s.lo + s.hi) / 2 - 21200000) < 2 && s.data.length === 1000, 'the picture');
  assert.equal(s.hi - s.lo, 50000); assert.ok(Math.max(...s.data) > 60 && Math.min(...s.data) < 40);
  st.setScopeSpan(100000); await until(() => s.hi - s.lo === 200000, 'a wider picture');
  await until(() => st.state.sMeter > 0 && st.state.tempMeter, 'meters');
  assert.ok(Math.abs(st.state.sMeter - 40) < 20); assert.equal(st.state.vdMeter, 138); assert.equal(st.state.tempMeter, 41);
  st.set('rfPower', 255); assert.equal(await st.setPtt(true, 'app'), true);
  await until(() => st.state.poMeter > 50 && st.state.poMeter <= 100, 'power'); assert.equal(st.state.swrMeter, 30);
  assert.ok(sim.keyed);
});

test('Flex: every setting reaches the radio and reads back the same', async (t) => {
  const { sim, st, mine } = await join(t);
  const all = { ...M.params };
  for (const [k, c] of Object.entries(all)) {
    if (c.ro) continue;
    const v = k === 'breakIn' ? 0 : k === 'agc' ? 3 : k === 'ritOffset' ? -350 : c.enc(true) === '1' && c.dec('1') === true ? true : 128;
    await st.set(k, v); await sleep(5);
    const where = c.on === 'slice' ? mine() : sim.tx;
    assert.equal(String(where[c.field]), c.enc(v), k);
  }
  await sleep(1400);
  for (const k of ['nb', 'rit', 'comp', 'vox', 'dialLock']) assert.equal(st.state[k], true, k);
  assert.equal(st.state.ritOffset, -350); assert.equal(st.state.agc, 3);
  st.set('tuner', 2); await until(() => st.state.tuner === 2, 'tuning'); await until(() => st.state.tuner === 1, 'tuned');
});

test('Flex: transmits this computer\'s sound, plays the last word, then gives the microphone back', async (t) => {
  const { sim, st } = await join(t);
  const tone = (n) => { const b = Buffer.alloc(960); for (let i = 0; i < 480; i++) b.writeInt16LE(Math.round(9000 * Math.sin((n * 480 + i) / 24000 * 2 * Math.PI * 1000)), i * 2); return b; };
  assert.equal(await st.setPtt(true, 'app', true), true);
  assert.ok(sim.keyed); assert.equal(sim.tx.dax, '1'); assert.equal(st.state.ptt, true);
  for (let i = 0; i < 25; i++) { st.sendAudio(tone(i)); await sleep(20); }
  const p = st.setPtt(false, 'app'); assert.equal(st.state.ptt, false);
  const end = performance.now(); await p; assert.ok(!sim.keyed);
  const n = sim.txAudio.reduce((a, x) => a + x.data.length / 8, 0);
  assert.ok(n >= 25 * 480 + 960 && n < 25 * 480 + 960 + 128, 'every sample arrived: ' + n);
  assert.ok(performance.now() - end < 400);
  sim.txAudio.forEach((x, i) => { assert.equal(x.count, i & 15); assert.equal(x.data.length, 1024); });
  const v = sim.txAudio.slice(-10, -2).flatMap((x) => Array.from({ length: 128 }, (_, i) => x.data.readFloatBE(i * 8)));
  assert.ok(Math.abs(Math.max(...v) - 9000 / 32768) < 0.01);
  assert.equal(await st.setPtt(true, 'app', false), true); assert.equal(sim.tx.dax, '0', 'the radio\'s own microphone'); await st.setPtt(false, 'app');
});

test('Flex: letting go at any moment never leaves it transmitting', async (t) => {
  const { sim, st } = await join(t);
  for (const ms of [0, 1, 5, 15, 25, 60]) { sim.keyMs = 20; const p = st.setPtt(true, 'app', true); await sleep(ms); await st.setPtt(false, 'app'); await p; await sleep(60); assert.ok(!sim.keyed, ms + ' ms'); assert.equal(st.state.ptt, false); }
  // Key again while the last sound is still playing out: the new over must stay on.
  await st.setPtt(true, 'app', true); st.sendAudio(Buffer.alloc(1920)); const off = st.setPtt(false, 'app'); assert.equal(await st.setPtt(true, 'app', true), true); await off; await sleep(100); assert.ok(sim.keyed);
  let deaf = 2; sim.deafTo = () => deaf-- > 0; await st.setPtt(false, 'app'); assert.ok(!sim.keyed, 'asked again until it stopped');
});

test('Flex: a slow amplifier is waited for, and a refusal is explained', async (t) => {
  const { sim, st, said } = await join(t);
  sim.keyMs = 900; assert.equal(await st.setPtt(true, 'app'), true); assert.equal(st.state.ptt, true); await st.setPtt(false, 'app');
  sim.refuse = 'OUT_OF_BAND'; assert.equal(await st.setPtt(true, 'app'), false); assert.equal(st.state.ptt, false); assert.match(said.join(), /outside the bands/);
  sim.refuse = 'code'; assert.equal(await st.setPtt(true, 'app'), false); assert.ok(!sim.keyed);
  sim.refuse = ''; await sleep(50); sim._interlock({ state: 'TRANSMITTING', tx_client_handle: '0x11112222' }); await sleep(30);
  assert.equal(st.state.ptt, false, 'another station is not us'); assert.equal(await st.setPtt(true, 'app'), false); assert.match(said.join(), /Another station/);
});

test('Flex: split opens a second receiver and closes it again', async (t) => {
  const { sim, st, said, mine } = await join(t);
  st.setFreq(14195000); st.setFreq(14205000, 'B'); await st.set('split', true);
  assert.equal(st.state.split, true); const b = sim.slices[st.rig.txs];
  assert.deepEqual([b.RF_frequency, b.tx, mine().tx], ['14.205000', '1', 0]);
  st.setFreq(14206000, 'B'); await until(() => b.RF_frequency === '14.206000', 'the transmit frequency');
  await st.setPtt(true, 'app'); assert.equal(b.tx, '1'); await st.setPtt(false, 'app');
  await st.set('split', false); await sleep(30); assert.equal(Object.keys(sim.slices).length, 1); assert.equal(mine().tx, '1');
  sim.receivers = 1; await st.set('split', true); assert.ok(!st.state.split); assert.match(said.join(), /no free receiver/);
});

test('Flex: typed CW', async (t) => {
  const { sim, st } = await join(t);
  await st.setMode('CW'); st.sendCw('cq de n0sim'); await until(() => sim.cw === 'CQ DE N0SIM', 'the text'); st.stopCw(); await until(() => sim.cw.endsWith('<stop>'), 'the stop');
});

test('Flex: leaves other programs alone, and cleans up after itself', async (t) => {
  const { sim, st } = await join(t, { receivers: 3, others: [{ dax: 1, tx: 1 }] });
  assert.equal(st.rig.rx, '1'); assert.ok(sim.log.includes('stream create type=dax_rx dax_channel=2'));
  assert.equal(st.rig.txs, null); await st.setPtt(true, 'app', true); assert.ok(sim.keyed);
  st.disconnect(); await until(() => !sim.keyed && !sim.slices[1], 'the goodbye');
  assert.ok(sim.slices[0]); assert.ok(sim.log.includes('transmit set dax=0')); assert.equal(st.state.link, 'offline');
});

test('Flex: says what went wrong', async (t) => {
  const full = await join(t, { receivers: 1, others: [{}] }, {}, false);
  await until(() => full.st.state.link === 'failed', 'the refusal'); assert.match(full.st.state.linkText, /receivers are in use/);
  const st = new Station('flex6000'); st.connect('flex6000', { host: '127.0.0.1', port: 9 });
  await until(() => st.state.link === 'failed', 'nothing there'); assert.match(st.state.linkText, /does not answer like/);
  const gone = await join(t); gone.sim.sock.destroy(); await until(() => gone.st.state.link === 'failed', 'the loss'); assert.equal(gone.st.state.ptt, false);
});

test('Flex: a problem report holds nothing personal', async (t) => {
  const sim = new SimFlex({ model: M }), st = new Station('flex6000'), rec = new Recorder(st); t.after(() => { st.disconnect(); sim.stop(); });
  st.connect('flex6000', await sim.start()); await until(() => st.online, 'the radio');
  sim.status('radio slices=3 callsign=N0SIM nickname=Shack'); sim.status('client 0x5A1C0DE7 connected client_id=72E8C7F3 station=Dave program=X');
  st.sendCw('secret words'); await sleep(200);
  const { Settings } = require('../src/settings'); const os = require('node:os');
  const text = rec.report({ station: st, settings: { data: { ...new Settings(os.tmpdir() + '/none-' + process.pid, { isEncryptionAvailable: () => false }).data, host: '127.0.0.1' } }, tci: { clients: [] }, version: 'x' });
  for (const x of ['N0SIM', 'Shack', '1234-5678', '72E8C7F3', 'Dave', 'SECRET']) assert.ok(!text.includes(x), x);
  assert.match(text, /slice tune|slice create/);
});
