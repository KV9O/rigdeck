'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { MODELS } = require('../src/radio/models');
const { Station } = require('../src/radio/station');
const { SimFlex, PAN } = require('../src/sim/flex');
const { spectrum } = require('../src/radio/flex');
const { Recorder } = require('../src/diag');
const { pack, unpack, findFlex, KIND } = require('../src/radio/flex-link');

const M = MODELS.flex6000, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 5000) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await sleep(5); } assert.fail('timed out waiting for ' + what); }
async function join(t, o = {}, opts = {}, wait = true) {
  const sim = new SimFlex({ model: M, silent: !!process.env.SILENT, ...o }), st = new Station('flex6000'), said = [];
  t.after(async () => { st.disconnect(); await sleep(60); sim.stop(); });
  st.on('notice', (x) => said.push(x));
  const at = await sim.start();
  st.connect('flex6000', { ...at, ...opts });
  if (wait) await until(() => st.online && st.state.rfPower !== undefined && st.rig.iq, 'the radio');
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
  const { sim, st, mine } = await join(t, { slices: [{ RF_frequency: '7.074000', mode: 'DIGU', rxant: 'ANT2' }] });
  assert.equal(st.state.radioName, 'FLEX-6600');
  assert.deepEqual([st.state.freqA, st.state.modeA, st.state.data, st.state.ant], [7074000, 'USB', 1, 1], 'shows what SmartSDR shows');
  assert.ok(!sim.log.some((x) => /^slice (tune|create|remove)|mode=|^client gui|^display pan (create|remove)/.test(x)), 'and changes none of it');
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

test('The spectrum puts each tone in its place', () => {
  const n = 1024, iq = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const a = 2 * Math.PI * -200 * i / n, b = 2 * Math.PI * 300 * i / n; iq[i * 2] = Math.cos(a) + 0.1 * Math.cos(b); iq[i * 2 + 1] = Math.sin(a) + 0.1 * Math.sin(b); }
  const y = spectrum(iq, n); assert.equal(y.indexOf(Math.max(...y)), 512 - 200); assert.ok(Math.abs(y[312] - y[812] - 20) < 0.5); assert.ok(y[600] < y[812] - 60);
});

test('Flex: band picture from SmartSDR\'s own panadapter, and meters', async (t) => {
  const { sim, st } = await join(t);
  let s; st.on('scope', (x) => { s = x; });
  await until(() => s, 'the picture'); assert.deepEqual([s.lo, s.hi], [14236000 - 24000, 14236000 + 24000]);
  assert.ok(Math.max(...s.data) > 60 && Math.min(...s.data) < 40);
  // The strongest signal must sit where the simulator put it.
  const want = []; for (let k = 2030; k < 2038; k++) if (k % 3) want.push(k * 7000 + (k * 1597) % 3000);
  await sleep(300); const top = s.data.indexOf(Math.max(...s.data)) / s.data.length * 48000 + s.lo; assert.ok(want.some((x) => Math.abs(x - top) < 120), String(top));
  st.setScopeSpan(96000); await until(() => s.hi - s.lo === 192000, 'a wider picture'); st.setScopeSpan(5000); await until(() => s.hi - s.lo === 10000, 'a narrow picture'); assert.ok(s.data.length > 500);
  sim.pans[PAN].center = '14.200000'; sim.tell('display pan 0x40000000', { center: '14.200000' }); sim.change(0, { RF_frequency: '14.201000' }); await until(() => s.lo === 14195000, 'the panadapter moved in SmartSDR'); sim.change(0, { RF_frequency: '14.236000' });
  await until(() => st.state.sMeter > 0 && st.state.tempMeter, 'meters');
  assert.ok(Math.abs(st.state.sMeter - 40) < 20); assert.equal(st.state.vdMeter, 138); assert.equal(st.state.tempMeter, 41);
  st.set('rfPower', 255); assert.equal(await st.setPtt(true, 'app'), true);
  await until(() => st.state.poMeter > 50 && st.state.poMeter <= 100, 'power'); assert.equal(st.state.swrMeter, 30);
  assert.ok(sim.keyed);
});

