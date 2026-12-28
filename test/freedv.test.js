'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocketServer } = require('ws');
const { Stations, goodCall } = require('../src/freedv');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 3000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(10)) if (f()) return; assert.fail('did not happen: ' + f); };
const person = (sid, callsign, freq, mode, transmitting, last_tx, more = {}) => [['new_connection', { sid, callsign, grid_square: 'EN53', rx_only: false, ...more }], ['freq_change', { sid, freq }], ['tx_report', { sid, mode, transmitting, last_tx }], ['message_update', { sid, message: more.note }]];
async function site(t, list) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise((r) => wss.on('listening', r));
  const s = { wss, joins: [], got: [], say: (n, d) => { for (const c of wss.clients) c.send('42' + JSON.stringify([n, d])); } };
  wss.on('connection', (c) => { s.joins.push(Date.now()); c.send('0{"sid":"x","pingInterval":5000}'); c.on('message', (m) => { m = String(m); s.got.push(m); if (m.startsWith('40')) { c.send('40{"sid":"y"}'); c.send('42' + JSON.stringify(['bulk_update', list])); c.send('42["connection_successful",{}]'); } }); });
  t.after(() => { for (const c of wss.clients) c.terminate(); wss.close(); });
  s.url = 'ws://127.0.0.1:' + wss.address().port; return s;
}
test('FreeDV list: shows RADE stations, transmitting first, and stays anonymous', async (t) => {
  const s = await site(t, [...person('a', 'kv9o', 14236000, 'RADEV1', false, '2026-12-13T01:00:00+00:00'), ...person('b', 'W1AW', 7177000, 'RADEV2', true, null, { version: 'FreeDV 2.0.1\u202e', note: 'hi ‮<b>' }), ...person('c', 'K1ABC', 7177000, 'LSB', false, null), ...person('d', 'K2ABC', 0, 'RADEV1', false, null),
    ...person('e', '<img src=x>', 7177000, 'RADEV1', true, null), ['new_connection', null], ['tx_report', { sid: 'nobody' }], 7, [], ['chat_message', { sid: 'a', message: 'x' }]]);
  const f = new Stations({ url: s.url }); t.after(() => f.close());
  f.open(); f.open(); await until(() => f.state === 'live');
  assert.deepEqual(f.info().list.map((x) => [x.call, x.freq, x.rade, x.tx]), [['W1AW', 7177000, 2, true], ['KV9O', 14236000, 1, false]]); assert.equal(f.info().others, 2);
  assert.equal(f.info().list[0].note, 'hi <b>'); assert.deepEqual(f.info().list.map((x) => x.soft), ['FreeDV 2.0.1', '']);
  assert.deepEqual(s.got, ['40{"role":"view","protocol_version":2}'], 'nothing about the user is sent');
  for (const c of s.wss.clients) { c.send('2'); c.send('42{{{'); c.send('42["tx_report",5]'); } await until(() => s.got.includes('3'));
  s.say('tx_report', { sid: 'a', mode: 'RADEV1', transmitting: true, last_tx: '2026-12-14T01:00:00Z' }); s.say('remove_connection', { sid: 'b' }); s.say('freq_change', { sid: 'a', freq: 'NaN' });
  await until(() => !f.map.has('b')); assert.equal(f.map.get('a').freq, 0); assert.equal(f.state, 'live'); assert.equal(s.joins.length, 1);
  f.close(); await until(() => s.wss.clients.size === 0); assert.equal(f.state, 'off'); await wait(100); assert.equal(s.joins.length, 1, 'it stays away once closed');
});
test('FreeDV list: no internet, no answer and a frozen site are all taken calmly', async (t) => {
  let net = false; const s = await site(t, person('a', 'KV9O', 14236000, 'RADEV1', false, null));
  const f = new Stations({ url: s.url, isOnline: () => net, first: 100, longest: 400, quiet: 250 }); t.after(() => f.close());
  f.open(); assert.equal(f.state, 'offline'); assert.ok(f.info().retryAt > Date.now()); assert.equal(s.joins.length, 0, 'it does not even try');
  net = true; f.retry(); await until(() => f.state === 'live');
  await until(() => f.state !== 'live'); assert.equal(f.state, 'unreachable'); assert.equal(f.info().list.length, 1, 'the last list stays');
  await until(() => f.state === 'live'); assert.equal(f.info().list.length, 1, 'and is not doubled');
  f.close();
  const g = new Stations({ url: 'ws://127.0.0.1:1', first: 20, longest: 100 }); t.after(() => g.close()); let n = 0; g.on('change', (i) => { if (i.state === 'connecting') n++; });
  g.open(); await wait(900); assert.ok(n >= 5 && n < 20, 'it slows down: ' + n); g.close(); const was = n; await wait(200); assert.equal(n, was);
});
test('FreeDV Reporter: lists the station only when asked, with RigDeck as its version', async (t) => {
  const s = await site(t, []), me = { call: 'KV9O', grid: 'EN53', version: 'RigDeck 0.5.0', os: 'macos' };
  const f = new Stations({ url: s.url }); t.after(() => f.close());
  f.report(null, null); await wait(50); assert.equal(s.joins.length, 0);
  f.open(); await until(() => f.state === 'live'); assert.ok(!s.got.join().includes('KV9O'));
  f.report(me, { freq: 7177000, side: 'LSB', mode: 'RADEV1', tx: false }); await until(() => f.info().listed);
  const join = JSON.parse(s.got.filter((m) => m.startsWith('40')).pop().slice(2));
  assert.deepEqual(join, { role: 'report', callsign: 'KV9O', grid_square: 'EN53', version: 'RigDeck 0.5.0', rx_only: false, os: 'macos', protocol_version: 2 });
  const said = () => s.got.filter((m) => m.startsWith('42')).map((m) => JSON.parse(m.slice(2)));
  await until(() => said().length === 2);
  assert.deepEqual(said(), [['tx_report', { mode: 'RADEV1', transmitting: false }], ['freq_change', { freq: 7177000, sideband: 'LSB' }]]);
  for (let i = 1; i <= 20; i++) f.report(me, { freq: 7177000 + i * 100, side: 'LSB', mode: 'RADEV1', tx: false });
  f.report(me, { freq: 7179000, side: 'LSB', mode: 'RADEV1', tx: true }); await until(() => said().length === 4, 2500);
  assert.deepEqual(said().slice(2), [['tx_report', { mode: 'RADEV1', transmitting: true }], ['freq_change', { freq: 7179000, sideband: 'LSB' }]], 'tuning is told once, when it settles');
  f.leave(); await wait(50); assert.equal(f.state, 'live', 'still listed after the page is left');
  f.report(null, null); await until(() => s.wss.clients.size === 0); assert.equal(f.state, 'off');
});
test('call signs the site would refuse are not sent', () => { for (const c of ['KV9O', 'W1AW/4', 'DL/KV9O', '9A1A', 'JA1XYZ']) assert.ok(goodCall(c), c); for (const c of ['', 'HELLO', '1234', 'KV9', null]) assert.ok(!goodCall(c), String(c)); });
test('FreeDV Reporter: the message and what is heard go out only while listed', async (t) => {
  const s = await site(t, []), me = { call: 'KV9O', grid: 'EN53', version: 'RigDeck', os: 'macos' }, on = { freq: 14236000, side: 'USB', mode: 'RADEV1', tx: false, note: 'Hello' };
  const f = new Stations({ url: s.url }); t.after(() => f.close());
  f.open(); await until(() => f.state === 'live'); assert.equal(f.heard('W1AW', 5), false, 'a viewer reports nothing'); assert.equal(s.got.length, 1);
  f.report(me, on); await until(() => f.info().listed);
  const said = (n) => s.got.filter((m) => m.startsWith('42')).map((m) => JSON.parse(m.slice(2))).filter((m) => m[0] === n).map((m) => m[1]);
  assert.ok(f.heard('', 7.6)); assert.equal(f.heard('', 7.6), false, 'once a second at most'); assert.ok(f.heard('W1AW', 7.6)); assert.equal(f.heard('NONSENSE', 5), false); assert.equal(f.heard('KV9O/P', 5), false, 'never itself');
  await until(() => said('rx_report').length === 2);
  assert.deepEqual(said('rx_report'), [{ callsign: '', mode: 'RADEV1', snr: 8 }, { callsign: 'W1AW', mode: 'RADEV1', snr: 8 }]); assert.deepEqual(said('message_update'), [{ message: 'Hello' }]);
  f.report(me, { ...on, note: '' }); await until(() => said('message_update').length === 2); assert.deepEqual(said('message_update')[1], { message: '' });
  f.report(me, { ...on, tx: true }); assert.equal(f.heard('W1AW', 5), false, 'not while transmitting');
  f.report(null, null); assert.equal(f.heard('W1AW', 5), false);
});
test('FreeDV Reporter: finds out who hears whom, and never guesses between two', async (t) => {
  const s = await site(t, [...person('a', 'W1AW', 14236000, 'RADEV1', false, null), ...person('b', 'K1ABC', 14236000, 'RADEV1', false, null), ...person('c', 'K2ABC', 7177000, 'RADEV1', false, null)]);
  const f = new Stations({ url: s.url }), me = { call: 'KV9O/P', grid: 'EN53', version: 'RigDeck', os: 'macos' }, on = { freq: 14236050, side: 'USB', mode: 'RADEV1', tx: true }; t.after(() => f.close());
  f.report(me, { ...on, tx: false }); await until(() => f.info().listed); f.report(me, on);
  const rx = (sid, snr, callsign = '', more = {}) => s.say('rx_report', { sid, snr, callsign, mode: 'RADEV1', last_update: new Date().toISOString(), ...more }), hears = (id) => f.info().list.find((x) => x.id === id).hears.map((h) => [h.call, h.snr, h.sure]);
  rx('a', 3); await until(() => f.map.get('a').snr === 3); assert.deepEqual(hears('a'), [], 'it may still be hearing the one before');
  f.txAt -= 2000; rx('a', 4); rx('c', 9); await until(() => f.map.get('c').snr === 9); assert.deepEqual(hears('a'), [['KV9O', 4, false]]); assert.deepEqual(hears('c'), [], 'another frequency');
  rx('a', 5, 'KV9O'); await until(() => hears('a')[0][1] === 5); assert.deepEqual(hears('a'), [['KV9O', 5, true]]);
  s.say('tx_report', { sid: 'b', mode: 'RADEV1', transmitting: true }); await until(() => f.map.get('b').tx); f.map.get('b').txAt -= 2000; rx('a', 11); await until(() => f.map.get('a').snr === 11); assert.deepEqual(hears('a'), [['KV9O', 5, true]], 'two are transmitting');
  rx('a', 'x'); rx('a', 6, 'junk'); rx('a', 7, 'KV9O', { last_update: '2020-01-01T00:00:00Z' }); await wait(50); assert.deepEqual(hears('a'), [['KV9O', 5, true]]);
});

