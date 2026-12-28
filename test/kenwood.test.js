'use strict';
// The CAT port: every kind of radio answering as a TS-2000, over a real network connection.
const test = require('node:test'), assert = require('node:assert/strict'), net = require('node:net');
const { MODELS } = require('../src/radio/models');
const { Station } = require('../src/radio/station');
const { simUsb } = require('../src/sim/usb');
const { SimFlex } = require('../src/sim/flex');
const { SimRadio } = require('../src/sim/icom');
const { CatServer } = require('../src/kenwood/server');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await sleep(10); } assert.fail('timed out waiting for ' + what); }

async function open(t, id, { rxOnly = false, allowTx = false } = {}) {
  const model = MODELS[id], st = new Station(id); let sim, opts;
  if (model.family === 'plain') { sim = { stop() {} }; opts = { key: 'vox', to: 'x' }; }
  else if (model.family === 'flex') { sim = new SimFlex({ model }); opts = await sim.start(); }
  else if (model.link === 'usb') { sim = simUsb(model); opts = { path: 'sim', Port: sim.Port }; }
  else { sim = new SimRadio({ model }); opts = { host: '127.0.0.1', port: await sim.start(), username: 'demo', password: 'demo7700' }; }
  const cat = new CatServer(st), seen = { refused: 0, blocked: 0, left: [] };
  cat.on('refused', () => seen.refused++); cat.on('blocked', () => seen.blocked++); cat.on('left', (x) => seen.left.push(x));
  st.connect(id, { ...opts, rxOnly });
  t.after(async () => { await cat.stop(); st.disconnect(); await sleep(model.link === 'lan' ? 900 : 150); sim.stop(); });
  await until(() => st.online && st.state.freqA && !st.rig.busyVfo, id); await sleep(300);
  const { port } = await cat.start({ port: 0, allowTx });
  return { st, cat, port, seen, sim };
}
async function dial(port, host = '127.0.0.1') {
  const k = net.connect(port, host), c = { k, got: '', gone: false }; k.on('data', (d) => { c.got += d; }); k.on('close', () => { c.gone = true; }); k.on('error', () => {});
  await new Promise((r, bad) => { k.once('connect', r); k.once('error', bad); });
  c.say = (x) => k.write(x);
  c.ask = async (x) => { c.got = ''; k.write(x); await until(() => c.got.endsWith(';') || c.gone, x, 2000); return c.got; };
  return c;
}

for (const id of ['ic7300', 'ft710', 'ts590sg', 'flex6000', 'ic7700', 'other'].filter((x) => MODELS[x])) test(`${id} answers as a TS-2000`, { concurrency: true }, async (t) => {
  const { st, port } = await open(t, id), c = await dial(port), s = st.state;
  assert.equal(await c.ask('ID;'), 'ID019;'); assert.equal(await c.ask('PS;'), 'PS1;'); assert.equal(await c.ask('AI;'), 'AI0;');
  assert.equal(await c.ask('FA;'), `FA${String(s.freqA).padStart(11, '0')};`);
  c.say('FR0;'); await until(() => st.state.vfo === 'A', 'VFO A'); c.say('FA00007200000;'); await until(() => st.state.freqA === 7200000, 'frequency');
  c.say('MD1;'); await until(() => st.state.modeA === 'LSB', 'mode'); assert.equal(await c.ask('MD;'), 'MD1;');
  // Read by position, as programs do.
  const f = await c.ask('IF;'); assert.equal(f.length, 38, f); assert.equal(f.slice(2, 13), '00007200000'); assert.match(f.slice(17, 23), /^[+-]\d{5}$/); assert.equal(f[28], '0'); assert.equal(f[29], '1'); assert.equal(f[30], '0'); assert.equal(f[32], '0');
  assert.match(await c.ask('SM0;'), /^SM000[0-3]\d;$/);
  assert.equal(await c.ask('FA99999999999;'), '?;'); assert.equal(st.state.freqA, 7200000); assert.equal(await c.ask('QQ;'), '?;');
  if (id === 'flex6000') assert.equal(await c.ask('FT1;'), '?;');
  else if (id !== 'other') { c.say('FT1;'); await until(() => st.state.split, 'split'); assert.equal(await c.ask('FT;'), 'FT1;'); assert.equal((await c.ask('IF;'))[32], '1'); c.say('FT0;'); await until(() => !st.state.split, 'split off'); }
  c.got = ''; c.say('ID;FA;F'); c.say('B;\r\nMD;'); await until(() => (c.got.match(/;/g) || []).length === 4, 'pieces'); assert.match(c.got, /^ID019;FA\d{11};FB\d{11};MD1;$/);
});