test('Flex: follows the slice selected in SmartSDR', async (t) => {
  const { sim, st } = await join(t, { slices: [{}, { RF_frequency: '7.180000', mode: 'LSB' }] });
  assert.equal(st.state.freqA, 14236000); assert.ok(!st.state.split);
  sim.select(1); await until(() => st.state.freqA === 7180000 && st.state.modeA === 'LSB', 'the other slice');
  await until(() => +sim.slices[1].dax === 1 && +sim.slices[0].dax === 0, 'its sound'); await until(() => st.state.sMeter > 70, 'its meter');
  let n = 0; st.on('audio', () => { n++; }); await sleep(200); assert.ok(n > 5, 'sound goes on');
  await st.setPtt(true, 'app'); sim.select(0); await sleep(60); assert.equal(st.state.freqA, 7180000, 'not in the middle of an over');
  await st.setPtt(false, 'app'); await until(() => st.state.freqA === 14236000, 'after it');
  sim.close(0); await until(() => st.state.freqA === 7180000, 'the one that is left');
  sim.close(1); await sleep(100); assert.ok(st.online, 'a profile being loaded'); sim.open(2, { RF_frequency: '21.300000', active: 1 }); await until(() => st.state.freqA === 21300000 && +sim.slices[2].dax === 1, 'the new slice');
});

// What a click on a RADE station does: tune, then the right data mode.
const click = async (st, hz, mode) => { await st.setFreq(hz); await st.setMode(mode, 1); await st.setData(1); };
for (const silent of [false, true]) test(`Flex: a click on a station moves both programs${silent ? ', also when the radio does not report it back' : ''}`, async (t) => {
  for (const o of [{}, { stiff: true }]) {
    const { sim, st, mine } = await join(t, { silent, ...o, recall: { 3: '3.650000' } }); let s; st.on('scope', (x) => { s = x; });
    for (const [hz, mode, name] of [[7177000, 'LSB', 'DIGL'], [14240000, 'USB', 'DIGU'], [14330000, 'USB', 'DIGU'], [3803000, 'LSB', 'DIGL'], [28330000, 'USB', 'DIGU']]) {
      await click(st, hz, mode); await sleep(1100);
      assert.equal(Math.round(mine().RF_frequency * 1e6), hz, 'SmartSDR'); assert.equal(mine().mode, name);
      assert.deepEqual([st.state.freqA, st.state.modeA, st.state.data], [hz, mode, 1], 'RigDeck');
      assert.ok(Math.abs(sim.pans[PAN].center * 1e6 - hz) <= 1e5, 'in view there'); assert.ok(s.lo < hz && s.hi > hz, `in view here ${s.lo} ${hz} ${s.hi}`);
    }
    // Turning the wheel quickly ends where the wheel stopped.
    for (let i = 1; i <= 40; i++) { st.setFreq(28330000 + i * 100); await sleep(4); } await sleep(800); assert.deepEqual([mine().RF_frequency, st.state.freqA], ['28.334000', 28334000]); st.disconnect();
  }
});

test('Flex: tells where the passband sits in the sound', async (t) => {
  const { st } = await join(t), at = () => [st.state.passLo, st.state.passHi]; assert.deepEqual(at(), [100, 2800]);
  await st.setMode('LSB'); await until(() => st.state.modeA === 'LSB' && at().join() === '100,2800', 'LSB'); await st.setMode('CW'); await until(() => at().join() === '400,800', 'CW'); await st.setMode('AM'); await until(() => at().join() === '0,4000', 'AM');
});

test('Flex: a locked slice says so', async (t) => {
  const { sim, st, said } = await join(t, { slices: [{ lock: 1 }] }); await st.setFreq(7177000); assert.match(said.join(), /locked/); assert.equal(st.state.freqA, 14236000); assert.equal(sim.slices[0].RF_frequency, '14.236000');
});