test('stations are grouped by frequency: talking first, then recent, and you are not counted', () => {
  const { groups } = require('../renderer/groups'), now = 1e12, s = (call, freq, o = {}) => ({ call, freq, rade: 1, tx: false, last: 0, ...o });
  const g = groups([s('A', 7177000), s('B', 14236000, { last: now - 60000 }), s('C', 14236100, { rade: 2 }), s('ME', 14236000), s('D', 7177000), s('E', 7177000), s('F', 21313000, { tx: true, rade: 2 }), s('G', 14236900)], (x) => x.call === 'ME', now);
  assert.deepEqual(g.map((x) => [x.freq, x.count, x.talking]), [[14236000, 2, 0], [21313000, 1, 1], [7177000, 3, 0], [14236900, 1, 0]]);
  assert.deepEqual(g[0].list.map((x) => x.call), ['B', 'C', 'ME']); assert.equal(g[1].rade, 2); assert.equal(g[0].rade, 1);
  const order = (...ago) => groups(ago.flatMap(([freq, n, min]) => Array.from({ length: n }, (_, i) => s('X' + i, freq, { last: i || min === null ? 0 : now - min * 60000 }))), undefined, now).map((x) => x.freq);
  assert.deepEqual(order([1e6, 9, null], [2e6, 4, 10], [3e6, 1, 4], [4e6, 2, 1]), [4e6, 3e6, 2e6, 1e6], 'active, then recent, then quiet, however many people'); assert.deepEqual(order([1e6, 2, 0], [2e6, 3, 4]), [2e6, 1e6], 'a pause does not move a conversation'); assert.deepEqual(groups([]), []);
  assert.equal(groups([s('A', 14236000), s('B', 14236000), s('C', 14236200, { tx: true })])[0].freq, 14236200, 'you land on the one who is talking');
});

