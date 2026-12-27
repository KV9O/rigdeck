'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { load } = require('../src/dsp/engine');
const { Dsp, floorDb, amFloorDb } = require('../src/dsp/dsp');
const { Tape, levels } = require('../src/tape');
const { Settings } = require('../src/settings');
const { TxPacer } = require('../src/audio/resample');

const engine = load();
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
// Something voice-like: a buzzing source whose pitch and loudness wander.
const voice = (n, rate) => { let ph = 0; return Float32Array.from({ length: n }, (_, i) => { const t = i / rate; ph += (120 + 25 * Math.sin(5 * t)) / rate; let v = 0; for (let h = 1; h < 20; h++) v += Math.sin(2 * Math.PI * h * ph) / h; return 0.12 * v * (0.55 + 0.45 * Math.sin(9 * t)); }); };
const join = (l) => { const o = new Float32Array(l.reduce((a, b) => a + b.length, 0)); let at = 0; for (const b of l) { o.set(b, at); at += b.length; } return o; };
// A real voice (from the BSD-licensed RADE test set), because RADE is only trained to carry speech.
const speech = () => { const b = fs.readFileSync(path.join(__dirname, 'speech.wav')).subarray(44); return Float32Array.from({ length: b.length >> 1 }, (_, i) => b.readInt16LE(i * 2) / 32768); };
const modulate = (r) => { const x = speech(), out = []; for (let i = 0; i + 160 <= x.length; i += 160) { const m = r.send(x.subarray(i, i + 160)); if (m) out.push(m); } out.push(r.finish()); return join(out); };