test('Flex: the picture stays on a slice away from the middle of the panadapter', async (t) => {
  const { sim, st } = await join(t); let s; st.on('scope', (x) => { s = x; });
  sim.change(0, { RF_frequency: '14.300000' }); await until(() => s && s.lo < 14300000 && s.hi > 14300000 && s.hi - s.lo === 48000, 'the slice in view'); assert.equal(sim.rate, 192000); await sleep(500);
  const want = []; for (let k = 2035; k < 2050; k++) if (k % 3) want.push(k * 7000 + (k * 1597) % 3000);
  const top = s.data.indexOf(Math.max(...s.data)) / s.data.length * 48000 + s.lo; assert.ok(want.some((x) => Math.abs(x - top) < 150), String(top));
  sim.change(0, { RF_frequency: '14.240000' }); await until(() => s.lo === 14212000 && sim.rate === 48000, 'the middle again');
});

test('Flex: shares DAX channels already in use, and keeps off those of others', async (t) => {
  const a = await join(t, { slices: [{ dax: 3 }], pan: { daxiq_channel: 2 } });
  await until(() => a.st.lan.gotAudio && a.st.lan.gotBand, 'sound and picture');
  a.st.disconnect(); await sleep(60); assert.deepEqual([a.sim.slices[0].dax, a.sim.pans[PAN].daxiq_channel], [3, 2]);
  assert.ok(!a.sim.log.some((x) => /daxiq_rate|slice set 0 dax|daxiq_channel=0/.test(x)));
  const b = await join(t, { slices: [{}, { dax: 1 }] }); assert.equal(+b.sim.slices[0].dax, 2); assert.equal(b.sim.slices[1].dax, 1);
  b.sim.change(0, { dax: 5 }); await until(() => b.sim.log.includes('stream create type=dax_rx dax_channel=5'), 'the new channel');
});

test('Flex: sound arrives even where the radio refuses to be told the port', async (t) => {
  const { st } = await join(t, { deafPort: true }); await until(() => st.lan.gotAudio && st.lan.gotBand, 'sound and picture');
});

test('Flex: without a free DAX IQ channel everything else works', async (t) => {
  const sim = new SimFlex({ model: M }), st = new Station('flex6000'), said = []; t.after(() => { st.disconnect(); sim.stop(); }); st.on('notice', (x) => said.push(x));
  sim.refuseStream = 'dax_iq'; st.connect('flex6000', await sim.start()); await until(() => st.online && said.length, 'the notice');
  assert.match(said.join(), /DAX IQ/); await until(() => st.lan.gotAudio, 'sound');
});

test('Flex: RADE silences the raw signal in SmartSDR and gives it back', async (t) => {
  const { sim, st, mine } = await join(t, { slices: [{}, {}] });
  st.hush(true); await until(() => +mine().audio_mute === 1, 'silence'); assert.equal(st.state.sdrSound, 0);
  sim.select(1); await until(() => +sim.slices[1].audio_mute === 1 && +sim.slices[0].audio_mute === 0, 'the other slice');
  sim.change(1, { audio_mute: 0 }); await sleep(30); st.hush(true); await sleep(30); assert.equal(+sim.slices[1].audio_mute, 0, 'turned back on by hand');
  st.hush(false); st.hush(true); await until(() => +sim.slices[1].audio_mute === 1, 'silence again'); st.disconnect(); await until(() => +sim.slices[1].audio_mute === 0, 'the goodbye');
});

