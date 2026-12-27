'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { clipped } = require('../src/dsp/clip');
const tone = (hz, a, rate = 48000) => Float32Array.from({ length: 960 }, (_, i) => Math.max(-1, Math.min(1, a * Math.sin(2 * Math.PI * hz * i / rate))));
test('a clean tone at full scale is not clipping', () => { for (const hz of [300, 700, 1500, 2700]) assert.equal(clipped(tone(hz, 1)), false, String(hz)); });
test('a tone with its tops cut off is', () => { for (const hz of [300, 700, 1500, 2700]) assert.equal(clipped(tone(hz, 1.5)), true, String(hz)); });
test('silence and quiet speech are not', () => { assert.equal(clipped(new Float32Array(960)), false); assert.equal(clipped(tone(500, 0.3), 0.98, 2), false); });
test('too much gain counts', () => { assert.equal(clipped(tone(500, 0.3), 1, 3, 2), false); assert.equal(clipped(tone(500, 0.3), 1, 3, 10), true); });
