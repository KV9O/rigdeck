'use strict';
// "Receive only" must hold on every radio, whoever asks: the window, typed Morse, sound, or a TCI program.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const WebSocket = require('ws');
const { LIST, MODELS } = require('../src/radio/models');
const { Station } = require('../src/radio/station');
const { simUsb } = require('../src/sim/usb');
const { SimFlex } = require('../src/sim/flex');
const { SimRadio } = require('../src/sim/icom');
const { TciServer } = require('../src/tci/server');
const { Settings } = require('../src/settings');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 12000) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await sleep(10); } assert.fail('timed out waiting for ' + what); }

// What each kind of radio takes as "transmit", "tune the antenna", "VOX on" or "send this Morse".
const text = (b) => (Buffer.isBuffer(b) || Array.isArray(b) ? Buffer.from(b) : b);
function keys(model, b) {
  if (model.family === 'civ') { const x = [...text(b)], h = Buffer.from(x).toString('hex'); return /^(1c0001|1c0102|164601|17(?!ff))/.test(h); }
  const s = String(b);
  if (model.family === 'flex') return /^(xmit 1|atu start|cwx send|transmit set vox_enable=1|stream create type=dax_tx)/.test(s);
  return /^(TX1|KY(?!0?;)|KM1|VX1|AC\d*[2-9];|AC111|AC011)/.test(s) || (!/^(FT|FTDX)/.test(model.name) && /^TX[012];/.test(s));
}
async function open(t, model, rxOnly) {
  const st = new Station(model.id), sent = [], notes = [], sound = [];
  let stop = () => {};
  st.on('wire', (dir, body) => { if (dir === '>') sent.push(text(body)); }); st.on('notice', (n) => notes.push(n)); st.on('tx-audio', (p) => sound.push(p));
  if (model.family === 'plain') st.connect(model.id, { rxOnly, key: 'vox', to: 'x' });
  else if (model.family === 'flex') { const sim = new SimFlex({ model }); stop = () => sim.stop(); st.connect(model.id, { ...(await sim.start()), rxOnly }); }
  else if (model.link === 'usb') { const sim = simUsb(model); stop = () => sim.stop(); st.connect(model.id, { path: 'sim', Port: sim.Port, rxOnly }); }
  else { const sim = new SimRadio({ model }), port = await sim.start(); stop = () => sim.stop(); st.connect(model.id, { host: '127.0.0.1', port, username: 'demo', password: 'demo7700', rxOnly }); }
  t.after(async () => { st.disconnect(); await sleep(model.link === 'lan' ? 900 : 150); stop(); });
  await until(() => st.online && st.state.freqA && !st.rig.busyVfo, model.name);
  await sleep(300); sent.length = notes.length = 0;
  return { st, sent, notes, sound };
}
async function tryAll(st) {
  for (const owner of ['app', 'tci:1']) { assert.equal(await st.setPtt(true, owner, true), false); st.sendAudio(Buffer.alloc(8)); await st.setPtt(false, owner); }
  await st.set('ptt', true); await st.set('ptt', false);
  for (const v of [2, 3, '2']) st.set('tuner', v);
  st.set('vox', true); st.set('vox', 1); st.sendCw('TEST'); await sleep(500); st.stopCw();
}

for (const model of LIST) test(`receive only: ${model.name} (${model.id}) never transmits`, { concurrency: true }, async (t) => {
  const { st, sent, notes, sound } = await open(t, model, true);
  assert.equal(st.state.canTx, false); assert.equal(st.state.rxOnly, true);
  await tryAll(st);
  assert.deepEqual(sent.filter((b) => keys(model, b)).map((b) => (Buffer.isBuffer(b) ? b.toString('hex') : b)), []);
  assert.equal(sound.length, 0, 'no sound to the radio'); assert.equal(st.state.ptt, false); assert.notEqual(st.state.tuner, 2);
  assert.ok(notes.every((n) => /receive only/.test(n)) && notes.length, 'and it says why');
  // Listening still works in full.
  if (model.family !== 'plain') { const f = st.state.freqA + 1000; await st.setFreq(f, 'A'); assert.equal(st.state.freqA, f); }
});

// The same steps without the box, so that the test above is known to be looking for the right commands.
for (const id of ['ic7300', 'ft710', 'ts590sg', 'flex6000', 'ic7700'].filter((x) => MODELS[x])) test(`without it, ${id} does transmit`, async (t) => {
  const { st, sent } = await open(t, MODELS[id], false);
  assert.equal(st.state.canTx, true); assert.equal(st.state.rxOnly, false);
  await st.setPtt(true, 'app', true); await st.setPtt(false); st.set('tuner', 2); st.sendCw('E'); await sleep(400);
  const hits = sent.filter((b) => keys(MODELS[id], b)); assert.ok(hits.length >= 3, `${hits.length} of 3 seen`);
});

test('receive only: TCI programs are told, and cannot transmit even when allowed', async (t) => {
  const { st, sent } = await open(t, MODELS.ic7300, true), tci = new TciServer(st); t.after(() => tci.stop());
  await tci.start({ port: 0, allowTx: true });
  const ws = new WebSocket('ws://127.0.0.1:' + tci.status().port), said = []; ws.on('message', (m, bin) => { if (!bin) said.push(...String(m).split(';')); }); t.after(() => ws.terminate());
  await until(() => said.includes('ready'), 'the greeting'); assert.ok(said.includes('receive_only:true'));
  let blocked = 0; tci.on('blocked', () => blocked++); ws.send('trx:0,true,tci;tune:0,true;cw_macros:0,TEST;'); await until(() => blocked === 3, 'all three to be refused'); await sleep(200);
  assert.ok(said.includes('trx:0,false')); assert.equal(sent.filter((b) => keys(MODELS.ic7300, b)).length, 0); assert.equal(st.state.ptt, false);
});

test('receive only: remembered for each saved radio, and off unless chosen', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rx')); t.after(() => fs.rmSync(dir, { recursive: true }));
  const open = () => new Settings(dir, { isEncryptionAvailable: () => false }), s = open();
  const a = s.saveProfile({ model: 'ft710', path: 'COM3', rxOnly: true }), b = s.saveProfile({ model: 'ic7700', host: '10.0.0.5' });
  assert.equal(b.rxOnly, undefined); assert.equal(s.saveProfile({ model: 'other', rxOnly: true }).rxOnly, undefined, 'that one has its own choice');
  const again = open(), get = (id) => again.profiles.find((p) => p.id === id).rxOnly;
  assert.equal(get(a.id), true); assert.equal(get(b.id), undefined);
  again.saveProfile({ ...a, rxOnly: false }); assert.equal(get(a.id), undefined);
});
