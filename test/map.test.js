'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const load = () => import('data:text/javascript;base64,' + fs.readFileSync(path.join(__dirname, '../renderer/map.js')).toString('base64'));
const R = 6371, near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);

test('map: follows the published Natural Earth projection', async () => {
  const { flat } = await load();
  // The published polynomials, power by power.
  for (const lat of [-90, -60, -33, 0, 20, 45, 70, 90]) {
    const f = lat * Math.PI / 180, wide = 0.8707 - 0.131979 * f ** 2 - 0.013791 * f ** 4 + 0.003971 * f ** 10 - 0.001529 * f ** 12, high = 1.007226 * f + 0.015085 * f ** 3 - 0.044475 * f ** 7 + 0.028874 * f ** 9 - 0.005916 * f ** 11;
    const [x, y] = flat({ lat, lon: 30 }, -60); near(x, wide * Math.PI / 2 * R, 1, 'across at ' + lat); near(y, high * R, 1, 'up at ' + lat);
  }
});

test('map: your longitude is in the middle, and the date line does not split it', async () => {
  const { flat } = await load();
  assert.equal(flat({ lat: 40, lon: -89 }, -89)[0], 0);
  assert.ok(flat({ lat: -41, lon: 175 }, -89)[0] < 0, 'New Zealand is to the west of Wisconsin');
  assert.ok(flat({ lat: -41, lon: -175 }, 175)[0] > 0);
});

test('map: every coast and border point is on the earth', () => {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, '../renderer/land.json')));
  for (const r of [...d.land, ...d.border]) { let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; assert.ok(Math.abs(x) <= 18000 && Math.abs(y) <= 9000); } }
});

test('a red line comes quickly while they hear you, and fades after', async () => {
  const { glow } = await import('../renderer/map.js');
  assert.equal(glow(0, true, 330), 1); assert.equal(glow(1, true, 33), 1);
  let v = 1; for (let i = 0; i < 38; i++) v = glow(v, false, 33); assert.ok(v > 0.4 && v < 0.6, String(v));
  for (let i = 0; i < 40; i++) v = glow(v, false, 33); assert.equal(v, 0);
});

test('map: the outline of your reach goes past everyone who heard you, and only toward them', async () => {
  const { reach } = await import('../renderer/map.js'), at = (r, deg) => r[Math.round(deg / 2) % 180];
  assert.equal(reach([]), null);
  const who = [{ deg: 150, km: 8500 }, { deg: 200, km: 1500 }, { deg: 52, km: 7000 }, { deg: 359, km: 400 }], r = reach(who);
  assert.equal(r.length, 180); for (const s of who) assert.ok(at(r, s.deg) >= s.km, `${s.deg} degrees`);
  assert.ok(at(r, 285) < 2000, 'nobody heard you there'); assert.ok(Math.max(...r) < 11000);
  for (let i = 0; i < 180; i++) assert.ok(Math.abs(r[i] - r[(i + 1) % 180]) < 900, 'no spikes');
  assert.ok(reach([{ deg: 10, km: 100 }]).every((v) => v < 130), 'a neighbor alone is a small circle');
});
test('map: a station that is no longer active fades out of your reach', async () => {
  const { stay } = await import('../renderer/map.js');
  assert.equal(stay(0, 5000), 1); assert.equal(stay(0, 400000), 1, 'still on the frequency');
  assert.equal(stay(60000, 70000), 0.5); assert.equal(stay(120000, 130000), 0); assert.equal(stay(0, 540000), 0.5); assert.equal(stay(0, 600000), 0);
});