for (const v2 of [true, false]) test(`RADE ${v2 ? 'V2' : 'V1'}: an over goes out and comes back, through noise`, () => {
  const tx = engine.rade(v2), rx = engine.rade(v2), m = modulate(tx);
  assert.ok(levels(m).peak > 0.3 && levels(m).peak <= 0.75, 'level ' + levels(m).peak);
  const p = levels(m).rms, hiss = Float32Array.from({ length: 24000 + m.length }, (_, i) => gauss() * p * 0.4 + (i >= 8000 && i < 8000 + m.length ? m[i - 8000] : 0));
  let frames = 0, ended = 0, said = 0, snr = 0;
  for (let i = 0; i < hiss.length; i += 173) rx.receive(hiss.subarray(i, i + 173), (s, st) => { if (st.valid) { frames++; snr = st.snr; } if (st.ended) ended++; if (s) said += s.length; });
  assert.ok(said > 16000 * 4, 'speech ' + said / 16000);
  assert.ok(snr > 0 && frames > 20); assert.equal(ended, 1);
  tx.free(); rx.free();
});
for (const [v2, call, comes] of [[false, 'KV9O', 'KV9O'], [false, 'VE3/KG6AOV', 'KG6AOV'], [true, 'KV9O', 'KV9O'], [true, 'KG6AOV/M', 'KG6AOV/M']]) test(`RADE ${v2 ? 'V2' : 'V1'}: ${call} is read out of the signal`, () => {
  const tx = engine.rade(v2), rx = engine.rade(v2), heard = []; tx.call(call);
  const x = speech(), parts = []; for (let k = 0; k < 2; k++) for (let i = 0; i + 160 <= x.length; i += 160) { const m = tx.send(x.subarray(i, i + 160)); if (m) parts.push(m); }
  const m = join([new Float32Array(4000), ...parts, tx.finish(), new Float32Array(6000)]), p = levels(m).rms, hiss = m.map((v) => v + gauss() * p * 0.4);
  for (let i = 0; i < hiss.length; i += 173) rx.receive(hiss.subarray(i, i + 173), (s, st) => { if (st.heard) heard.push(st.heard); });
  assert.ok(heard.length && heard.every((h) => h === comes), 'heard: ' + heard); tx.free(); rx.free();
});
for (const hz of [80, -45, 31, 130, -160]) test(`RADE V2: a station ${hz} Hz off frequency is brought into reach`, () => {
  const tx = engine.rade(true), rx = engine.rade(true); tx.call('KV9O'); const x = join([new Float32Array(4000), modulate(tx), modulate(tx), new Float32Array(4000)]), p = levels(x).rms;
  // Move the whole signal by hz, as a radio that is off frequency would.
  const h = Array.from({ length: 65 }, (_, i) => { const k = i - 32; return k % 2 ? 2 / (Math.PI * k) * (0.54 + 0.46 * Math.cos(Math.PI * k / 33)) : 0; });
  const y = x.map((_, i) => { let q = 0; for (let j = 1; j < 65; j += 2) q += h[j] * (x[i - j] || 0); const w = 2 * Math.PI * hz * i / 8000; return (x[i - 32] || 0) * Math.cos(w) - q * Math.sin(w) + gauss() * p * 0.3; });
  let locked = 0, all = 0, off = 0, calls = 0; for (let i = 0; i < y.length; i += 173) rx.receive(y.subarray(i, i + 173), (s, st) => { all++; if (st.heard === 'KV9O') calls++; if (st.sync) { locked++; off = st.offset; } });
  assert.ok(calls, 'the call sign proves that it is read right, and not only locked');
  assert.ok(locked / all > 0.5, 'locked ' + locked / all); assert.ok(Math.abs(off - hz) < 5, 'offset ' + off); tx.free(); rx.free();
});
for (const v2 of [true, false]) test(`RADE ${v2 ? 'V2' : 'V1'}: the last word gets out whenever you let go`, () => {
  const packet = v2 ? 4 : 12, tx = engine.rade(v2), x = speech(); let size = 0;
  for (let n = 1; n <= packet; n++) {
    let sent = 0, end; for (let i = 0; i < 2 * packet + n; i++) { const m = tx.send(x.subarray(i * 160, i * 160 + 160)); if (m) { sent += m.length; size = m.length; } }
    end = tx.finish(); const bare = tx.finish();       // nothing said since: only the closing signal
    assert.equal(sent + end.length - bare.length, 3 * size, 'let go at ' + n);
  }
  tx.free();
});
for (const v2 of [true, false]) test(`RADE ${v2 ? 'V2' : 'V1'}: a deep fade is quiet, and speech is left alone`, () => {
  const tx = engine.rade(v2), one = speech(), parts = []; for (let k = 0; k < 2; k++) for (let i = 0; i + 160 <= one.length; i += 160) { const m = tx.send(one.subarray(i, i + 160)); if (m) parts.push(m); }
  const m = join([new Float32Array(4000), ...parts]), p = levels(m).rms, from = 4, to = 5.4, heard = (f) => { const l = [0, 0, 0, 0], r = engine.rade(v2); for (let i = 0; i < f.length; i += 80) r.receive(f.subarray(i, i + 80), (s, st) => { if (!s) return; const t = i / 8000, k = t > from + 0.45 && t < to ? 0 : t < from || t > to + 0.5 ? 2 : -1; if (k >= 0) { for (const v of s) l[k] += v * v; l[k + 1] += s.length; } }); r.free(); return [l[0] / l[1], l[2] / l[3]]; };
  // The same three stretches of noise every time: about one fade in ten lets a short burst through, so the middle one counts.
  const fades = [1, 2, 3].map((seed) => {
  const rnd = () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
  const hiss = m.map(() => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()) * p * 0.25), [gone, speechy] = heard(m.map((v, i) => hiss[i] + (i > from * 8000 && i < to * 8000 ? 0 : v))), [, whole] = heard(m.map((v, i) => hiss[i] + v));
  assert.ok(speechy > whole / 2, 'speech ' + speechy / whole); return 10 * Math.log10(gone / speechy);
  }).sort((a, b) => a - b);
  assert.ok(fades[1] < -25, 'fades ' + fades); tx.free();
});
test('RADE V2: the words said before the receiver locked are heard', () => {
  // Loud from the very first moment. What was missed comes in one piece as soon as the receiver locks.
  const x = speech(), at = x.findIndex((v) => Math.abs(v) > 0.05), tx = engine.rade(true), rx = engine.rade(true), parts = [];
  for (let i = at; i + 160 <= x.length; i += 160) { const m = tx.send(x.subarray(i, i + 160)); if (m) parts.push(m); }
  const m = join([new Float32Array(8000), ...parts, tx.finish(), new Float32Array(4000)]), p = levels(m).rms, first = []; let since = -1;
  for (let i = 0; i < m.length; i += 80) rx.receive(m.subarray(i, i + 80).map((v) => v + gauss() * p * 0.3), (s) => { if (!s) return; if (since < 0) since = i; if (i - since <= 400) first.push(s.slice()); });
  const early = join(first), missing = (since + 400) / 8000 - 1 - early.length / 16000;       // it started after one second
  assert.ok(missing > -0.1 && missing < 0.2, 'missing ' + missing); assert.ok(since / 8000 < 1.8, 'heard at ' + since / 8000); assert.ok(levels(early).rms > 0.01, 'loud ' + levels(early).rms);
  tx.free(); rx.free();
});
test('RADE: noise alone is not mistaken for speech', () => {
  const rx = engine.rade(true); let said = 0;
  rx.receive(Float32Array.from({ length: 8000 * 20 }, () => gauss() * 0.1), (s) => { if (s) said += s.length; });
  assert.ok(said < 16000, 'false speech ' + said / 16000); rx.free();
});
for (const rate of [16000, 48000]) test(`AI filter at ${rate}: removes hiss, keeps speech, spares a CW tone`, () => {
  const nr = engine.noise(rate), run = (x) => { const o = []; for (let i = 0; i + nr.size <= x.length; i += nr.size) o.push(nr.run(x.subarray(i, i + nr.size))); return join(o).subarray(rate); };
  nr.set(0, -25);
  assert.ok(nr.delayMs < 60);
  const hiss = run(Float32Array.from({ length: rate * 4 }, () => gauss() * 0.05)); assert.ok(levels(hiss).rms < 0.05 * 0.15, 'hiss ' + levels(hiss).rms);
  nr.flush(); const v = voice(rate * 4, rate), out = run(v); assert.ok(levels(out).rms > levels(v).rms * 0.4, 'voice ' + levels(out).rms / levels(v).rms);
  const tone = Float32Array.from({ length: rate * 4 }, (_, i) => (Math.floor(i / rate / 0.06) % 2 ? 0 : 0.2 * Math.sin(2 * Math.PI * 600 * i / rate)) + gauss() * 0.02);
  assert.equal(nr.set(2, -25), 2); nr.flush(); assert.ok(levels(run(tone)).rms > levels(tone).rms * 0.5, 'CW');
});
test('the engine thread: turns on and off, closes an over, and says so if it dies', async () => {
  const d = new Dsp(), seen = { voice: 0, air: 0, failed: 0 };
  d.on('voice', (f) => { seen.voice += f.length; }); d.on('air', (f) => { seen.air += f.length; }); d.on('failed', () => { seen.failed++; });
  const base = { rxRate: 48000, txRate: 48000, strength: 50 }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  d.configure({ ...base, slot: -1 }); assert.equal(d.worker, undefined, 'nothing runs until it is needed');
  d.configure({ ...base, slot: 0 }); for (let i = 0; i < 20; i++) d.rx(new Float32Array(960));
  for (let i = 0; i < 100 && seen.voice < 9600; i++) await wait(30);
  assert.ok(seen.voice >= 9600 && seen.voice <= 19200, 'voice ' + seen.voice);
  d.configure({ ...base, slot: 0, rade: 2 }); assert.equal(d.c.slot, -1);
  const x = voice(16000, 16000); for (let i = 0; i < x.length; i += 320) d.tx(x.slice(i, i + 320));
  const last = await d.finish(5000); assert.ok(last.length >= 0.12 * 48000, 'closing frame'); assert.ok(seen.air > 48000 * 0.9, 'air ' + seen.air / 48000);
  const pending = d.finish(5000); d.worker.terminate(); const r = await pending;
  await wait(100); assert.ok(r === null || r.length); assert.equal(seen.failed, 1); assert.equal(d.active, false); assert.equal(await d.finish(), null);
  assert.deepEqual([0, 50, 100].map(floorDb), [-10, -25, -50]);
  assert.deepEqual([0, 50, 100].map(amFloorDb), [-4, -10, -50]);
});
test('recordings: true length and level, readable by others, and only our own folder', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tape')); t.after(() => fs.rmSync(dir, { recursive: true }));
  const tape = new Tape(path.join(dir, 'Recordings'));
  assert.deepEqual(tape.list(), []);
  const name = tape.start('radio', '14.236 USB'), tone = (r) => Float32Array.from({ length: r / 50 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 500 * i / r));
  let v; for (let i = 0; i < 100; i++) v = tape.write(tone(48000), 48000);
  for (let i = 0; i < 50; i++) tape.write(tone(8000), 8000);
  assert.ok(Math.abs(v.peak - 0.5) < 0.01 && Math.abs(v.rms - 0.354) < 0.01); assert.equal(tape.list().length, 0);
  assert.equal(tape.stop(), name); const [one] = tape.list(); assert.ok(Math.abs(one.seconds - 3) < 0.02, one.seconds);
  const x = tape.read(name, 8000); assert.ok(Math.abs(x.length - 24000) < 160); assert.ok(Math.abs(levels(x.subarray(800, 8000)).rms - 0.354) < 0.02);
  fs.writeFileSync(path.join(dir, 'secret.wav'), fs.readFileSync(path.join(tape.dir, name)));
  for (const bad of ['../secret.wav', path.join(dir, 'secret.wav'), '', null, {}, 'none.wav']) assert.equal(tape.file(bad), null);
  fs.writeFileSync(path.join(tape.dir, 'junk.wav'), 'RIFF'); fs.writeFileSync(path.join(tape.dir, 'lies.wav'), Buffer.concat([fs.readFileSync(path.join(tape.dir, name)).subarray(0, 40), Buffer.from([255, 255, 255, 127]), Buffer.alloc(32000)]));
  assert.equal(tape.list().length, 2); assert.equal(tape.list().find((r) => r.name === 'lies.wav').seconds, 1); assert.equal(tape.read('junk.wav', 8000), null);
  tape.start('mic', 'My voice'); assert.equal(tape.stop(), null); assert.equal(tape.list().length, 2, 'an empty recording leaves nothing behind');
});
test('settings keep the AI filter choice and refuse nonsense', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nr')); t.after(() => fs.rmSync(dir, { recursive: true }));
  const s = new Settings(dir, { isEncryptionAvailable: () => false }); s.save({ nr: 2, nrStrength: 70 }); s.save({ nr: 9, nrStrength: -4 });
  const again = new Settings(dir, { isEncryptionAvailable: () => false }).data; assert.equal(again.nr, 2); assert.equal(again.nrStrength, 70);
  const p = new TxPacer(8000, () => {}); p.push(new Float32Array(50)); assert.equal(p.left, 50);
});

