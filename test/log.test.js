'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), dgram = require('node:dgram');
const { Log, clean, adif, packets, deliver, bandOf, isGroup, pickCard } = require('../src/log');
const T = Date.UTC(2026, 11, 24, 18, 30, 5);
const base = { call: 'k0abc', grid: 'en34', freq: 14236000, mode: 'RADE', start: T, end: T + 600000, sent: '+12', rcvd: '-02', name: 'José', note: 'Nice signal', me: 'KV9O', myGrid: 'EN53' };
const now = Date.now; test.before(() => { Date.now = () => T + 700000; }); test.after(() => { Date.now = now; });
const dir = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'log-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
// Reads a message back the way a logging program does.
function reader(b) { let i = 0; const r = { u8: () => b[i++], u32: () => { const v = b.readUInt32BE(i); i += 4; return v; }, u64: () => { const v = Number(b.readBigInt64BE(i)); i += 8; return v; }, str: () => { const n = r.u32(); const v = b.toString('utf8', i, i + n); i += n; return v; }, time: () => { const d = r.u64(), ms = r.u32(); assert.equal(r.u8(), 1); return (d - 2440588) * 864e5 + ms; }, left: () => b.length - i }; return r; }

test('the QSO Logged message reads back field by field', () => {
  const [beat, qso, text] = packets(clean(base), '1.2.3');
  for (const [b, kind] of [[beat, 0], [qso, 5], [text, 12]]) { const r = reader(b); assert.equal(r.u32(), 0xadbccbda); assert.equal(r.u32(), 2); assert.equal(r.u32(), kind); assert.equal(r.str(), 'RigDeck'); }
  const r = reader(qso); r.u32(); r.u32(); r.u32(); r.str();
  assert.equal(r.time(), T + 600000);
  assert.deepEqual([r.str(), r.str(), r.u64(), r.str(), r.str(), r.str(), r.str(), r.str(), r.str()], ['K0ABC', 'EN34', 14236000, 'DIGITALVOICE', '+12', '-02', '', 'Nice signal', 'Jose']);
  assert.equal(r.time(), T);
  assert.deepEqual([r.str(), r.str(), r.str(), r.str(), r.str(), r.str()], ['KV9O', 'KV9O', 'EN53', '', '', '']); assert.equal(r.left(), 0);
  const a = reader(text); a.u32(); a.u32(); a.u32(); a.str(); assert.match(a.str(), /<EOH>\n<CALL:5>K0ABC .*<EOR>/); assert.equal(a.left(), 0);
});
test('the Julian day changes at midnight UTC', () => {
  const m = Date.UTC(2000, 0, 1), r = reader(packets({ ...clean(base), start: m, end: m }, '')[1]); r.u32(); r.u32(); r.u32(); r.str();
  assert.equal(r.u64(), 2451545); assert.equal(r.u32(), 0);
});
test('ADIF lengths match their values, and the mode is FreeDV', () => {
  const t = adif([clean(base)], '1.0');
  for (const [, n, v] of t.matchAll(/<\w+:(\d+)>([^<]*) (?=<|$)/g)) assert.equal(v.length, +n);
  for (const f of ['<MODE:12>DIGITALVOICE', '<SUBMODE:6>FREEDV', '<BAND:3>20m', '<FREQ:9>14.236000', '<QSO_DATE:8>20261224', '<TIME_ON:6>183005', '<TIME_OFF:6>184005', '<NAME:4>Jose']) assert.ok(t.includes(f), f);
  assert.match(adif([clean({ ...base, mode: 'USB' })], ''), /<MODE:3>SSB <SUBMODE:3>USB/); assert.match(adif([clean({ ...base, mode: 'CW-R' })], ''), /<MODE:2>CW <RST/);
});
test('bad entries are refused with a reason', () => {
  for (const bad of [{ call: 'HELLO' }, { grid: 'XX' }, { freq: NaN }, { mode: 'X' }, { start: NaN }, { start: T + 9e6 }]) assert.ok(clean({ ...base, ...bad }).error, JSON.stringify(bad));
  assert.equal(clean({ ...base, note: 'a<EOR>\nb' }).note, 'a<EOR>b'); assert.equal(bandOf(7174000), '40m'); assert.equal(bandOf(8992000), '');
});
test('contacts survive a restart, and a damaged list is set aside', (t) => {
  const d = dir(t), l = new Log(d), { contact } = l.add(base); l.mark(contact.id, 'sent');
  assert.equal(new Log(d).get(contact.id).state, 'sent'); l.remove(contact.id); assert.equal(new Log(d).list.length, 0);
  fs.writeFileSync(path.join(d, 'contacts.json'), '[{"id":'); const n = new Log(d); assert.match(n.problem, /set aside/); assert.ok(fs.existsSync(path.join(d, 'contacts.damaged.json')));
  n.add(base); assert.equal(new Log(d).list.length, 1);
});
test('delivery reaches a listener, and notices when nobody listens', async () => {
  const s = dgram.createSocket('udp4'), got = []; s.on('message', (m) => got.push(m)); await new Promise((r) => s.bind(0, '127.0.0.1', r)); const { port } = s.address();
  assert.equal(await deliver(clean(base), '127.0.0.1', port, '1'), 'sent'); assert.equal(got.length, 3);
  await new Promise((r) => s.close(r)); assert.equal(await deliver(clean(base), '127.0.0.1', port, '1'), 'nobody');
  assert.equal(await deliver(clean(base), 'no such host', port, '1'), 'failed');
});
test('checking the connection greets the program and never sends a contact', async (t) => {
  const got = [], s = dgram.createSocket('udp4'); await new Promise((r) => s.bind(0, '127.0.0.1', r)); const { port } = s.address(); s.on('message', (b) => got.push(b.readUInt32BE(8)));
  assert.equal(await deliver(null, '127.0.0.1', port, '1.0', 'wsjtx', 150), 'sent'); assert.deepEqual(got, [0]);
  await new Promise((r) => s.close(r)); assert.equal(await deliver(null, '127.0.0.1', port, '1.0', 'wsjtx', 150), 'nobody');
});
test('multicast uses one real network card, and reaches a listener once', async (t) => {
  for (const h of ['224.0.0.1', '239.255.0.1']) assert.ok(isGroup(h), h); for (const h of ['127.0.0.1', '192.168.1.224', '240.0.0.1', 'shack', '224.shack']) assert.ok(!isGroup(h), h);
  const v4 = (address, internal = false) => [{ family: 'IPv4', address, internal }], cards = { lo0: v4('127.0.0.1', true), utun3: v4('10.8.0.2'), 'vEthernet (WSL)': v4('172.20.0.1'), en5: v4('169.254.3.4'), en0: v4('192.168.1.5'), en1: v4('192.168.1.6') };
  assert.equal(pickCard(cards, '192.168.1.6'), '192.168.1.6'); assert.equal(pickCard(cards, '10.8.0.2'), '192.168.1.5'); assert.equal(pickCard({ lo0: cards.lo0 }, ''), undefined);
  const card = pickCard(os.networkInterfaces(), ''); if (!card) return t.skip('no network');
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }), got = []; t.after(() => s.close()); s.on('message', (m) => got.push(m)); await new Promise((r) => s.bind(0, r)); s.addMembership('239.255.77.88');
  assert.equal(await deliver(clean(base), '239.255.77.88', s.address().port, '1'), 'sent'); assert.equal(got.length, 3);
});
test('QSO forwarding sends one plain ADIF contact, and a check sends none', async () => {
  const s = dgram.createSocket('udp4'), got = []; s.on('message', (m) => got.push(m.toString('latin1'))); await new Promise((r) => s.bind(0, '127.0.0.1', r)); const { port } = s.address();
  assert.equal(await deliver(null, '127.0.0.1', port, '1.0', 'adif', 150), 'sent'); assert.equal(got.length, 1); assert.match(got[0], /<EOH>$/); assert.doesNotMatch(got[0], /CALL|EOR/);
  got.length = 0; assert.equal(await deliver(clean(base), '127.0.0.1', port, '1.0', 'adif', 150), 'sent'); assert.equal(got.length, 1);
  assert.match(got[0], /^<CALL:5>K0ABC .*<MODE:12>DIGITALVOICE <SUBMODE:6>FREEDV .*<EOR>$/);
  for (const [, n, v] of got[0].matchAll(/<\w+:(\d+)>(.*?) (?=<)/g)) assert.equal(v.length, +n);
  await new Promise((r) => s.close(r)); assert.equal(await deliver(clean(base), '127.0.0.1', port, '1.0', 'adif', 150), 'nobody');
});
