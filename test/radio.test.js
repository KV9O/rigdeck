'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const C = require('../src/radio/civ');
const { encodeCredential } = require('../src/radio/icom-lan');
const { Rig } = require('../src/radio/rig');
const { SimRadio } = require('../src/sim/icom');
const { LIST } = require('../src/radio/models');
const { TciServer } = require('../src/tci/server');
const { Resampler, TxPacer } = require('../src/audio/resample');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(10); }
  assert.fail('timed out waiting for ' + what);
}
async function setup(t, simOpts = {}, login = {}) {
  const sim = new SimRadio(simOpts);
  const port = await sim.start();
  const rig = new Rig();
  t.after(async () => { rig.disconnect(); await sleep(900); sim.stop(); });
  rig.connect({ host: '127.0.0.1', port, username: 'demo', password: 'demo7700', ...login });
  return { sim, rig };
}
const ready = (rig) => until(() => rig.online && rig.state.freqB && !rig.busyVfo && rig.state.modData1 !== undefined, 'initial sync', 15000);

test('CI-V encodings match the manual', () => {
  assert.deepEqual(C.encodeFreq(14074000), [0x00, 0x40, 0x07, 0x14, 0x00]);
  assert.equal(C.decodeFreq(Buffer.from([0x50, 0x34, 0x12, 0x50, 0x00])), 50123450);
  assert.deepEqual(C.PARAMS.rfPower[1].enc(255), [0x02, 0x55]);
  assert.deepEqual(C.PARAMS.ritOffset[1].enc(-1234), [0x34, 0x12, 0x01]);
  assert.equal(C.widthHz('USB', 40), 3600); assert.equal(C.widthHz('CW', 0), 50); assert.equal(C.widthHz('RTTY', 31), 2700); assert.equal(C.widthHz('AM', 49), 10000);
  for (let i = 0; i <= 40; i++) assert.equal(C.widthIndex('USB', C.widthHz('USB', i)), i);
  assert.equal(C.calibrate('s', 120), 0);
  const r = new C.FrameReader();
  assert.equal(r.push(Buffer.from([0xfe, 0xfe, 0xe1])).length, 0);
  assert.deepEqual([...r.push(Buffer.from([0x74, 0x03, 0xfd]))[0].body], [0x03]);
});

test('login encoding', () => {
  // Worked by hand from the substitution table: 'a'(97)+0, 'b'(98)+1.
  assert.deepEqual([...encodeCredential('ab').subarray(0, 3)], [0x38, 0x2e, 0]);
  assert.equal(encodeCredential('x'.repeat(40)).length, 16);
});

test('connects, reads both VFOs and puts the selection back', async (t) => {
  const { sim, rig } = await setup(t);
  sim.vfo = 1;
  await ready(rig);
  assert.equal(rig.state.freqA, 14074000); assert.equal(rig.state.freqB, 7155000);
  assert.equal(rig.state.modeB, 'LSB'); assert.equal(rig.state.vfo, 'B'); assert.equal(sim.vfo, 1);
  assert.equal(rig.state.radioName, 'IC-7700');
});

test('wrong password and a busy radio are explained', async (t) => {
  const a = await setup(t, {}, { password: 'nope' });
  await until(() => a.rig.state.link === 'failed', 'rejection');
  assert.equal(a.rig.state.linkCode, 'auth');
  const b = await setup(t, { busy: true });
  await until(() => b.rig.state.link === 'failed', 'busy');
  assert.match(b.rig.state.linkText, /SHACK-PC/);
});

test('no radio at the address', async (t) => {
  const rig = new Rig();
  t.after(() => rig.disconnect());
  rig.connect({ host: '127.0.0.1', port: 9, username: 'a', password: 'b', timeout: 600 });
  await until(() => rig.state.link === 'failed', 'timeout');
  assert.match(rig.state.linkText, /No answer/);
});