test('saved radios: carried over, added, changed, removed, each with its own password', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf')); t.after(() => fs.rmSync(dir, { recursive: true }));
  const safe = { isEncryptionAvailable: () => true, encryptString: (x) => Buffer.from('#' + x), decryptString: (b) => b.toString().slice(1) }, open = () => new Settings(dir, safe);
  assert.deepEqual(open().forUi().profiles, [], 'a new user starts with none');
  // The way version 0.3.3 wrote it.
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ model: 'ic7700', host: '10.0.0.5', port: 50001, username: 'me', remember: true, secret: Buffer.from('#old').toString('base64'), rigs: { ic7300: { path: 'COM3', baud: 115200, from: 'a', to: 'b' }, ts890s: { path: '' } } }));
  let s = open(); assert.deepEqual(s.profiles.map((p) => p.name), ['IC-7700', 'IC-7300']); assert.equal(s.profile.model, 'ic7700'); assert.equal(s.getPassword(), 'old');
  const first = s.profile.id, b = s.saveProfile({ model: 'ic7700', name: 'Cabin', host: '10.0.0.9', port: 50001, username: 'me', password: 'new', remember: true });
  assert.equal(s.getPassword(), 'new'); s.choose(first); assert.equal(s.getPassword(), 'old'); assert.equal(s.data.host, '10.0.0.5');
  assert.ok(!JSON.stringify(s.forUi()).includes('secret'), 'the window never sees a password');
  s = open(); assert.equal(s.chosen, first); assert.equal(s.profiles.length, 3);
  s.saveProfile({ ...s.profiles[2], id: b.id, name: 'Lake', password: '' }); assert.equal(s.profiles.length, 3); assert.equal(s.getPassword(), 'new'); assert.equal(s.profile.name, 'Lake');
  s.saveProfile({ ...s.profile, host: '10.9.9.9', secret: undefined }); assert.equal(s.getPassword(), '', 'a password is not sent to a new address');
  s.choose(first); s.saveProfile({ ...s.profile, remember: false, password: 'x' }); assert.equal(s.getPassword(), '');
  s.save({ profiles: [], profile: 'zzz' }); assert.equal(s.profiles.length, 3, 'the settings page cannot touch them');
  for (const p of [...s.profiles]) s.removeProfile(p.id);
  s = open(); assert.deepEqual(s.profiles, []); assert.equal(s.data.rigs.ic7300, undefined); assert.equal(s.data.host, ''); assert.ok(!fs.readFileSync(s.file, 'utf8').includes('secret'));
  assert.equal(s.saveProfile({ model: 'nope' }), null); for (let i = 0; i < 45; i++) s.saveProfile({ model: 'ic7300', path: 'COM' + i }); assert.equal(s.profiles.length, 40);
  fs.writeFileSync(s.file, JSON.stringify({ profiles: [null, 5, { model: 'x' }, { id: '../<b>', model: 'ic7300', baud: 'q', name: 7 }], profile: 'none' })); s = open(); assert.equal(s.profiles.length, 1); assert.match(s.profile.id, /^[\w-]+$/); assert.equal(s.profile.baud, 115200);
});
test('Broadcast filter: keeps time, quiets noise between programs, and leaves a clean tune alone', () => {
  const am = require('../src/dsp/engine').broadcast(), n = 16000 * 6, x = new Float32Array(n); let s = 1; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
  const run = (f, floor = -50) => { am.flush(); am.set(4, floor); const o = new Float32Array(n); for (let i = 0; i + am.size <= n; i += am.size) o.set(am.run(f.subarray(i, i + am.size)), i); return o; };
  const power = (f, a = 48000) => { let p = 0; for (let i = a; i < n; i++) p += f[i] * f[i]; return 10 * Math.log10(p / (n - a) + 1e-20); };
  for (let i = 0; i < n; i++) x[i] = rnd() * 0.2;
  const kept = run(x, 0), d = Math.round(am.delayMs * 16); let e = 0; for (let i = 20000; i < n; i++) e += (kept[i] - x[i - d]) ** 2; assert.ok(Math.sqrt(e / n) < 1e-4, 'with everything let through, only the delay is left');
  assert.ok(power(run(x)) < power(x) - 10, 'noise alone gets much quieter');
  for (let i = 0; i < n; i++) { const t = i / 16000, b = Math.floor(t * 2) % 4, f = [262, 330, 392, 523][b], k = (t * 2) % 1; x[i] = 0; for (let h = 1; h < 7; h++) x[i] += 0.06 / h * Math.sin(6.28318 * f * h * t) * Math.exp(-k * 2) * Math.min(1, k * 50); }
  const tune = run(x); assert.ok(Math.abs(power(tune) - power(x)) < 3, `a clean tune keeps its level: ${power(tune) - power(x)}`);
  assert.ok(tune.every(Number.isFinite)); assert.ok(run(new Float32Array(n)).every((v) => v === 0 || Math.abs(v) < 1e-6));
});