test('transmit needs permission, and ends when the program goes away', async (t) => {
  const { st, cat, port, seen } = await open(t, 'ic7300'); let c = await dial(port);
  await c.ask('TX;ID;'); await sleep(300); assert.equal(st.state.ptt, false); assert.equal(seen.blocked, 1);
  cat.setAllowTx(true); c.say('TX;'); await until(() => st.state.ptt, 'transmit'); assert.equal((await c.ask('IF;'))[28], '1');
  c.say('RX;'); await until(() => !st.state.ptt, 'receive');
  c.say('TX;RX;'); await sleep(500); assert.equal(st.state.ptt, false, 'let go at once');
  c.say('TX;'); await until(() => st.state.ptt, 'transmit again'); c.k.destroy(); await until(() => !st.state.ptt, 'receive when it crashes');
  c = await dial(port); c.say('TX1;'); await until(() => st.state.ptt, 'third'); cat.setAllowTx(false); await until(() => !st.state.ptt, 'permission withdrawn');
  // Another owner's transmission is not this program's to end.
  await st.setPtt(true, 'app'); c.say('RX;'); await sleep(300); assert.equal(st.state.ptt, true); await st.setPtt(false, 'app');
});
test('receive only wins over the permission', async (t) => {
  const { st, port, seen } = await open(t, 'ft710', { rxOnly: true, allowTx: true }), c = await dial(port);
  await c.ask('TX;ID;'); await sleep(300); assert.equal(st.state.ptt, false); assert.equal(seen.blocked, 1);
});
test('web pages and other strangers are turned away, and change nothing', async (t) => {
  const { st, cat, port, seen } = await open(t, 'ic7300', { allowTx: true }), before = st.state.freqA;
  const bad = ['POST / HTTP/1.1\r\nHost: x\r\n\r\n;FA00007100000;TX;', 'POST /;TX;FA00007100000; HTTP/1.1\r\n', 'GET /;TX; HTTP/1.1\r\n\r\n', 'POST / HTTP/1.1\r\n', '\x16\x03\x01;TX;', 'x'.repeat(400), 'AA\r\nBB;TX;'];
  for (const b of bad) { const c = await dial(port); c.say(b); await until(() => c.gone, JSON.stringify(b.slice(0, 20)), 2000); }
  const slow = await dial(port); for (const ch of 'POST /;TX;') { slow.say(ch); await sleep(5); } await until(() => slow.gone, 'one letter at a time', 2000);
  assert.equal(seen.refused, bad.length + 1); assert.equal(st.state.freqA, before); assert.equal(st.state.ptt, false); assert.equal(cat.status().clients, 0);
});
test('only this computer can reach it, a taken port is said, and changes are told to programs that ask', async (t) => {
  const { st, cat, port, seen } = await open(t, 'ic7300'), c = await dial(port);
  assert.deepEqual(cat.servers.map((s) => s.address().address).filter((a) => a !== '127.0.0.1' && a !== '::1'), []);
  const two = new CatServer(st); assert.match((await two.start({ port })).error, /already used/); await two.stop();
  c.say('AI2;'); assert.equal(await c.ask('AI;'), 'AI2;'); c.got = ''; await st.setFreq(14250000, 'A'); await until(() => c.got.includes('IF00014250000'), 'told');
  await c.ask('ZZ;'); c.k.end(); await until(() => seen.left.length, 'left'); assert.ok(seen.left[0].used.includes('AI') && seen.left[0].odd.includes('ZZ'));
});
