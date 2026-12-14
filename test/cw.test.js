'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('../src/cw/network');
const { Reader } = require('../src/cw/reader');
const { wpmOf, rawOf, sendMs } = require('../src/cw/morse');
const { render, cer } = require('./cw-synth');
const net = open();
async function play(g, f) {
  const r = new Reader(await net); if (f) r.choose(f); let out = '', last = [], starts = 0;
  for (let i = 0; i < g.x.length; i += 400) { r.push(g.x.subarray(i, i + 400)); const l = await r.work(); if (!l) continue; last = l; const t = l.find((x) => x.chosen); if (!t) continue; if (t.start) { out = ''; starts++; } for (const o of t.fresh) out += (o.space ? ' ' : '') + o.c; }
  return { out: out.trim(), last, r, starts };
}
const SAY = 'CQ CQ DE KV9O KV9O K W1AW DE KV9O UR RST 599 NAME IS BOB QTH OHIO HW?';
for (const [wpm, snr] of [[7, 3], [13, 0], [25, -5], [45, 0], [70, 3]]) test(`CW at ${wpm} words a minute is read, and its speed measured`, async () => {
  const { out, last } = await play(render({ txt: SAY, wpm, snr, f: 640, seed: 4, tail: Math.max(4, 60 / wpm) }));
  const [bad, all] = cer(SAY, out); assert.ok(bad / all < 0.03, out); const t = last.find((x) => x.chosen); assert.ok(Math.abs(t.wpm / wpm - 1) < 0.06, 'measured ' + t.wpm);
});
test('CW: the signal picked is read, not its stronger neighbour', async () => {
  const { out } = await play(render({ txt: SAY, wpm: 22, snr: 0, f: 700, seed: 2, others: [{ df: 100, snr: 10, wpm: 27 }] }), 700);
  const [bad, all] = cer(SAY, out); assert.ok(bad / all < 0.05, out);
});
test('CW: noise, a steady tone and silence give no text', async () => {
  const n = 8000 * 30, noise = new Float32Array(n), tone = new Float32Array(n); for (let i = 0; i < n; i++) { noise[i] = (Math.random() + Math.random() + Math.random() - 1.5) * 0.1; tone[i] = noise[i] + 0.2 * Math.sin(i * 0.5); }
  for (const x of [noise, tone, new Float32Array(n)]) { const { out } = await play({ x }); assert.ok(out.length <= 2, out); }
});
test('CW speed scale and sending time', () => { for (const w of [6, 13, 22, 35, 48]) assert.ok(Math.abs(wpmOf(rawOf(w)) - w) < 0.1); assert.ok(Math.abs(sendMs('PARIS ', 20) - 3000) < 5); });