test('operator changes reach the radio; front panel changes come back', async (t) => {
  const { sim, rig } = await setup(t);
  await ready(rig);
  for (let i = 1; i <= 40; i++) rig.setFreq(14074000 + i * 10);
  rig.set('rfPower', 200); rig.set('nb', true);
  await until(() => sim.vfos[0].f === 14074400 && sim.reg.rfPower.value === 200 && sim.reg.nb.value === true, 'sets');
  rig.setFreq(7200000, 'B'); rig.setFreq(14100000, 'A');
  await until(() => sim.vfos[1].f === 7200000 && sim.vfos[0].f === 14100000 && sim.vfo === 0, 'VFO B set behind A');
  await rig.setMode('CW', 2);
  assert.equal(sim.vfos[0].m, 3); assert.equal(sim.vfos[0].fil, 2);
  await sleep(700);
  sim.turnDial(14055000);
  await until(() => rig.state.freqA === 14055000, 'dial');
  await rig.selectBand(3);
  assert.equal(sim.vfos[0].f, 7150000);
});

test('keying waits for the right VFO, times out, and has one owner', async (t) => {
  const { sim, rig } = await setup(t);
  await ready(rig);
  const exec = sim._exec.bind(sim); let keyedOn = null, keying = null;
  sim._exec = (b) => {
    if (b[0] === 0x1c && b[1] === 0 && b[2] === 1) keyedOn = sim.vfo;
    const r = exec(b);
    if (b[0] === 0x07 && b[1] === 1) keying ||= rig.setPtt(true, 'tci:1');   // key while B is selected
    return r;
  };
  rig.setFreq(7201000, 'B');
  await until(() => keying, 'B selected');
  assert.equal(await keying, true);
  assert.equal(sim.vfos[1].f, 7201000);
  assert.equal(keyedOn, 0);
  assert.equal(await rig.setPtt(true, 'tci:2'), false);
  assert.equal(await rig.setPtt(false, 'tci:2'), false);
  assert.ok(sim.keyed);
  await rig.setPtt(false, 'app');
  assert.ok(!sim.keyed);
  rig.txLimitMs = 200;
  await rig.setPtt(true, 'app');
  await until(() => !sim.keyed, 'time limit', 2000);
});

test('disconnecting while transmitting unkeys and returns the session', async (t) => {
  const { sim, rig } = await setup(t);
  await ready(rig);
  await rig.setPtt(true, 'app');
  rig.disconnect();
  await until(() => !sim.keyed && sim.log.includes('token removed') && sim.log.includes('bye'), 'clean goodbye');
});

test('survives 5% packet loss each way', async (t) => {
  const { sim, rig } = await setup(t, { drop: 0.05 }, { timeout: 30000 });
  await until(() => rig.online && rig.state.freqB && rig.state.modData1 !== undefined, 'initial sync', 30000);
  let bytes = 0; rig.on('audio', (p) => { bytes += p.length; });
  rig.setFreq(21234560);
  await until(() => sim.vfos[0].f === 21234560, 'frequency');
  await rig.setPtt(true, 'app'); await until(() => sim.keyed, 'key');
  await rig.setPtt(false, 'app'); await until(() => !sim.keyed, 'unkey');
  bytes = 0; await sleep(3000);
  assert.ok(rig.online); assert.ok(sim.lost > 0);
  assert.ok(bytes > 3 * 32000 * 0.9, `audio ${bytes}`);
});

test('resampler keeps level and rejects aliases', () => {
  const rms = (f) => Math.sqrt(f.reduce((a, b) => a + b * b, 0) / f.length);
  const tone = (hz, rate, n) => Float32Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * hz * i / rate));
  const run = (from, to, hz) => { const r = new Resampler(from, to); const x = tone(hz, from, from); const out = []; for (let i = 0; i < x.length; i += 333) out.push(...r.process(x.subarray(i, i + 333))); return out; };
  const up = run(16000, 48000, 1000);
  assert.ok(Math.abs(up.length - 48000) < 200); assert.ok(Math.abs(rms(up.slice(2000, -2000)) - 0.7071) < 0.01);
  assert.ok(Math.abs(rms(run(48000, 8000, 1500).slice(300, -300)) - 0.7071) < 0.01);
  assert.ok(rms(run(48000, 8000, 6000).slice(300, -300)) < 0.005);
});