test('Flex: SmartSDR keying the radio shows, and is not cut off by leaving', async (t) => {
  const { sim, st } = await join(t);
  sim.keyed = true; sim._interlock({ state: 'TRANSMITTING', tx_client_handle: '0x2B1C0DE7' }); await until(() => st.state.ptt, 'transmitting');
  st.disconnect(); await sleep(60); assert.ok(sim.keyed); assert.ok(!sim.log.some((x) => x.startsWith('xmit')));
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
  assert.ok(sim.keyed); assert.equal(sim.tx.dax, '1'); assert.equal(st.state.ptt, true); assert.ok(sim.log.includes('dax audio set 1 slice=0 tx=1'));
  for (let i = 0; i < 25; i++) { st.sendAudio(tone(i)); await sleep(20); }
  const p = st.setPtt(false, 'app'); assert.equal(st.state.ptt, false);
  const end = performance.now(); await p; assert.ok(!sim.keyed);
  const n = sim.txAudio.reduce((a, x) => a + x.data.length / 8, 0);
  assert.ok(n >= 25 * 480 + 960 && n < 25 * 480 + 960 + 128, 'every sample arrived: ' + n);
  assert.ok(performance.now() - end < 400); await until(() => sim.tx.dax === '0', 'the microphone of SmartSDR');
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

test('Flex: split shows as SmartSDR has it', async (t) => {
  const { sim, st, said, mine } = await join(t, { slices: [{ tx: 0 }, { RF_frequency: '14.246000', tx: 1 }] });
  await until(() => st.state.split && st.state.freqB === 14246000, 'split');
  st.setFreq(14247000, 'B'); await until(() => sim.slices[1].RF_frequency === '14.247000', 'the transmit frequency');
  await st.setPtt(true, 'app'); assert.equal(+sim.slices[1].tx, 1); await st.setPtt(false, 'app');
  await st.set('split', false); await until(() => !st.state.split && +mine().tx === 1, 'split off');
  await st.set('split', true); await until(() => st.state.split && +sim.slices[1].tx === 1, 'split on');
  // The transmitter left on another band is no split: RigDeck transmits where it shows.
  sim.change(1, { RF_frequency: '7.100000' }); await until(() => !st.state.split, 'no split'); await st.setPtt(true, 'app'); assert.equal(+mine().tx, 1); await st.setPtt(false, 'app');
  await st.set('split', true); assert.match(said.join(), /second slice in SmartSDR/);
});

test('Flex: typed CW', async (t) => {
  const { sim, st } = await join(t);
  await st.setMode('CW'); st.sendCw('cq de n0sim'); await until(() => sim.cw === 'CQ DE N0SIM', 'the text'); st.stopCw(); await until(() => sim.cw.endsWith('<stop>'), 'the stop');
});

test('Flex: works alongside AetherSDR and shares the transmit sound with it', async (t) => {
  const { sim, st } = await join(t, { program: 'AetherSDR' }); await until(() => st.lan.gotAudio && st.lan.gotBand, 'sound and picture');
  const theirs = sim.otherTx(), ours = () => Object.entries(sim.streams).find(([k, s]) => s.type === 'dax_tx' && +k !== theirs)?.[1];
  for (let i = 0; i < 2; i++) {
    await st.setPtt(true, 'app', true); assert.ok(sim.keyed); assert.equal(ours().tx, 1, 'ours for the over');
    await st.setPtt(false, 'app'); await until(() => sim.streams[theirs].tx === 1, 'theirs again');
  }
  // It may take the transmit sound while nobody talks, as in its digital modes.
  sim.pickTx(theirs); await st.setPtt(true, 'app', true); assert.equal(ours().tx, 1); st.disconnect(); await until(() => sim.streams[theirs].tx === 1, 'theirs after leaving');
  const shut = await join(t, { program: 'AetherSDR' }); shut.sim.quit(); await until(() => shut.st.state.link === 'failed', 'the end'); assert.match(shut.st.state.linkText, /^AetherSDR was closed/);
});

test('Flex: sound joins late, blinks, and comes back after a profile', async (t) => {
  const a = await join(t, { lazy: true }); await until(() => a.st.lan.gotAudio, 'sound after the second push');
  const { sim, st } = await join(t); await until(() => st.lan.gotAudio && st.lan.gotBand, 'sound and picture'); const n = sim.log.length;
  sim.change(0, { dax: 0 }); await sleep(100); sim.change(0, { dax: 1 }); await sleep(600);
  assert.ok(!sim.log.slice(n).some((x) => /dax=|stream/.test(x)), 'a blink is left alone');
  sim.lose(); const had = [st.lan.gotAudio, st.lan.gotBand]; await until(() => st.lan.rx && st.lan.iq && st.lan.gotAudio > had[0] && st.lan.gotBand > had[1], 'both again');
  st.disconnect(); await until(() => +sim.slices[0].dax === 0 && +sim.pans[PAN].daxiq_channel === 0, 'the goodbye');
});

test('Flex: a model with narrower DAX IQ shows what it can', async (t) => {
  const { st } = await join(t, { max: 96000 }); let s; st.on('scope', (x) => { s = x; }); await until(() => s, 'the picture');
  st.setScopeSpan(96000); await until(() => s.hi - s.lo === 96000, 'the widest it has');
});

test('Flex: leaves SmartSDR as it was', async (t) => {
  const { sim, st } = await join(t); assert.ok(!sim.log.some((x) => /dax_tx| tx=1/.test(x)), 'takes the transmit sound only when needed');
  await st.setPtt(true, 'app', true); assert.ok(sim.keyed);
  st.disconnect(); await until(() => !sim.keyed && +sim.slices[0].dax === 0 && +sim.pans[PAN].daxiq_channel === 0 && +sim.tx.dax === 0 && !Object.keys(sim.streams).length, 'the goodbye');
  assert.ok(sim.slices[0]); assert.equal(st.state.link, 'offline');
});

test('Flex: says what went wrong', async (t) => {
  const none = await join(t, { sdr: false }, {}, false); await until(() => none.st.state.link === 'failed', 'the wait'); assert.match(none.st.state.linkText, /Open one of them/);
  const empty = await join(t, { slices: [] }, {}, false); await until(() => empty.st.state.link === 'failed', 'the wait'); assert.match(empty.st.state.linkText, /no slice open/);
  const st = new Station('flex6000'); st.connect('flex6000', { host: '127.0.0.1', port: 9 });
  await until(() => st.state.link === 'failed', 'nothing there'); assert.match(st.state.linkText, /does not answer like/);
  const gone = await join(t); gone.sim.sock.destroy(); await until(() => gone.st.state.link === 'failed', 'the loss'); assert.equal(gone.st.state.ptt, false);
  const shut = await join(t); shut.sim.quit(); await until(() => shut.st.state.link === 'failed', 'the end of SmartSDR'); assert.match(shut.st.state.linkText, /SmartSDR was closed/);
});

test('Flex: a problem report holds nothing personal', async (t) => {
  const sim = new SimFlex({ model: M }), st = new Station('flex6000'), rec = new Recorder(st); t.after(() => { st.disconnect(); sim.stop(); });
  st.connect('flex6000', await sim.start()); await until(() => st.online, 'the radio');
  sim.status('radio slices=3 callsign=N0SIM nickname=Shack'); sim.status('client 0x5A1C0DE7 connected client_id=72E8C7F3 station=Dave program=X');
  st.sendCw('secret words'); await sleep(200);
  const { Settings } = require('../src/settings'); const os = require('node:os');
  const text = rec.report({ station: st, settings: { data: { ...new Settings(os.tmpdir() + '/none-' + process.pid, { isEncryptionAvailable: () => false }).data, host: '127.0.0.1' } }, tci: { clients: [] }, version: 'x' });
  for (const x of ['N0SIM', 'Shack', '1234-5678', '72E8C7F3', 'Dave', 'SECRET']) assert.ok(!text.includes(x), x);
  assert.match(text, /slice set/); assert.ok(!text.includes('EBF2F525C77A') && !text.includes('DavePC')); assert.match(text, /sound: yes; band scope: yes/);
});
