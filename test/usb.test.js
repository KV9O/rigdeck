'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const WebSocket = require('ws');
const C = require('../src/radio/civ');
const { LIST, MODELS, profile } = require('../src/radio/models');
const { Station } = require('../src/radio/station');
const { simUsb } = require('../src/sim/usb');
const { TciServer } = require('../src/tci/server');
const { Settings, NOTICE } = require('../src/settings');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(10); }
  assert.fail('timed out waiting for ' + what);
}
async function plug(t, id, simId = id) {
  const sim = simUsb(MODELS[simId]), st = new Station();
  t.after(async () => { st.disconnect(); await sleep(150); sim.stop(); });
  sim.onAudio = (p) => st.lan?.pushAudio?.(p);
  st.connect(id, { path: 'sim', Port: sim.Port });
  if (simId === id) await until(() => st.online && st.state.freqA && st.state.freqB && st.state.modeA && st.state.rfPower !== undefined && !st.rig.busyVfo, id + ' sync', 9000);
  return { sim, st };
}
const simMode = (sim) => (sim.model.family === 'civ' ? [C.MODE_NAMES[sim.vfos[sim.vfo].m], sim.vfos[sim.vfo].data] : sim.model.modeCodes[sim.vfos[sim.vfo].m]);

test('every profile is complete and its scales only climb', () => {
  for (const m of LIST) {
    const p = profile(m);
    assert.ok(m.bands.every((b) => b.lo >= 0 && b.home >= b.lo && b.home <= b.hi), m.name);
    for (const g of p.gauges) {
      assert.ok(p.cal[g.cal], `${m.name} ${g.name} scale`);
      assert.ok((m.params || m.cat)[g.key] || Object.values(m.rm || {}).includes(g.key), `${m.name} reads ${g.key}`);
    }
    for (const [k, t] of Object.entries(p.cal)) for (let i = 1; i < t.length; i++) assert.ok(t[i][0] > t[i - 1][0] && t[i][1] >= t[i - 1][1], `${m.name} ${k}`);
    if (m.modeCodes) for (const x of m.modes) assert.ok(Object.values(m.modeCodes).some(([n, d]) => n === x && !d), `${m.name} ${x}`);
  }
});

// What TCI needs from a radio, on every USB model.
// The radio tuned by hand answers nothing; test/plain.test.js covers it.
for (const m of LIST.filter((x) => x.link === 'usb' && x.family !== 'plain')) test(`${m.name}: tune, mode, data, split, transmit, meters, CW, audio`, async (t) => {
  const { sim, st } = await plug(t, m.id);
  const vhf = m.fmin > 1e8, f1 = vhf ? 144300120 : 21234560, f2 = vhf ? 144400120 : 18101000;
  let heard = 0; st.on('audio', (p) => { heard += p.length; });
  const home = sim.vfo, sub = st.state.vfo === 'A' ? 'B' : 'A';
  st.setFreq(f1); await until(() => sim.vfos[home].f === f1, 'frequency');
  st.setFreq(f2, sub); await until(() => sim.vfos[1 - home].f === f2, 'other VFO');
  await until(() => sim.vfo === home, 'back on the first VFO');
  await st.setMode('LSB', 1); await until(() => simMode(sim)[0] === 'LSB', 'LSB');
  await st.setMode('USB', 1); await st.setData(1);
  await until(() => (m.om || m.family !== 'kenwood' ? simMode(sim)[1] : sim.data) === 1, 'data mode');
  await sleep(1400); assert.equal(st.state.data, 1); assert.equal(st.state['mode' + st.state.vfo], 'USB');
  assert.equal(st.state['freq' + sub], f2);
  st.set('split', true);
  await until(() => (m.family === 'civ' ? sim.reg.split.value : sim.split), 'split');
  st.set('split', false); st.set('rfPower', 255);
  await until(() => (m.family === 'civ' ? sim.reg.rfPower.value === 255 : +sim.val.PC === m.watts), 'full power');
  assert.equal(await st.setPtt(true, 'app', true), true); assert.ok(sim.keyed);
  if (m.family === 'kenwood') assert.equal(sim.tx, 2, 'USB audio is the transmit source');
  await until(() => C.calibrate('po', st.state.poMeter ?? 0, m.cal) > m.watts * 0.3, 'power reading');
  for (const g of m.gauges) await until(() => st.state[g.key] > 0, g.name);
  assert.equal(await st.setPtt(false, 'app'), true); assert.ok(!sim.keyed);
  if (m.id !== 'ic7200') { st.sendCw('cq de k1abc'); await until(() => sim.cw.includes('CQ DE K1ABC'), 'CW'); }
  assert.ok(heard > 24000, 'audio');
});