class Client {
  constructor(port, opts) { this.text = []; this.bin = []; this.ws = new WebSocket(`ws://127.0.0.1:${port}`, opts); this.ws.on('message', (d, b) => (b ? this.bin.push(d) : this.text.push(d.toString()))); this.ws.on('error', () => { this.refused = true; }); }
  has(x) { return this.text.includes(x); }
}

test('TCI: greeting, control, audio both ways, transmit rules', async (t) => {
  const { sim, rig } = await setup(t);
  await ready(rig);
  const tci = new TciServer(rig);
  const { port } = await tci.start({ port: 0 });
  t.after(() => tci.stop());
  const web = new Client(port, { origin: 'https://example.com' });
  await until(() => web.refused, 'web page refused');

  const c = new Client(port);
  await until(() => c.has('ready;'), 'ready');
  for (const x of ['trx_count:1;', 'channels_count:2;', 'vfo:0,0,14074000;', 'vfo:0,1,7155000;', 'modulation:0,DIGU;', 'tx_enable:0,false;', 'start;']) assert.ok(c.has(x), x);
  assert.equal(c.text.at(-1), 'ready;');

  c.ws.send('VFO:0,0,14080000;'); c.ws.send('modulation:0,lsb;drive:0,50;');
  await until(() => sim.vfos[0].f === 14080000 && sim.vfos[0].m === 0 && sim.vfos[0].data === 0 && sim.reg.rfPower.value === 128, 'TCI sets');
  c.ws.send('vfo:1,0,7000000;nonsense:1;vfo:0,0,;');
  await sleep(150); assert.equal(sim.vfos[0].f, 14080000);

  c.ws.send('audio_start:0;');
  await until(() => c.bin.length > 10, 'audio');
  const b = c.bin[5];
  assert.deepEqual([4, 8, 20, 24, 28].map((o) => b.readUInt32LE(o)), [48000, 3, 2048, 1, 2]);
  assert.equal(b.length, 64 + 2048 * 4);

  let blocked = 0; tci.on('blocked', () => blocked++);
  c.ws.send('trx:0,true,tci;tune:0,true;cw_macros:0,TEST;');
  await until(() => c.has('trx:0,false;') && blocked === 3, 'blocked'); assert.ok(!sim.keyed); assert.equal(sim.cw, '');

  tci.setAllowTx(true);
  const pacer = new TxPacer(8000, (p) => rig.sendAudio(p));
  tci.on('tx-audio-start', () => pacer.start()); tci.on('tx-audio-stop', () => pacer.stop()); tci.on('tx-audio', (f) => pacer.push(f));
  let n = 0;
  c.ws.on('message', (d, bin) => {
    if (!bin || d.readUInt32LE(24) !== 3) return;
    const len = d.readUInt32LE(20), out = Buffer.alloc(64 + len * 4);
    d.copy(out, 0, 0, 64); out.writeUInt32LE(2, 24);
    for (let i = 0; i < len; i += 2, n++) { const v = 0.5 * Math.sin(2 * Math.PI * 1000 * n / 48000); out.writeFloatLE(v, 64 + i * 4); out.writeFloatLE(v, 68 + i * 4); }
    c.ws.send(out);
  });
  c.ws.send('trx:0,true,tci;');
  await until(() => sim.keyed, 'keyed'); await sleep(1500);
  const pcm = Buffer.concat(sim.txFrames.slice(20, 60));
  assert.ok(sim.txFrames.length > 55 && sim.txFrames.length < 90, `frames ${sim.txFrames.length}`);
  let cross = 0, peak = 0;
  for (let i = 2; i < pcm.length; i += 2) { const a = pcm.readInt16LE(i - 2), z = pcm.readInt16LE(i); if (a < 0 && z >= 0) cross++; peak = Math.max(peak, Math.abs(z)); }
  assert.ok(Math.abs(cross / (pcm.length / 2 / 8000) - 1000) < 15, `tone ${cross}`); assert.ok(peak > 15000 && peak < 17500, `peak ${peak}`);

  c.ws.terminate();                       // client crashes mid-transmission
  await until(() => !sim.keyed, 'unkey on crash');
});