test('nobody is counted as hearing you unless you are sending', async (t) => {
  const s = await site(t, [...person('a', 'W1AW', 14236000, 'RADEV1', false, null), ['rx_report', { sid: 'a', snr: 9, callsign: 'KV9O', mode: 'RADEV1' }]]);
  const f = new Stations({ url: s.url }), me = { call: 'KV9O', grid: 'EN53', version: 'RigDeck', os: 'macos' }, on = (tx) => ({ freq: 14236000, side: 'USB', mode: 'RADEV1', tx }); t.after(() => f.close());
  let n = 0; const rx = async (callsign) => { n++; s.say('rx_report', { sid: 'a', snr: n, callsign, mode: 'RADEV1' }); await until(() => f.map.get('a').snr === n); return f.map.get('a').hears.has('KV9O'); };
  f.report(me, on(false)); await until(() => f.info().listed); assert.equal(f.map.get('a').hears.size, 0, 'an old report is there when RigDeck connects');
  assert.equal(await rx('KV9O'), false, 'never transmitted'); f.report(me, on(true)); assert.equal(await rx('KV9O'), true);
  f.map.get('a').hears.clear(); f.report(me, on(false)); assert.equal(await rx('KV9O'), true, 'the last report comes a little late');
  f.map.get('a').hears.clear(); f.sentAt -= 11000; assert.equal(await rx('KV9O/P'), false); await rx('K1ABC'); assert.ok(f.map.get('a').hears.has('K1ABC'), 'others are still shown');
  f.report(null, null, { call: 'KV9O', tx: false }); f.open(); await until(() => f.state === 'live'); assert.equal(await rx('KV9O'), false, 'also when not listed');
});

test('FreeDV Reporter: other RigDeck users are told apart by the program they name', () => {
  const { onRigDeck } = require('../renderer/groups.js');
  for (const soft of ['RigDeck 0.10.24', 'RigDeck', 'rigdeck 1.0']) assert.ok(onRigDeck({ soft }), soft);
  for (const soft of ['FreeDV 2.0.1', 'NotRigDeck 1', 'RigDecker', '', undefined]) assert.ok(!onRigDeck({ soft }), String(soft));
});
test('a receive-only station says so on the list, and changes when it can transmit', async (t) => {
  const s = await site(t, []), f = new Stations({ url: s.url }); t.after(() => f.close());
  const on = { freq: 14236000, side: 'USB', mode: 'RADEV2', tx: false }, joins = () => s.got.filter((m) => m.startsWith('40')).map((m) => JSON.parse(m.slice(2)).rx_only);
  for (const rxOnly of [true, false]) { f.report({ call: 'KV9O', grid: 'EN53', version: 'RigDeck', os: 'macos', rxOnly }, on); await until(() => joins().length === (rxOnly ? 1 : 2) && f.info().listed); }
  assert.deepEqual(joins(), [true, false]);
});