for (const [id, cmd] of [['ft710', 'AC003'], ['ftdx10', 'AC002']]) test(`${id}: Tune antenna starts the tuner`, async (t) => {
  const { sim, st } = await plug(t, id);
  st.set('tuner', 2);
  await until(() => sim.log.includes(cmd), cmd);
  assert.equal(st.state.tuner, 2);
  await until(() => st.state.tuner === 1, 'tuned');
  assert.deepEqual(sim.log.filter((c) => /^AC\d/.test(c)), [cmd]);
});

for (const [times, say] of [[1, 0], [9, 1]]) test(`Tune antenna refused ${times === 1 ? 'once is tried again' : 'every time is said'}`, async (t) => {
  const { sim, st } = await plug(t, 'ft710'), real = sim._yaesu.bind(sim), said = [];
  let no = times; sim._yaesu = (c) => (c === 'AC003' && no-- > 0 ? false : real(c));
  st.on('notice', (n) => said.push(n));
  st.set('tuner', 2);
  await until(() => sim.log.filter((c) => c === 'AC003').length === 2, 'second try');
  assert.deepEqual(sim.log.filter((c) => /^AC\d/.test(c)), ['AC003', 'AC001', 'AC003']);
  await sleep(500);
  assert.equal(said.filter((n) => /refused to start its antenna tuner/.test(n)).length, say);
  await until(() => st.state.tuner === 1, 'button back to normal', 2000);
});

test('ft710: tuning is followed until the radio says it is done, with the SWR it reached', async (t) => {
  const { sim, st } = await plug(t, 'ft710');
  st.set('tuner', 2); await sleep(700);
  assert.equal(st.state.tuner, 2, 'still tuning'); assert.equal(st.state.tuned, undefined);
  st.set('tuner', 2);                                       // a second press while it works changes nothing
  await until(() => st.state.tuned, 'the end'); await until(() => st.state.tuner === 1, 'tuner on');
  const swr = C.calibrate('swr', st.state.tuned.swr, st.rig.model.cal);
  assert.ok(swr > 1.2 && swr < 2, 'SWR ' + swr);
  assert.deepEqual(sim.log.filter((c) => /^AC\d/.test(c)), ['AC003']);
  const at = st.state.tuned.at; st.set('tuner', 2); await sleep(400); st.set('tuner', 0); await sleep(1900);
  assert.equal(st.state.tuned.at, at, 'stopped by hand is not finished');
});

test('ft710: a radio that will not say how tuning goes still gives the button back', async (t) => {
  const { sim, st } = await plug(t, 'ft710'), real = sim._yaesu.bind(sim);
  sim._yaesu = (c) => (c === 'RI0' ? false : real(c));
  st.set('tuner', 2); await sleep(300);
  await until(() => st.state.tuner === 1, 'button back', 4000); assert.equal(st.state.tuned, undefined);
});

test('ft710: filter width follows the mode, and TCI programs can set it', async (t) => {
  const { sim, st } = await plug(t, 'ft710'), T = require('../src/tci/server').TciServer.prototype._band, band = () => T.call({ rig: st }), wide = () => { const [a, b] = band(); return b - a; };
  await st.setMode('USB', 1); await until(() => st.state.filterWidth === 0, 'normal width'); assert.equal(wide(), 2700);
  st.set('filterWidth', 13); await until(() => sim.val.SH0 === '013', '2.4 kHz'); assert.equal(wide(), 2400);
  await st.setMode('CW', 1); sim.val.SH0 = '010'; await until(() => st.state.filterWidth === 10, 'CW width'); assert.equal(wide(), 500);
  st.set('filterWidth', 99); await until(() => sim.val.SH0 === '021', 'widest in CW'); assert.equal(wide(), 4000);
  await st.setMode('AM', 1); await sleep(300); const n = sim.log.length; st.set('filterWidth', 5); await sleep(900);
  assert.ok(!sim.log.slice(n).some((c) => c.startsWith('SH0')), 'fixed in AM');
  assert.equal(C.nearest(st.rig.model.widths.voice, 2410), 13);
});