// Follows TCITransceiver.cpp in WSJT-X 3.0.2: same commands, same time limits.
test('WSJT-X 3.0.2 can tune, set mode, receive and transmit', async (t) => {
  const { sim, rig } = await setup(t);
  await ready(rig);
  await rig.setMode('LSB');
  const tci = new TciServer(rig);
  const { port } = await tci.start({ port: 0 });
  t.after(() => tci.stop());
  const pacer = new TxPacer(8000, (p) => rig.sendAudio(p));
  tci.on('tx-audio-start', () => pacer.start()); tci.on('tx-audio-stop', () => pacer.stop()); tci.on('tx-audio', (f) => pacer.push(f));

  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const v = { vfo: {} };
  let rxFloats = 0, phase = 0;
  ws.on('message', (d, bin) => {
    if (bin) {
      const type = d.readUInt32LE(24), len = d.readUInt32LE(20);
      if (type === 1) { assert.equal(d.length, 64 + len * 4); rxFloats += len; return; }
      const b = Buffer.alloc(64 + len * 8);           // WSJT-X sends twice the space it fills
      d.copy(b, 0, 0, 12); b.writeUInt32LE(len, 20); b.writeUInt32LE(2, 24);
      for (let i = 0; i < len; i += 2) { const x = 0.5 * Math.sin(phase); phase += 2 * Math.PI * 1500 / 48000; b.writeFloatLE(x, 64 + i * 4); b.writeFloatLE(x, 68 + i * 4); }
      return ws.send(b);
    }
    for (const line of d.toString().split(';').filter(Boolean)) {
      const [name, rest = ''] = line.split(':'), a = rest.split(',');
      if (name === 'protocol') v.esdr3 = a[0] === 'ExpertSDR3';
      if (name === 'start') v.power = true;
      if (name === 'vfo' && a[0] === '0') v.vfo[a[1]] = a[2];
      if (name === 'modulation' && a[0] === '0') v.mode = a[1].toLowerCase();
      if (name === 'trx' && a[0] === '0') v.ptt = a[1] === 'true';
      if (name === 'audio_start' && a[0] === '0') v.audio = true;
    }
  });
  await until(() => v.power && v.esdr3 && v.vfo[0] && v.mode, 'greeting', 2000);
  ws.send('split_enable:false;');
  ws.send('audio_start:0;');
  await until(() => v.audio, 'audio_start reply', 500);
  ws.send('rx_sensors_enable:true,500;'); ws.send('tx_sensors_enable:true,500;');
  ws.send('vfo:0,0,7074000;');
  await until(() => v.vfo[0] === '7074000', 'band change', 2000);
  ws.send('modulation:0,digu;');
  await until(() => v.mode === 'digu', 'mode change', 1000);
  await sleep(1500);
  assert.equal(rig.state.freqA, 7074000); assert.equal(rig.state.modeA, 'USB'); assert.equal(rig.state.data, 1);
  assert.ok(rxFloats > 48000 * 2, `receive audio ${rxFloats}`);

  ws.send('trx:0,true,tci;');
  await sleep(1000);
  assert.notEqual(v.ptt, true); assert.equal(sim.keyed, false);      // refused until allowed
  tci.setAllowTx(true);
  ws.send('trx:0,true,tci;');
  await until(() => v.ptt === true, 'transmit', 1000);
  await sleep(2000);
  assert.equal(sim.keyed, true);
  const pcm = Buffer.concat(sim.txFrames.slice(30, 80));
  let peak = 0, crossings = 0;
  for (let i = 2; i < pcm.length; i += 2) { const x = pcm.readInt16LE(i), y = pcm.readInt16LE(i - 2); peak = Math.max(peak, Math.abs(x)); if (x >= 0 && y < 0) crossings++; }
  assert.ok(Math.abs(crossings / (pcm.length / 2) * 8000 - 1500) < 15, `tone ${crossings / (pcm.length / 2) * 8000}`);
  assert.ok(peak > 14000 && peak < 18500, `peak ${peak}`);
  ws.send('trx:0,false,tci;');
  await until(() => v.ptt === false, 'receive', 1000);
  await until(() => !sim.keyed, 'unkey', 1000);
  ws.close();
});

