'use strict';
// Runs the signal engine on its own thread, so heavy decoding can never delay
// the radio link or the command that stops a transmission.
const { parentPort } = require('node:worker_threads');
const { load, broadcast, AM } = require('./engine');
const { Resampler } = require('../audio/resample');

const engine = load(), made = new Map();      // each filter is made once and kept
const now = () => performance.timeOrigin + performance.now();
const peakOf = (f) => { let m = 0; for (const v of f) m = Math.max(m, Math.abs(v)); return m; };
const out = (m, f) => parentPort.postMessage(f ? { ...m, f } : m, f ? [f.buffer] : []);
let cfg = {}, noise = null, quiet = new Float32Array(0), modem = null, toModem, toEar, toAir, voice = new Float32Array(0);
let busy = 0, since = performance.now(), lag = 0, lockedAt = 0, frames = 0, speech = 0, told = 0, seen = null, overs = 0, was = 0, level = 0, talking = false;

function setup(c) {
  const rate = cfg.rxRate !== c.rxRate;
  if (c.slot >= 0) {
    const kind = c.slot === AM ? 'am' : c.nrRate;
    if (!made.has(kind)) made.set(kind, c.slot === AM ? broadcast() : engine.noise(c.nrRate));
    const other = noise !== made.get(kind); noise = made.get(kind); if (other) { noise.flush(); noise.up = null; quiet = new Float32Array(0); }
    if (cfg.slot !== c.slot || rate) { noise.flush(); quiet = new Float32Array(0); }
    noise.set(c.slot, c.floor);
    if (rate || cfg.nrRate !== c.nrRate || !noise.up) { noise.up = new Resampler(c.rxRate, c.nrRate); noise.down = new Resampler(c.nrRate, c.rxRate); }
  }
  if (c.rade !== cfg.rade || rate || c.txRate !== cfg.txRate) {
    modem?.free(); modem = null; seen = null; overs = 0; lockedAt = 0; talking = false;
    if (c.rade) { modem = engine.rade(c.rade === 2); toModem = new Resampler(c.rxRate, 8000); toEar = new Resampler(16000, c.rxRate); toAir = new Resampler(8000, c.txRate); voice = new Float32Array(0); frames = 0; modem.call(c.call); }
  } else if (modem && c.call !== cfg.call) modem.call(c.call);
  cfg = c;
}
// Cut a stream into the fixed blocks the engine wants.
function blocks(hold, f, size, each) {
  const all = new Float32Array(hold.length + f.length);
  all.set(hold); all.set(f, hold.length);
  let at = 0;
  for (; at + size <= all.length; at += size) each(all.subarray(at, at + size));
  return all.slice(at);
}
function receive(f) {
  if (modem) {
    const said = [];
    modem.receive(toModem.process(f), (s, st) => {
      if (st.sync && !lockedAt) { lockedAt = now(); overs++; } else if (!st.sync) lockedAt = 0;
      seen = st;
      const on = st.sync && !st.ended, turn = on !== talking; talking = on;
      if (turn && on) said.push({ t: 'over', on });
      if (st.sync && st.valid) level = st.snr;
      if (s) { speech = Math.max(speech, peakOf(s)); said.push(toEar.process(s)); }
      if (st.heard) said.push({ t: 'heard', call: st.heard, snr: level });
      if (turn && !on) said.push({ t: 'over', on });
    });
    // Speech that comes in a burst goes out in one piece, so that the player can tell and makes room for it.
    for (let i = 0; i < said.length; i++) { if (said[i].t) continue; let j = i; while (j < said.length && !said[j].t) j++; if (j > i + 1) { const f = new Float32Array(said.slice(i, j).reduce((n, s) => n + s.length, 0)); let at = 0; for (const s of said.slice(i, j)) { f.set(s, at); at += s.length; } said.splice(i, j - i, f); } }
    for (const s of said) if (s.t) out(s); else out({ t: 'voice' }, s);      // in the order it happened: captions rely on it
  } else if (noise && cfg.slot >= 0) {
    quiet = blocks(quiet, noise.up.process(f), noise.size, (b) => out({ t: 'voice' }, Float32Array.from(noise.down.process(noise.run(b)))));
  }
}
function transmit(f) {
  if (!modem) return;
  speech = Math.max(speech, peakOf(f));
  voice = blocks(voice, f, 160, (b) => { const m = modem.send(b); if (m) { frames++; out({ t: 'air' }, Float32Array.from(toAir.process(m))); } });
}
function finish(id) {
  if (!modem) return out({ t: 'end', id }, new Float32Array(0));
  if (voice.length) transmit(new Float32Array(160 - voice.length));      // the last few milliseconds
  const last = modem.finish(); modem.call(cfg.call);        // the next over names us from its first word
  const all = new Float32Array(last.length + 320);     // silence pushes the tail through the resampler
  all.set(last);
  const f = Float32Array.from(toAir.process(all));
  voice = new Float32Array(0); toAir.reset(); frames = 0;
  out({ t: 'end', id }, f);
}
parentPort.on('message', (m) => {
  const t = performance.now();
  if (m.t === 'cfg') setup(m.c);
  else if (m.t === 'rx') { lag = Math.max(lag, now() - m.at); receive(m.f); }
  else if (m.t === 'tx') transmit(m.f);
  else if (m.t === 'end') finish(m.id);
  const end = performance.now();
  busy += end - t;
  if (modem && end - told > 100) {
    told = end;
    out({ t: 'stats', s: { ...(seen || { sync: false }), v2: modem.v2, locked: lockedAt ? (now() - lockedAt) / 1000 : 0, overs, frames, sent: frames * (modem.v2 ? 0.04 : 0.12), speech, load: was } });
    speech = 0;
  }
  if (end - since > 1000) {
    was = busy / (end - since);
    out({ t: 'load', load: was, lag });
    busy = 0; since = end; lag = 0;
  }
});