test('AM sound: steady volume evens out fading without pulling up the noise in pauses, and warmth keeps the sound whole', () => {
  globalThis.AudioWorkletProcessor ??= class {}; globalThis.registerProcessor ??= () => {};
  const { AmSound } = require('../renderer/worklets'), fsr = 16000, n = fsr * 60, sp = speech();
  let s = 7; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const pts = Array.from({ length: 40 }, () => -20 * rnd()), fade = (i) => { const t = i / fsr / 1.5, k = Math.floor(t), u = t - k, w = (1 - Math.cos(Math.PI * u)) / 2; return pts[k % 40] * (1 - w) + pts[(k + 1) % 40] * w; };
  const clean = new Float32Array(n), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { clean[i] = (i % (fsr * 8.5) < fsr * 6 ? sp[i % (fsr * 8.5) % sp.length] : 0) * 0.25; x[i] = clean[i] * 10 ** (fade(i) / 20) + (rnd() - 0.5) * 0.004; }
  const db = (p) => 10 * Math.log10(p + 1e-12), play = (o) => { const a = new AmSound(fsr), L = new Float32Array(n), R = new Float32Array(n); a.set(o); for (let i = 0; i < n; i += 128) { const l = new Float32Array(128), r = new Float32Array(128); a.run(x.slice(i, i + 128), l, r); L.set(l, i); R.set(r, i); } return [L, R]; };
  const judge = (o) => { const talk = [], quiet = []; for (let i = fsr * 3; i + 6400 < n; i += 6400) { let c = 0, p = 0; for (let j = i; j < i + 6400; j++) { c += clean[j] ** 2; p += o[j] ** 2; } c /= 6400; p /= 6400; (c > 2e-4 ? talk : c < 1e-6 ? quiet : []).push(db(p)); } talk.sort((a, b) => a - b); const q = (f) => talk[Math.floor(f * (talk.length - 1))]; return { spread: q(0.95) - q(0.05), pause: quiet.reduce((a, b) => a + b) / quiet.length - q(0.5) }; };
  const before = judge(x), gentle = judge(play({ on: true, level: 1 })[0]), strong = judge(play({ on: true, level: 2 })[0]);
  assert.ok(gentle.spread < before.spread - 5 && strong.spread < gentle.spread, `fades: ${before.spread.toFixed(1)} → ${gentle.spread.toFixed(1)}, ${strong.spread.toFixed(1)} dB`);
  assert.ok(gentle.pause < before.pause + 1 && strong.pause < before.pause + 1, `pauses: ${before.pause.toFixed(1)} → ${gentle.pause.toFixed(1)}, ${strong.pause.toFixed(1)} dB`);
  const [L, R] = play({ on: true, level: 1, warm: 1 }); let side = 0, mid = 0; for (let i = 0; i < n; i++) { side += (L[i] - R[i]) ** 2; mid += (L[i] + R[i]) ** 2; }
  assert.ok(L.every(Number.isFinite) && R.every(Number.isFinite) && db(side / mid) < -8, 'the width is a touch, and the two sides add back to the same sound');
  const off = new AmSound(fsr), b = x.slice(0, 128), o = new Float32Array(128); off.run(b, o, null); assert.deepEqual(o, x.slice(0, 128), 'off changes nothing');
});