// Jetfire, the WebSocket library in MacLoggerDX, sends the address it is calling
// as the Origin, with a slash on the end.
test('programs that name their own address get in, web pages do not', async (t) => {
  const { rig } = await setup(t);
  await ready(rig);
  const tci = new TciServer(rig);
  const { port } = await tci.start({ port: 0 });
  t.after(() => tci.stop());
  const attempt = (origin, host) => new Promise((res) => {
    const w = new WebSocket(`ws://127.0.0.1:${port}`, { origin, headers: host ? { Host: host } : {} });
    let got = '';
    w.on('message', (d) => { got += d; if (got.includes('ready;')) { w.close(); res(got.includes('vfo:0,0,14074000;')); } });
    w.on('error', () => res(false));
  });
  for (const o of [undefined, `http://localhost:${port}/`, `http://localhost:${port}`, `ws://localhost:${port}/`, `http://127.0.0.1:${port}/`]) assert.equal(await attempt(o), true, String(o));
  assert.equal(await attempt('http://192.168.1.171:50001/', '192.168.1.171:50001'), true);
  assert.equal(await attempt('http://192.168.1.66:8080', '192.168.1.171:50001'), false);
  for (const o of ['https://example.com', 'https://example.com/', 'http://localhost.example.com/', 'http://localhost@example.com/', 'null', 'file://']) assert.equal(await attempt(o), false, o);
  assert.equal(await attempt('http://evil.example:50001', 'evil.example:50001'), false);
  for (const o of ['MyLogger', 'Station Log 6.1']) assert.equal(await attempt(o), true, o);
  for (const o of ['NULL', 'app://logger', 'chrome-extension://abc', '//evil', 'http:evil']) assert.equal(await attempt(o), false, o);
});

test('programs can use the IPv6 name for this computer, and what they asked for is noted', async (t) => {
  const { rig } = await setup(t);
  await ready(rig);
  if (!Object.values(require('node:os').networkInterfaces()).flat().some((a) => a.address === '::1')) return t.skip('no IPv6 here');
  const tci = new TciServer(rig), left = []; let refused = 0; tci.on('left', (x) => left.push(x)); tci.on('refused', () => refused++);
  const { port } = await tci.start({ port: 0 });
  const w = new WebSocket(`ws://[::1]:${port}`); let got = ''; w.on('message', (d) => { got += d; });
  await until(() => got.includes('ready;'), 'greeting', 1000);
  w.send('vfo:0,0;cw_macros:0,SECRET TEXT;what_is_this:1;'); await new Promise((r) => setTimeout(r, 100)); w.close();
  await until(() => left.length === 1, 'left', 1000);
  assert.deepEqual(left[0].used, ['vfo', 'cw_macros', 'what_is_this']); assert.equal(refused, 0);
  await new Promise((r) => { const b = new WebSocket(`ws://[::1]:${port}`, { origin: 'https://example.com' }); b.on('error', r); }); assert.equal(refused, 1);
  await tci.stop(); assert.equal((await tci.start({ port })).ok, true); await tci.stop();
});

test('the check for unlisted meter readings only reads, and reports what answers', async (t) => {
  const { sim, rig } = await setup(t);
  await ready(rig);
  assert.deepEqual(await rig.probeMeters(), { found: [], silent: [] });
  const seen = [], exec = sim._exec.bind(sim);
  sim._exec = (b) => { if (b[0] === 0x15) { seen.push([...b]); if (b[1] === 0x17) return [0x15, 0x17, 0x00, 0x87]; } return exec(b); };
  assert.deepEqual(await rig.probeMeters(), { found: [{ id: '17', data: '0087' }], silent: [] });
  assert.ok(seen.every((b) => b.length === 2));
  await rig.setPtt(true, 'app');
  assert.match((await rig.probeMeters()).error, /Stop transmitting/);
  await rig.setPtt(false, 'app');
});

