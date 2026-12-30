'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const load = () => import('data:text/javascript;base64,' + fs.readFileSync(path.join(__dirname, '../renderer/levels.js')).toString('base64'));
let seed = 7; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
// A spectrum of 0 to 4 kHz in 1000 bins. Static has a different strength in every bin and every line.
const spec = (parts) => Float32Array.from({ length: 1000 }, (_, i) => { const p = parts.find(([a, b]) => i >= a && i < b); return (p ? p[2] : -115) + 10 * Math.log10(-Math.log(1 - rnd() * 0.9999) + 1e-9); });
const run = (l, parts, n = 100, opt = {}) => { for (let k = 0; k < n; k++) l.update(spec(parts), 0, 1000, opt); };
const shade = (l, dB) => (dB - l.low) / l.range;

test('levels: static stays dark at any strength and filter width, and a signal stands out', async () => {
  const { Levels } = await load();
  for (const s of [-92, -80, -65, -50]) for (const [a, b] of [[75, 675], [75, 900], [100, 225], [130, 195], [0, 1000]]) {
    const l = new Levels(); run(l, [[a, b, s]], 100, { least: b - a < 200 ? 62 : 0 });
    assert.ok(shade(l, s) > 0.03 && shade(l, s) < 0.3, `static at ${s}, ${a} to ${b}: ${shade(l, s).toFixed(2)}`);
    assert.ok(shade(l, s + 20) > 0.6, `signal: ${shade(l, s + 20).toFixed(2)}`);
  }
});
test('levels: a steady FreeDV signal is bright and the static beside it dark', async () => {
  const { Levels } = await load();
  for (const over of [8, 15, 25]) { const l = new Levels(); run(l, [[175, 575, -70 + over], [75, 675, -70]], 400, { wide: true }); assert.ok(shade(l, -70) < 0.3, `static ${over}: ${shade(l, -70).toFixed(2)}`); assert.ok(shade(l, -70 + over) - shade(l, -70) > 0.2 && shade(l, -70 + over) > (over < 10 ? 0.3 : 0.45), `signal ${over}: ${shade(l, -70 + over).toFixed(2)}`); }
});
test('levels: settle within three seconds of a jump, and hold through silence', async () => {
  const { Levels } = await load(), l = new Levels(); run(l, [[75, 675, -80]]);
  run(l, [[75, 675, -50]], 60); assert.ok(shade(l, -50) < 0.45, 'louder: ' + shade(l, -50).toFixed(2));
  run(l, [[75, 675, -80]], 60); assert.ok(shade(l, -80) > 0 && shade(l, -80) < 0.3, 'quieter: ' + shade(l, -80).toFixed(2));
  const was = [l.low, l.range]; for (let k = 0; k < 200; k++) l.update(new Float32Array(1000).fill(-130), 0, 1000); assert.deepEqual([l.low, l.range], was);
});
test('levels: in CW, a steady carrier in wide static does not darken itself', async () => {
  const { Levels } = await load(), l = new Levels(); run(l, [[148, 154, -45], [75, 675, -70]], 300, { least: 62 });
  assert.ok(shade(l, -70) < 0.3, 'static: ' + shade(l, -70).toFixed(2)); assert.ok(shade(l, -45) > 0.6, 'carrier: ' + shade(l, -45).toFixed(2));
});