test('the wrong radio, or none, is explained and nothing is keyed', async (t) => {
  const a = await plug(t, 'ftdx10', 'ft710');
  await until(() => a.st.state.link === 'failed', 'wrong radio');
  assert.match(a.st.state.linkText, /different radio/);
  const b = await plug(t, 'ic7300', 'ft710');
  await until(() => b.st.state.link === 'failed', 'silence');
  assert.match(b.st.state.linkText, /94h/);
  assert.ok(!a.sim.keyed && !b.sim.keyed);
});

test('closing while transmitting lets go of the key first', async (t) => {
  for (const id of ['ic7300', 'ftdx10', 'ts890s']) {
    const { sim, st } = await plug(t, id);
    await st.setPtt(true, 'app'); assert.ok(sim.keyed, id);
    st.disconnect(); await sleep(200);
    assert.ok(!sim.keyed, id); assert.equal(sim.port.isOpen, false);
  }
});

test('a pulled cable is reported', async (t) => {
  const { sim, st } = await plug(t, 'ft710');
  sim.port.isOpen = false; sim.port.emit('close');
  await until(() => st.state.link === 'failed', 'loss');
  assert.match(st.state.linkText, /connection was lost/);
});

test('band scope sweeps arrive whole and centred on the dial', async (t) => {
  for (const [id, n] of [['ic7300', 475], ['ic7610', 689]]) {
    const { st } = await plug(t, id);
    let got; st.on('scope', (s) => { got = s; });
    await until(() => got, 'a sweep');
    assert.equal(got.data.length, n);
    assert.equal((got.lo + got.hi) / 2, 14074000); assert.equal(got.hi - got.lo, 50000);
    st.setScopeSpan(100000); await until(() => got.hi - got.lo === 200000, 'new span');
  }
});

test('TCI follows a change of radio and speaks for the one connected', async (t) => {
  const st = new Station(), tci = new TciServer(st);
  const { port } = await tci.start({ port: 0, allowTx: true });
  const ws = new WebSocket(`ws://127.0.0.1:${port}`), got = [];
  let audio = 0;
  ws.on('message', (d, bin) => { if (bin) { if (d.readUInt32LE(24) === 1) audio++; } else got.push(...d.toString().split(';').filter(Boolean)); });
  t.after(async () => { ws.close(); st.disconnect(); await sleep(150); await tci.stop(); });
  await new Promise((r) => ws.on('open', r));
  ws.send('audio_start:0;');
  for (const [id, limit, modes] of [['ic705', '30000,470000000', 'RTTY'], ['ftdx101d', '30000,60000000', 'PSK'], ['ts890s', '30000,60000000', 'PSKR']]) {
    const sim = simUsb(MODELS[id]); sim.onAudio = (p) => st.lan?.pushAudio(p);
    got.length = 0; audio = 0;
    st.connect(id, { path: 'sim', Port: sim.Port });
    await until(() => got.includes('device:' + MODELS[id].name) && got.includes('start'), 'greeting');
    assert.ok(got.includes('vfo_limits:' + limit)); assert.match(got.find((x) => x.startsWith('modulations_list')), new RegExp(modes + '\\b'));
    await until(() => st.state.freqB && st.state.modeA, 'sync');
    ws.send('vfo:0,0,7074000;modulation:0,digu;');
    await until(() => sim.vfos[sim.vfo].f === 7074000 && simMode(sim)[1] === 1, 'TCI tuning');
    ws.send('trx:0,true,tci;'); await until(() => sim.keyed, 'TCI transmit');
    if (id === 'ts890s') assert.equal(sim.tx, 2);
    ws.send('trx:0,false;'); await until(() => !sim.keyed, 'TCI receive');
    await until(() => audio > 5, 'TCI audio');
    st.disconnect(); await sleep(150);
  }
});

test('settings: old app carried over without its password, bad radio entries dropped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tci-')), old = path.join(dir, 'old'), now = path.join(dir, 'new');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ host: '10.0.0.5', username: 'me', secret: 'abc' }));
  const s = new Settings(now, { isEncryptionAvailable: () => false }, [path.join(dir, 'none'), old]);
  assert.equal(s.data.host, '10.0.0.5'); assert.equal(s.data.model, 'ic7700'); assert.equal(s.forUi().hasPassword, false);
  s.save({ call: 'KV9O/P' }); s.save({ call: '<b>' }); assert.equal(s.data.call, 'KV9O/P');
  s.save({ model: 'nope', rigs: { ic7300: { path: 'COM3', baud: 7 }, __proto__x: {}, bogus: { path: 'x' } } });
  assert.equal(s.data.model, 'ic7700'); assert.deepEqual(s.data.rigs, { ic7300: { path: 'COM3', baud: 115200, from: '', to: '' } });
  fs.rmSync(dir, { recursive: true });
});