for (const m of LIST.filter((x) => x.link === 'lan' && x.family === 'civ' && x.id !== 'ic7700')) test(`${m.name}: signs in, tunes, hears, shows its scope and keys`, async (t) => {
  const sim = new SimRadio({ model: m }), port = await sim.start(), rig = new Rig(m); let heard = 0, sweep = null;
  t.after(async () => { rig.disconnect(); await sleep(900); sim.stop(); });
  rig.on('audio', (b) => { heard += b.length; }); rig.on('scope', (s) => { sweep = s; });
  rig.connect({ host: '127.0.0.1', port, username: 'demo', password: 'demo7700' }); await ready(rig);
  assert.equal(rig.state.radioName + (m.name.includes('Wi-Fi') ? ' by Wi-Fi' : ' by network'), m.name);
  const to = m.fmin > 1e8 ? 144200000 : 7200000; await rig.setFreq(to); await until(() => sim.vfos[sim.vfo].f === to, 'the dial');
  await until(() => heard > 16000, 'sound'); await until(() => sweep?.data.length > 400, 'a whole sweep'); assert.ok(sweep.lo < to && sweep.hi > to);
  assert.ok(m.controls.modOff.some(([n, v]) => /LAN/.test(n) && v === m.netSrc), 'transmit sound can come from the network');
  assert.equal(await rig.setPtt(true, 'app'), true); assert.equal(sim.keyed, true); await rig.setPtt(false, 'app'); assert.equal(sim.keyed, false);
});

test('letting go while the press still waits for its VFO never leaves the radio keyed', async (t) => {
  const { sim, rig } = await setup(t);
  await ready(rig);
  rig.busyVfo = true;
  const on = rig.setPtt(true, 'app'); await sleep(20);
  const off = rig.setPtt(false, 'app'); await off;
  rig.busyVfo = false;
  assert.equal(await on, false); await sleep(300);
  assert.ok(!sim.keyed); assert.equal(rig.state.ptt, false);
  // Another program letting go does not cancel this one's press.
  rig.busyVfo = true;
  const mine = rig.setPtt(true, 'tci:1'); await sleep(20); await rig.setPtt(false, 'tci:2'); rig.busyVfo = false;
  assert.equal(await mine, true); assert.ok(sim.keyed); await rig.setPtt(false, 'tci:1'); assert.ok(!sim.keyed);
});

test('TCI: the next radio may use another audio rate, a quick restart leaves nothing running, and Morse stops with the permission', async () => {
  const rig = new (require('node:events'))(); let stopped = 0, keyed = 0;
  Object.assign(rig, { state: { rxRate: 16000 }, model: LIST[0], setPtt: async (on) => { keyed = on; await sleep(20); return true; }, sendCw() {}, stopCw() { stopped++; } });
  const tci = new TciServer(rig); tci.allowTx = true;
  let frames = 0, chrono = 0;
  const c = { id: 1, rx: true, tx: false, rate: 48000, format: 3, channels: 2, count: 0, pending: [], have: 0, samples: 200, ws: { bufferedAmount: 0, readyState: 1, ping() {}, send(b) { if (typeof b === 'string') return; if (b.readUInt32LE(24) === 3) chrono++; else frames += (b.length - 64) / 8; } } };
  tci.clients.add(c);
  for (const rate of [16000, 24000]) {
    rig.state.rxRate = rate; frames = 0;
    for (let i = 0; i < 50; i++) tci._rxAudio(Buffer.alloc(rate / 50 * 2));
    assert.ok(Math.abs(frames - 48000) < 300, rate + ' gave ' + frames);
  }
  const a = tci._startTx(c, true); tci._stopTx(c); const b = tci._startTx(c, true); await a; await b;
  assert.ok(c.tx && keyed); await sleep(60); assert.ok(chrono > 0);
  tci._stopTx(c); assert.ok(!keyed); chrono = 0; await sleep(60); assert.equal(chrono, 0);
  tci._cw(c, 'CQ'); tci.setAllowTx(false); assert.equal(stopped, 1); tci.setAllowTx(false); assert.equal(stopped, 1);
});
