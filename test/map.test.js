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