test('a program that freezes while transmitting loses the key; a slow but living one keeps it', async (t) => {
  const { sim, st } = await plug(t, 'ft710');
  const tci = new TciServer(st); let frozen = 0; tci.on('frozen', () => frozen++);
  const { port } = await tci.start({ port: 0, allowTx: true });
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(async () => { ws.terminate(); await tci.stop(); });
  await new Promise((r) => ws.on('open', r));
  ws.send('trx:0,true;'); await until(() => sim.keyed, 'key');
  await sleep(7000); assert.ok(sim.keyed, 'a quiet program that still answers may go on'); assert.equal(frozen, 0);
  ws._socket.pause();
  await until(() => !sim.keyed, 'unkey after the freeze', 8000); assert.equal(frozen, 1);
});

test('TCI refuses pages from other local web servers, and a flood of programs', async (t) => {
  const tci = new TciServer(new Station()); const { port } = await tci.start({ port: 0 });
  t.after(() => tci.stop());
  const open = (origin) => new Promise((r) => { const w = new WebSocket(`ws://localhost:${port}`, { origin, family: 4 }); w.on('open', () => r(w)); w.on('error', () => r(null)); });
  assert.equal(await open('http://localhost:3000'), null);
  assert.ok(await open(`http://localhost:${port}/`));      // how MacLoggerDX calls
  for (let i = 0; i < 30; i++) await open();
  assert.equal(tci.clients.size, 16);
});

test('settings: a damaged file is kept aside and reported; a failed save is too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-')), safe = { isEncryptionAvailable: () => false };
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"host": "10.');
  const s = new Settings(dir, safe); assert.match(s.problem, /reset/); assert.ok(fs.existsSync(path.join(dir, 'settings.damaged.json')));
  s.save({ host: 'b' }); assert.equal(new Settings(dir, safe).data.host, 'b'); assert.equal(new Settings(dir, safe).problem, undefined);
  let said; s.onProblem = (m) => { said = m; };
  s.file = path.join(dir, 'settings.json', 'nowhere', 'x.json'); s.save({ host: 'c' }); assert.match(said, /not be saved/);
  fs.rmSync(dir, { recursive: true });
});

test('a problem report shows the trouble and leaves out what is private', async (t) => {
  const { Recorder } = require('../src/diag');
  for (const id of ['ic7300', 'ftdx10', 'ts890s']) {
    const sim = simUsb(MODELS[id]), st = new Station(), rec = new Recorder(st);
    t.after(async () => { st.disconnect(); await sleep(150); sim.stop(); });
    // This radio refuses one command and ignores another.
    if (sim._yaesu) { const was = sim.model.family === 'yaesu' ? '_yaesu' : '_kenwood', f = sim[was].bind(sim); sim[was] = (c) => (c === 'PC' ? false : c === 'MG' ? true : f(c)); }
    else { const f = sim._answer.bind(sim); sim._answer = (to, from, b) => { if (b[0] === 0x14 && b[1] === 0x0b && b.length === 2) return; if (b[0] === 0x14 && b[1] === 0x0a && b.length === 2) return sim._sendCiv(C.frame(from, to, [0xfa])); f(to, from, b); }; }
    rec.begin(id); st.connect(id, { path: '/dev/cu.usbserial-SN12345', Port: sim.Port });
    await until(() => st.online && st.state.sMeter !== undefined, 'online', 9000); await sleep(2500);
    st.sendCw('W1AW DE K1SECRET'); await sleep(500);
    st.emit('notice', 'The radio is in use by SHACK-PC (192.168.7.9)');
    const settings = { data: { host: 'myradio.example', username: 'opername', call: 'K1SECRET', rigs: { [id]: { path: '/dev/cu.usbserial-SN12345', baud: 38400 } } } };
    const text = rec.report({ station: st, settings, tci: { running: true, clients: [], allowTx: false }, version: 'x', note: 'Power reads low. 73 K1NOTE', checks: { tune: 'yes', tx: 'no', sound: 'constructor', evil: 'x' } });
    assert.match(text, /Frequency and mode: works/); assert.match(text, /returns to receive: PROBLEM/); assert.match(text, /Sound from the radio: not tried/); assert.ok(!text.includes('evil')); assert.match(text, /Tested before: no/);
    for (const bad of ['K1SECRET', 'W1AW', 'SN12345', 'myradio', 'opername', 'SHACK-PC', '192.168.7.9', os.hostname(), os.userInfo().username]) assert.ok(!text.includes(bad), `${id} leaks ${bad}`);
    if (id === 'ic7300') assert.ok(!text.includes('57 31 41 57'), 'CW in hex');
    assert.match(text, /K1NOTE/); assert.match(text, /S meter: \d+ = -?\d/); assert.match(text, /text removed/);
    assert.match(text, id === 'ic7300' ? /! 14 0A +\d+ \/ 0 \/ [1-9]/ : /! PC +\d+ \/ 0 \/ [1-9]/);
    assert.match(text, id === 'ic7300' ? /! 14 0B +\d+ \/ 0 \/ 0 \/ [1-9]/ : /! MG +\d+ \/ 0 \/ 0 \/ [1-9]/);
    if (process.env.SHOW === id) require('node:fs').writeFileSync(process.env.OUT, text);
  }
});

test('TCI gives the address other computers need, only when they are allowed in', async (t) => {
  const { addresses } = require('../src/tci/server');
  const v4 = (address, internal = false) => [{ family: 'IPv4', address, internal }, { family: 'IPv6', address: 'fe80::1', internal }];
  assert.deepEqual(addresses({ lo0: v4('127.0.0.1', true), bridge100: v4('192.168.64.1'), utun4: v4('100.101.1.2'), en5: v4('169.254.3.4'), en0: v4('192.168.1.20'), en1: v4('10.0.0.7') }), ['192.168.1.20', '10.0.0.7', '100.101.1.2', '192.168.64.1']);
  assert.deepEqual(addresses({}), []);
  const tci = new TciServer(new Station()); t.after(() => tci.stop());
  await tci.start({ port: 0 }); assert.deepEqual(tci.status().addresses, []); await tci.stop();
  const { port } = await tci.start({ port: 0, lan: true });
  assert.deepEqual(tci.status().addresses, addresses());
  for (const at of addresses().slice(0, 1)) {
    const w = new WebSocket(`ws://${at}:${port}`, { origin: `http://${at}:${port}` });
    await new Promise((r, x) => { w.on('open', r); w.on('error', x); }); w.terminate();
  }
  await tci.stop(); assert.deepEqual(tci.status().addresses, []);
});

test('the installer shows the same notice as the app', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), flat = (s) => s.replace(/\s+/g, ' ');
  assert.equal(read('LICENSE-INSTALLER.txt'), require('../build/make-installer-notice').text(), 'run node build/make-installer-notice.js');
  for (const f of ['NOTICE.txt', 'LICENSE-INSTALLER.txt']) assert.match(flat(read(f)), /injury to anyone.*any other property/);
  assert.doesNotMatch(flat(read('LICENSE-INSTALLER.txt')), /end of this file/);
});

test('only confirmed radios lose the untested mark, and accepted warnings are remembered', () => {
  const { LIST, profile } = require('../src/radio/models');
  assert.deepEqual(LIST.filter((m) => m.tested).map((m) => [m.id, profile(m).tested]), [['ic7700', 'all'], ['ic705net', 'receive'], ['ft710', 'all'], ['flex6000', 'all']]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-')), safe = { isEncryptionAvailable: () => false }, now = new Date().toISOString();
  const s = new Settings(dir, safe); assert.equal(s.data.agreed, ''); assert.equal(s.accepted, false); assert.deepEqual(s.data.understood, {});
  s.save({ agreed: now, understood: { ic7300: now, nosuch: now, ftdx10: 'yes' } });
  s.save({ agreed: 'whatever' });
  const again = new Settings(dir, safe); assert.equal(again.data.agreed, now); assert.deepEqual(again.data.understood, { ic7300: now });
  // Accepted before the notice changed: asked once more, then remembered.
  assert.equal(again.accepted, false); assert.equal(again.forUi().accepted, false); again.save({ agreed: now, agreedTo: NOTICE }); assert.equal(new Settings(dir, safe).forUi().accepted, true);
  fs.rmSync(dir, { recursive: true });
});

test('settings: the welcome note is shown once, also to people who already use RigDeck', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rd-greet-')), safe = { isEncryptionAvailable: () => false };
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ call: 'W1AW' }));
  const s = new Settings(dir, safe); assert.equal(s.forUi().greeted, false); s.save({ greeted: 'yes' }); assert.equal(s.data.greeted, false);
  s.save({ greeted: true }); assert.equal(new Settings(dir, safe).data.greeted, true); fs.rmSync(dir, { recursive: true });
});
