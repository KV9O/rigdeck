'use strict';
const { app, clipboard, dialog, shell, BrowserWindow, ipcMain, protocol, net, safeStorage, session, utilityProcess, systemPreferences, powerMonitor, powerSaveBlocker, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { Station } = require('./radio/station');
const { MODELS, LIST, profile } = require('./radio/models');
const { listPorts } = require('./radio/usb-link');
const { TciServer } = require('./tci/server');
const { CatServer } = require('./kenwood/server');
const { Resampler, TxPacer, pcmToFloat, floatToPcm } = require('./audio/resample');
const { Dsp } = require('./dsp/dsp');
const { AM } = require('./dsp/engine');
const { Log, adif, deliver } = require('./log');
const { Tape, levels } = require('./tape');
const { clipped } = require('./dsp/clip');
const { MicLevel } = require('./dsp/mic');
const { SimRadio } = require('./sim/icom');
const { simUsb } = require('./sim/usb');
const { Settings, NOTICE, CHECK } = require('./settings');
const { Recorder } = require('./diag');
const { Stations, goodCall, base } = require('./freedv');
const { Psk } = require('./psk');
const { Updates, PAGE } = require('./update');
const { Cw } = require('./cw/cw');
const { Captions } = require('./speech/captions');
const { ModelStore, SECOND, LANGUAGE } = require('./speech/model');
const { findFlex } = require('./radio/flex-link');
const { SimFlex } = require('./sim/flex');
const { isCall } = require('./speech/calls');
const { wpmOf, rawOf, sendMs } = require('./cw/morse');

const UI = path.join(__dirname, '..', 'renderer');
const MAC = process.platform === 'darwin';
let win, settings, sim, flexSim, pacer, pacerFor = null, awake = null, quitting = false;
const rig = new Station();
const tci = new TciServer(rig);
const catPort = new CatServer(rig);
const diag = new Recorder(rig);
const dsp = new Dsp();
const stations = new Stations({ isOnline: () => net.isOnline() });
const psk = new Psk();
const cw = new Cw();
const captions = new Captions((file) => utilityProcess.fork(file, [], { serviceName: 'RigDeck captions' }));
let speech, second, fetching = null, capFreq = 0, capFails = 0;
let cwPage = false, cwUntil = 0, cwFreq = 0, cwSpeeds = [];
let leaving = null;           // the station list stays connected for a minute after the page is left
let tape, rade = 0, before = null, radeAt = 0, over = null, radeOut = false, keyed = false, ending = null, conv = new Map(), radeSeen = null;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

const send = (ch, v) => { if (win && !win.isDestroyed()) win.webContents.send(ch, v); };
const notice = (text) => { diag.event('Message shown: ' + text); send('notice', text); };
// A fault in the program must never leave the radio transmitting.
const fault = (e) => { diag.error(e); if (rig.pttOwner) rig.setPtt(false, 'app'); send('notice', 'Something went wrong inside RigDeck. Use "Send feedback" to save the details.'); };
process.on('uncaughtException', fault);
process.on('unhandledRejection', fault);

// ---- transmit audio ------------------------------------------------------
function checkSource() {
  const src = rig.state.data ? rig.state.modData1 : rig.state.modOff;
  const m = rig.model, want = m.netSrc, label = m.controls.modOff?.find?.(([, v]) => v === src)?.[0];
  if (m.family === 'yaesu' && !rig.state.data && !saidData) { saidData = true; return notice(`In plain ${rig.state['mode' + rig.state.vfo]} the radio may send its own microphone, not this computer. Press Data to send computer audio.`); }
  if (src !== undefined && src !== want && label !== 'M+U') notice(`The radio is taking transmit audio from another input, not this computer. Set "Audio from" to ${m.controls.modOff?.find?.(([, v]) => v === want)?.[0] || 'USB'} on the Transmit page.`);
}
let saidData = false;
function startAudio(who, prefill) {
  if (pacerFor) return;
  pacerFor = who;
  pacer = new TxPacer(rig.state.txRate, (pcm) => rig.sendAudio(pcm));
  pacer.start(prefill);
  checkSource();
}
function stopAudio(who) { if (pacerFor === who) { pacer.stop(); pacerFor = null; } if (who === 'app') { const o = over; over = null; clearInterval(o?.timer); if (o?.rade) dsp.finish(); if (o?.name) send('tape', tapeInfo()); } }

// ---- AI noise reduction and RADE digital voice -----------------------------
const VOICE = ['LSB', 'USB', 'AM', 'FM'], modeNow = () => rig.state['mode' + rig.state.vfo];
// The filter is trained on speech or on CW, and would wreck data signals, so the mode decides.
function nrSlot() {
  const s = rig.state, am = modeNow() === 'AM' && !s.data, a = am ? settings.data.nrAm : -1, n = a < 0 ? settings.data.nr : a && (settings.data.nr || 1);
  if (!n || rade || !rig.online) return -1;
  if (a === 2) return AM;
  if (VOICE.includes(modeNow())) return s.data ? -1 : n - 1;
  return /^CW/.test(modeNow() || '') ? n + 1 : -1;
}
const dspInfo = () => ({ rade, nr: settings.data.nr, strength: settings.data.nrStrength, nrAm: settings.data.nrAm, nrOn: dsp.c.slot >= 0, am: dsp.c.slot === AM, on: dsp.active });
function plan() {
  if (!settings) return;
  planCw(); planReport(); planCaptions(); rig.hush(!!rade);
  const was = JSON.stringify(dspInfo());
  dsp.configure({ rxRate: rig.state.rxRate || 16000, txRate: rig.state.txRate || 8000, slot: nrSlot(), strength: settings.data.nrStrength, rade, call: goodCall(settings.data.call) ? settings.data.call : '' });
  if (JSON.stringify(dspInfo()) !== was || said !== was) send('dsp', dspInfo());
  said = JSON.stringify(dspInfo());
}
let said = '';
let owed = 0;                 // received sound not yet heard as decoded speech
dsp.on('voice', (f) => { if (!dsp.active) return; owed -= f.length; send('voice', f); if (rade && hearing()) captions.audio(f, rig.state.rxRate, true); if (!rig.state.ptt) keep(f, rig.state.rxRate); });
// The FreeDV signal into the radio. RADE always sends at one level, however loud the voice is, so this alone sets the drive.
// The clipping light: says so at most five times a second, and what is too loud.
let clipSaid = 0;
const tellClip = (from) => { const now = Date.now(); if (now - clipSaid < 200) return; clipSaid = now; send('clip', from); };
const toRadio = (f) => { const g = 10 ** ((settings.data.levels[rig.model.id] || 0) / 20); return g === 1 ? f : f.map((v) => v * g); };
dsp.on('air', (f) => { if (over?.rade && pacerFor === 'app') pacer.push(toRadio(f)); });
dsp.on('stats', (s) => { if (!rade) return; if (s.sync) { radeSeen = s; if (!rig.state.ptt) stations.heard('', s.snr); } send('stats', { ...s, sending: !!over?.rade, queue: pacerFor === 'app' ? pacer.left / rig.state.txRate : 0 }); });
// `on`: a station starts, or its over has ended.
let overAt = 0;
dsp.on('over', (on) => { if (on) overAt = Date.now(); if (rade && hearing()) captions.signal({ on }); });
// Another station's call sign, read from inside its signal.
dsp.on('heard', ({ call, snr }) => {
  if (!rade || rig.state.ptt || !goodCall(call) || base(call) === base(settings.data.call)) return;
  stations.heard(call, snr); psk.add({ call, snr, freq: freqNow(), mode: 'FREEDV', at: Date.now() - overAt < 600000 ? overAt : Date.now() }); send('heard', { call, snr }); if (hearing()) captions.signal({ call: base(call) });
});
dsp.on('slow', () => {
  if (rade) return notice('This computer is falling behind, so RADE sound may break up. Close other programs.');
  if (dsp.c.slot === AM) { settings.save({ nrAm: 1 }); plan(); return notice('This computer is too slow for the Broadcast filter, so it was changed to Voice.'); }
  const down = settings.data.nr === 2 ? 1 : 0; if (!down && settings.data.nrAm > 0) settings.save({ nrAm: 0 });
  settings.save({ nr: down }); plan();
  notice(down ? 'This computer is too slow for Premium noise reduction, so it was changed to Standard.' : 'This computer is too slow for AI noise reduction, so it was turned off.');
});
dsp.on('failed', (e) => {
  diag.error(e);
  if (over?.rade) rig.setPtt(false, 'app');
  rade = 0; settings.save({ nr: 0, nrAm: 0 }); send('dsp', dspInfo());
  notice('The signal engine stopped, so RADE and AI noise reduction were turned off. You hear the plain radio now.');
});
// V2 is always upper sideband. V1 follows the voice custom, with 60 m the exception.
const freqNow = () => rig.state['freq' + rig.state.vfo];
const sideFor = (v, f) => (v === 1 && f < 1e7 && !(f > 5.2e6 && f < 5.5e6) ? 'LSB' : 'USB');
// A station that says which sideband it is on is met there, for as long as we stay on its frequency.
let theirSide = '', theirFreq = 0;
const sideNow = (v, f) => (theirSide && Math.abs(f - theirFreq) < 500 ? theirSide : sideFor(v, f));
let radeFreq = 0, reband = null, leavingRade = false;
// FreeDV belongs to the frequency it was turned on for. Tuned away by more than fine tuning, by hand, by a band button or by
// another program, the radio goes back to analog SSB. Clicking a station or a frequency in the FreeDV list keeps FreeDV.
const NUDGE = 1000, ARRIVE = 3000;
function leaveRade() {
  rade = 0; leavingRade = true; settleAnalog();
  notice('You changed frequency, so RigDeck is back in analog. To stay in FreeDV, click a station or frequency on the FreeDV page.');
}
// Waits until the dial rests: the sideband depends on where it stops, and a band button may bring its own mode.
function settleAnalog() {
  clearTimeout(reband);
  reband = setTimeout(async () => {
    if (!leavingRade || rade || !rig.online) return;
    if (rig.state.ptt || ending) return settleAnalog();
    const b = before; before = null; leavingRade = false;
    if (!['LSB', 'USB'].includes(modeNow())) return;
    await rig.setMode(sideFor(1, freqNow()), b && ['LSB', 'USB'].includes(b.mode) ? b.filter || null : null);
    if (!rade) await rig.setData(0);
  }, 700);
}
async function setRade(v) {
  if (rig.state.ptt || ending || !rig.online || v === rade) return;
  const s = rig.state, f = freqNow();
  radeFreq = f; clearTimeout(reband); leavingRade = false;
  if (v && !before) before = { mode: modeNow(), data: s.data || 0, filter: s.filter };
  rade = v; radeAt = Date.now(); radeSeen = null;
  plan();
  if (v) {
    await rig.setMode(sideNow(v, f), 1);
    await rig.setData(1);
  } else if (before) {
    const b = before; before = null;
    if (['LSB', 'USB'].includes(modeNow())) { await rig.setMode(b.mode, b.filter || null); if (VOICE.includes(b.mode)) await rig.setData(b.data); }
  }
}

// ---- live captions ---------------------------------------------------------
// They follow the radio by themselves: on in voice modes, quiet while transmitting, a new line on every retune.
// The second reader needs a 64-bit Windows computer or an Apple chip.
const smartAble = process.platform === 'win32' || process.arch === 'arm64';
let cardSaid = null, tongue = null, smartFails = 0, missing = false;
const capWhy = () => (!rig.online ? 'offline' : rade ? '' : /^CW/.test(modeNow() || '') ? 'cw' : !VOICE.includes(modeNow()) || rig.state.data ? 'data' : '');
const capInfo = () => ({ on: settings.data.capOn, ready: speech.ready, size: (speech.ready ? 0 : speech.total) + (smartAble && !second.ready ? second.total : 0), better: smartAble ? second.ready : null, smart: captions.smart, missing, translate: settings.data.capTranslate, card: cardSaid, tongue, state: captions.state, why: capWhy(), sending: !!rig.state.ptt, getting: fetching && { done: fetching.done, total: fetching.total, unpack: fetching.unpack } });
const voiceFile = app.isPackaged ? path.join(process.resourcesPath, 'speech', 'voices.onnx') : path.join(__dirname, '..', 'speech', 'voices.onnx');
let capSaid = '', talkFreq = 0, talkTimer = null;
// Moving to another frequency starts a new conversation, and everyone heard so far is forgotten. Small
// corrections do not count, nor does the transmit frequency showing for a moment when working split.
function newTalk() {
  clearTimeout(talkTimer);
  if (rig.state.ptt || !freqNow() || Math.abs(freqNow() - talkFreq) <= 1500) return;
  talkTimer = setTimeout(() => { if (rig.state.ptt || !freqNow() || Math.abs(freqNow() - talkFreq) <= 1500) return; talkFreq = freqNow(); captions.forget(); if (tongue) setTongue(null); }, 1000);
}
const tellCaptions = () => { const i = capInfo(), t = JSON.stringify(i); if (t !== capSaid) { capSaid = t; send('captions', i); } };
function planCaptions() {
  if (!speech) return;
  const d = settings.data, want = d.capOn && rig.online && speech.ready;
  // Once loaded it stays loaded through a visit to another mode, so coming back is instant.
  if (want && !captions.running && !capWhy()) captions.start(speech.dir, d.capVoices ? voiceFile : ''); else if (!want && captions.running) captions.stop();
  const twice = want && d.capSmart && smartAble && second.ready && captions.running;
  if (twice && captions.smart === 'off' && smartFails < 3) captions.startSecond({ dir: second.dir, gpu: d.capCard, wasm: tongues.get('engine').path('wasm') }); else if (!twice && captions.smart !== 'off') captions.stopSecond();
  captions.tune(d.capTranslate, d.capWork, d.capStrict);
  tellCaptions();
}
// ---- translation: files for a language are fetched when that language is first heard
const tongues = { all: {}, get(lang) { return this.all[lang] ??= new ModelStore(path.join(app.getPath('userData'), 'speech'), (url, o) => net.fetch(url, o), LANGUAGE[lang]); } };
const learning = new Map();
async function learn(lang) {
  if (learning.has(lang) || !LANGUAGE[lang]) return; learning.set(lang, 'getting'); setTongue(lang, 'getting');
  try {
    const engine = tongues.get('engine'), files = tongues.get(lang); await engine.get(() => {}); await files.get(() => {});
    captions.files(lang, Object.fromEntries(Object.keys(LANGUAGE[lang].parts).map((k) => [k, files.path(k)]))); learning.delete(lang); setTongue(lang, 'on');
  } catch (e) { diag.error(e); notice('The files for translating could not be downloaded. Check the internet. RigDeck tries again in a minute.'); setTimeout(() => learning.delete(lang), 60000); setTongue(lang, ''); }
}
// What the captions bar shows: the language heard, and whether it is being turned into English.
function setTongue(lang, doing) { tongue = lang ? { lang, doing } : null; tellCaptions(); }
captions.on('need', learn);
captions.on('read', (m) => {
  if (!m.text) return;
  if (m.sure < (m.lang === 'en' ? 0.6 : 0.74) || m.known < 0.7) { if (m.final && m.lang !== 'en' && m.to > 3) setTongue('?', ''); return; }
  if (learning.has(m.lang)) return;
  if (m.final || m.lang === tongue?.lang || m.known > 0.95) setTongue(m.lang, m.english ? 'on' : '');
});
captions.on('second', (g) => { smartFails = 0; missing = false; cardSaid = g; if (g) diag.error(new Error('Graphics card test: ' + JSON.stringify(g))); });
// On Windows the second reader needs Microsoft's runtime, which most computers have but RigDeck may not include.
captions.on('trouble', (e, lacks) => { diag.error(e); if (lacks) { missing = true; smartFails = 9; } });
captions.on('lost', (e) => {
  diag.error(e); tongue = null; if (missing) return tellCaptions(); if (cardSaid === null && settings.data.capCard) { settings.save({ capCard: false }); cardSaid = { failed: true }; notice('The graphics card could not be used for captions, so RigDeck uses the processor.'); }
  else if (++smartFails === 3) notice('The second reader stopped, so captions are less accurate. Turn captions off and on to try again.');
  setTimeout(planCaptions, 1500);
});
const hearing = () => captions.running && !rig.state.ptt && !capWhy();
captions.on('state', tellCaptions);
// The small graph in the captions bar: how much of this computer the speech engine uses, once a second.
let loadAt = false;
setInterval(() => {
  const a = captions.child?.pid, b = captions.helper?.pid; if (!a) { if (loadAt) send('load', null); loadAt = false; return; }
  const all = app.getAppMetrics(), of = (pid) => all.find((m) => m.pid === pid), cpu = (pid) => of(pid)?.cpu.percentCPUUsage || 0;
  send('load', { first: cpu(a), second: b ? cpu(b) : null, mem: ((of(a)?.memory.workingSetSize || 0) + (of(b)?.memory.workingSetSize || 0)) * 1024, card: !!(b && cardSaid?.used) }); loadAt = true;
}, 1000).unref();
const { Broadcast } = require('./broadcast');
const station = new Broadcast((s) => send('station', s));
captions.on('line', (l) => { capFails = 0; send('caption', l); if (l.done && !l.wait) station.listen(l.segs.map((s) => s.parts.map((p) => p.said ?? p.t).join('')).join('. ')); });
captions.on('oops', () => notice('RigDeck has heard too little of this voice to separate it. Try again after a few more lines.'));
captions.on('people', (p) => send('people', p));
captions.on('again', (a) => send('again', a));
captions.on('late', (n) => { if (n === 3) notice('This computer is falling behind, so some captions are missing. Close other programs.'); });
captions.on('failed', (e) => {
  diag.error(e);
  if (++capFails < 3) return void setTimeout(planCaptions, 1000);      // one more try before bothering anyone
  capFails = 0; settings.save({ capOn: false }); tellCaptions(); notice('Captions stopped. You can turn them on again.');
});
async function fetchModel() {
  const need = [speech, ...(smartAble && settings.data.capSmart ? [second] : [])].filter((s) => !s.ready); if (fetching || !need.length) return;
  const stop = new AbortController(); let told = 0;
  fetching = { stop, done: 0, total: need.reduce((a, s) => a + s.total, 0) }; tellCaptions();
  try {
    let before = 0;
    for (const s of need) { await s.get((done, total, unpack) => { fetching.done = before + done; fetching.unpack = unpack; if (Date.now() - told > 300) { told = Date.now(); tellCaptions(); } }, stop.signal); before += s.total; }
    settings.save({ capOn: true });
  } catch (e) {
    if (!stop.signal.aborted) { diag.error(e); notice(e.code === 'ENOSPC' ? 'There is not enough free space on this computer for captions.' : e.code === 'DAMAGED' ? 'The caption download was damaged. Try again.' : 'The caption download stopped. Check the internet, then turn captions on again to carry on from there.'); }
  }
  fetching = null; plan();
}

// ---- reading and sending Morse ---------------------------------------------
function planCw() { cw.pitch(Math.round(300 + (rig.state.cwPitch ?? 128) / 255 * 600)); if (settings) cw.turn(rig.online && settings.data.cwRead && !rade && (cwPage || /^CW/.test(modeNow() || ''))); }
cw.on('state', (s) => send('cw', { state: s, list: [] }));
cw.on('failed', (e) => { diag.error(e); settings.save({ cwRead: false }); notice('The CW decoder stopped. You can turn it on again on the CW page.'); send('cw', { state: 'off', list: [] }); });
cw.on('heard', (list) => {
  send('cw', { state: 'on', list });
  // Match the other station's speed once several readings agree, and never while sending.
  const t = list.find((x) => x.chosen);
  if (!t || !t.wpm || t.trust < 0.75 || t.quiet) { cwSpeeds = []; return; }
  if (cwSpeeds.id !== t.id) { cwSpeeds = []; cwSpeeds.id = t.id; }
  cwSpeeds.push(t.wpm); if (cwSpeeds.length > 5) cwSpeeds.shift();
  if (!settings.data.cwAuto || cwSpeeds.length < 5 || rig.state.ptt || Date.now() < cwUntil || !/^CW/.test(modeNow() || '') || rig.state.keySpeed === undefined) return;
  const lo = Math.min(...cwSpeeds), hi = Math.max(...cwSpeeds), want = Math.max(6, Math.min(48, Math.round((lo + hi) / 2)));
  if (hi / lo < 1.1 && Math.abs(want - wpmOf(rig.state.keySpeed)) >= 0.8) { rig.set('keySpeed', rawOf(want)); cwSpeeds = []; cwSpeeds.id = t.id; }
});
// What this station sends is shown as sent, so the reader must not hear it too.
const sendCw = rig.sendCw.bind(rig), stopCw = rig.stopCw.bind(rig);
rig.sendCw = (text) => { if (rig.online && !rig.model.noCw && !rig.state.rxOnly) { cwUntil = Math.max(Date.now(), cwUntil) + sendMs(text, wpmOf(rig.state.keySpeed)) + 400; send('cw-sent', String(text).toUpperCase()); } return sendCw(text); };
rig.stopCw = () => { cwUntil = Date.now() + 300; return stopCw(); };

// ---- FreeDV Reporter ---------------------------------------------------------
// Lists this station only if the user asked for it, and only while RADE is on with a real radio.
function planReport() {
  if (!settings) return;
  const s = rig.state, d = settings.data, on = d.fdvShow && rade && rig.online && !s.simulated && goodCall(d.call) && d.grid;
  const me = on ? { call: d.call, grid: d.grid, version: 'RigDeck ' + app.getVersion(), os: { darwin: 'macos', win32: 'windows' }[process.platform] || 'linux', rxOnly: s.canTx === false } : null;
  psk.use(d.psk && rig.online && !s.simulated && goodCall(d.call) && d.grid ? { call: d.call, grid: d.grid, software: 'RigDeck ' + app.getVersion() } : null);
  stations.report(me, on ? { freq: freqNow(), side: ['USB', 'LSB'].includes(modeNow()) ? modeNow() : '', mode: 'RADEV' + rade, tx: !!s.ptt && radeOut, note: d.fdvNote } : null, goodCall(d.call) ? { call: d.call, tx: !!s.ptt && radeOut } : null);
}

// ---- speaking: the microphone or a recording, plain or through RADE --------
function at(f, from, to, use) {
  if (from === to) return f;
  const k = `${use} ${from} ${to}`;
  if (!conv.has(k)) conv.set(k, new Resampler(from, to));
  return conv.get(k).process(f);
}
function speak(f, rate) {
  if (pacerFor !== 'app' || !over || ending) return;
  if (over.rade) dsp.tx(Float32Array.from(at(f, rate, 16000, 'rade'))); else pacer.push(at(f, rate, rig.state.txRate, 'plain'));
  keep(f, rate);
}
const micLevel = new MicLevel(); let micSaid = 0;
let press = 0;                // each press and each release counts, so a press that had to wait knows it is over
async function keyUp(source) {
  const mine = ++press;
  while (ending) await ending;
  if (mine !== press) return false;
  if (rade && !source) { notice('RADE sends your voice, so turn on Microphone first.'); return false; }
  const ok = await rig.setPtt(true, 'app', !!source);
  if (!ok || !source || !rig.state.ptt || mine !== press) return ok;
  conv = new Map();
  over = { rade: !!rade, source };
  if (rade) { radeOut = true; send('state', { radeOut }); planReport(); }
  startAudio('app', over.rade ? (rade === 2 ? 140 : 260) : 60);
  return true;
}
// Let the last words (and RADE's closing frame) out before letting go of the key.
function keyDown() {
  press++;
  if (ending) return ending;
  const o = over;
  if (!o || pacerFor !== 'app' || !(o.rade || o.name)) return rig.setPtt(false, 'app');
  clearInterval(o.timer);
  return ending = (async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), limit = Date.now() + 1500;
    try {
      if (o.rade) { const f = await dsp.finish(); o.rade = false; if (f && pacerFor === 'app') pacer.push(toRadio(f)); }
      while (pacerFor === 'app' && pacer.left > 0 && Date.now() < limit) await wait(10);
      await wait(60);
    } finally { ending = null; await rig.setPtt(false, 'app'); }
  })();
}

// ---- recording and playing back ----------------------------------------------
const tapeInfo = () => ({ on: !!tape?.on, source: tape?.source, name: tape?.name, air: over?.name || null });
function keep(f, rate) { if (tape?.on && tape.source === 'radio') store(f, rate); }
function store(f, rate) {
  let r;
  try { r = tape.write(f, rate); } catch (e) { endTape(); return notice(`Recording stopped: it could not be saved (${e.code || e.message}).`); }
  if (!r) return;
  send('vu', r);
  if (r.full) { endTape(); notice('Recording stopped at 30 minutes.'); }
}
function endTape() { let name = null; try { name = tape?.stop(); } catch { /* the disk is full; what was written stays */ } send('tape', tapeInfo()); return name; }
async function onAir(name) {
  if (rig.state.ptt || ending || !rig.online) return;
  if (!VOICE.includes(modeNow())) return notice('Choose a voice mode before you play a recording on the air.');
  const x = tape.read(name, 16000);
  if (!x?.length) return notice('That recording could not be opened.');
  if (x.length / 16000 > settings.data.txLimitMin * 60) return notice('That recording is longer than your transmit time limit.');
  const top = levels(x).peak, g = top > 0.001 ? Math.min(0.7 / top, 20) : 1;
  if (!await keyUp('tape') || over?.source !== 'tape') return;
  const o = over; o.name = name;
  send('tape', tapeInfo());
  const t0 = performance.now(); let i = 0;
  o.timer = setInterval(() => {
    if (over !== o) return clearInterval(o.timer);
    // A little ahead of the clock, never far: the radio plays it in real time.
    while (i < x.length && i / 16 < performance.now() - t0 + 60) {
      const f = x.slice(i, i += 320).map((v) => v * g);
      speak(f, 16000);
      send('vu', { ...levels(f), seconds: i / 16000, of: x.length / 16000, air: true });
    }
    if (i >= x.length) { clearInterval(o.timer); keyDown(); }
  }, 10);
}

rig.on('change', (c) => {
  // A transmission is FreeDV only if RigDeck sends RADE in it, not when tuning the antenna or for a TCI program.
  if (c.ptt !== undefined) { if (!c.ptt || !keyed) radeOut = false; keyed = !!c.ptt; c = { ...c, radeOut }; }
  send('state', c);
  if (c.ptt === false && pacerFor) stopAudio(pacerFor);
  if ('link' in c && c.link !== 'online') { stations.close(); clearTimeout(reband); rade = 0; before = null; leavingRade = false; if (tape?.on) endTape(); }
  if (rade && Date.now() - radeAt > 3000 && !['LSB', 'USB'].includes(modeNow())) { rade = 0; before = null; notice('RADE turned off because the radio changed to another mode.'); }
  if (leavingRade && ('freqA' in c || 'freqB' in c || 'vfo' in c)) settleAnalog();
  if (rade && freqNow() && Date.now() - radeAt > ARRIVE) { if (!rig.state.ptt && !ending && Math.abs(freqNow() - radeFreq) > NUDGE) leaveRade(); }
  // On the way to a FreeDV station on another band, the radio may recall another mode, and V1 may need the other sideband.
  else if (rade && freqNow()) {
    const far = Math.abs(freqNow() - radeFreq) > 5e5; radeFreq = freqNow();
    if (far) {
      radeAt = Date.now(); clearTimeout(reband);
      reband = setTimeout(async () => { if (!rade || rig.state.ptt || !rig.online) return; await rig.setMode(sideNow(rade, freqNow()), 1); await rig.setData(1); }, 700);
    }
  }
  plan();
  if (!rig.state.ptt) station.tune(freqNow(), rade ? '' : modeNow(), rig.online);
  // A new station, or our own turn: the next words start a new line.
  if (c.ptt !== undefined || 'modeA' in c || 'modeB' in c || 'vfo' in c || Math.abs((freqNow() || 0) - capFreq) > 400) { capFreq = freqNow() || 0; captions.break(!!c.ptt); newTalk(); }
  // Tuning moves every pitch, so start listening afresh.
  if (Math.abs((freqNow() || 0) - cwFreq) > 15 || 'modeA' in c || 'modeB' in c || 'vfo' in c) { cwFreq = freqNow() || 0; if (cw.on_) { cw.reset(); send('cw', { state: cw.state, list: [], moved: true }); } }
  if ('link' in c) {
    if (c.link === 'online') awake ??= powerSaveBlocker.start('prevent-app-suspension');
    else if (awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  }
});
rig.on('audio', (pcm) => {
  send('audio', pcm);
  if (cw.on_) { const f = pcmToFloat(pcm); cw.audio(rig.state.ptt || Date.now() < cwUntil ? new Float32Array(f.length) : Float32Array.from(f), rig.state.rxRate || 16000); }
  if (!rade && hearing()) captions.audio(pcmToFloat(pcm), rig.state.rxRate || 16000);
  if (!dsp.active && !(tape?.on && tape.source === 'radio')) return;
  const f = pcmToFloat(pcm);
  if (dsp.active) {
    if (rade && rig.state.ptt) return;
    dsp.rx(f);
    if (!rade) return;
    // Between overs RADE is silent. Record that silence, so a recording keeps true time.
    owed = Math.max(0, owed + f.length);
    const gap = Math.floor(owed - rig.state.rxRate * 0.5);
    if (gap > 0) { owed -= gap; keep(new Float32Array(gap), rig.state.rxRate); }
  } else if (!rig.state.ptt) keep(f, rig.state.rxRate);
});
rig.on('tx-audio', (pcm) => { if (!rig.state.simulated) send('tx-audio', pcm); });   // on to the radio's USB sound device
// Nothing can be read from a radio tuned by hand, so remember where it was left.
let handed = null;
rig.on('change', (c) => {
  if (rig.model.family !== 'plain' || rig.state.simulated || !rig.online || !(['freqA', 'freqB', 'modeA', 'modeB', 'vfo'].some((k) => k in c))) return;
  clearTimeout(handed); handed = setTimeout(() => { if (rig.model.family === 'plain' && freqNow()) settings.save({ handFreq: freqNow(), handMode: modeNow() }); }, 1000);
});
rig.on('scope', (s) => send('scope', s));
rig.on('notice', (t) => send('notice', t));
let reach = '';
stations.on('change', (s) => send('stations', s));
psk.on('change', (s) => send('psk', s));
tci.on('status', (s) => { reach = s.addresses.join(); send('tci', s); });
// Changing Wi-Fi or plugging in a cable changes the address without telling us.
setInterval(() => { const s = tci.status(); if (s.addresses.join() !== reach) { reach = s.addresses.join(); send('tci', s); } }, 5000).unref();
tci.on('blocked', () => notice(rig.state.rxOnly ? 'A TCI program tried to transmit, but this radio is set to receive only.' : 'A TCI program tried to transmit. Turn on "TCI can transmit" to allow it.'));
// Said once each time RigDeck runs, so a web page that keeps trying can't fill the window with messages.
let refused = false;
tci.on('refused', () => { if (refused) return; refused = true; notice('Something tried to connect to the TCI server and was turned away, because it looked like a web page. If it was a program you use, please send feedback.'); });
tci.on('left', (x) => diag.event(`A TCI program disconnected after ${x.seconds} s. Commands it used: ${x.used.join(', ') || 'none'}`));
tci.on('frozen', () => notice('The TCI program stopped responding while transmitting, so the radio was put back to receive.'));
tci.on('tx-audio-start', (id) => startAudio('tci:' + id));
tci.on('tx-audio-stop', (id) => stopAudio('tci:' + id));
tci.on('tx-audio', (f, id) => { if (pacerFor !== 'tci:' + id) return; if (rig.state.ptt && clipped(f)) tellClip('tci'); pacer.push(f); });

catPort.on('status', (s) => send('cat', s));
catPort.on('joined', () => notice('A program connected to the CAT port.'));
catPort.on('left', (x) => diag.event(`A CAT program disconnected after ${x.seconds} s. Commands it used: ${x.used.join(' ') || 'none'}. Not passed on: ${x.odd.join(' ') || 'none'}`));
catPort.on('blocked', () => notice(rig.state.rxOnly ? 'A program on the CAT port tried to transmit, but this radio is set to receive only.' : 'A program on the CAT port tried to transmit. Turn on "CAT can transmit" to allow it.'));
let catRefused = false;
catPort.on('refused', () => { if (catRefused) return; catRefused = true; notice('Something that is not a radio control program tried to use the CAT port and was turned away.'); });
let catJob = Promise.resolve();
const restartCat = () => (catJob = catJob.then(async () => { await catPort.stop(); const s = settings.data; if (s.catOn) await catPort.start({ port: s.catPort, allowTx: s.catTx }); }));

let tciJob = Promise.resolve();      // one restart at a time
const restartTci = () => (tciJob = tciJob.then(async () => {
  await tci.stop();
  const s = settings.data;
  if (s.tciOn) await tci.start({ port: s.tciPort, lan: s.tciLan, allowTx: s.tciTx });
}));

// Returns off, sent, nobody (nothing listens there) or failed.
let contacts = null;
async function passOn(c, asked) {
  const d = settings.data; if (!d.logSend && !asked) return 'off';
  const state = await deliver(c, d.logHost, d.logPort, app.getVersion(), d.logWay);
  try { contacts.mark(c.id, state); } catch { /* the contact itself is already saved */ }
  return state;
}

// A copy run from the source code does not look by itself.
const updates = new Updates({ get: (url, o) => net.fetch(url, o), mine: app.getVersion(), wanted: () => app.isPackaged && settings.accepted && settings.data.updates, tell: (v) => send('update', v) });
// ---- what the window may ask for -------------------------------------------
const COMMUNITY = { discord: 'https://discord.gg/pwpyKvhW4e', facebook: 'https://www.facebook.com/profile.php?id=61598082482268' };
const RIG = new Set(['set', 'setFreq', 'setMode', 'setData', 'setAntenna', 'selectVfo', 'swapVfos', 'equalVfos', 'selectBand', 'sendCw', 'stopCw', 'power', 'syncVfos', 'setScopeSpan']);
const api = {
  hello: () => ({ problem: settings.problem || contacts.problem, models: LIST.map(profile), state: rig.state, settings: settings.forUi(), tci: tci.status(), cat: catPort.status(), dsp: dspInfo(), tape: tapeInfo(), platform: process.platform, version: app.getVersion(), update: updates.found }),
  rig: (name, ...args) => { if (RIG.has(name)) return Promise.resolve(rig[name](...args)).then(() => undefined); },
  async ptt(on, withMic) {
    if (on) return !!await keyUp(withMic ? 'mic' : null);
    await keyDown();
  },
  rade: (v) => ([0, 1, 2].includes(v) ? setRade(v).then(() => undefined) : undefined),
  // The FreeDV station list: on while its page is showing.
  stations(on) {
    clearTimeout(leaving);
    if (on) stations.open(); else leaving = setTimeout(() => stations.leave(), 60000);
    return stations.info();
  },
  retryStations: () => stations.retry(),
  async tuneTo(hz, version, side) {
    if (!rig.online || !Number.isFinite(hz)) return;
    if (rig.state.ptt || ending) return notice('Stop transmitting first.');
    if (hz < rig.model.fmin || hz > rig.model.fmax) return notice('This radio does not cover that frequency.');
    radeAt = Date.now();      // this change of frequency keeps FreeDV
    await rig.setFreq(Math.round(hz), rig.state.vfo);
    theirSide = ['USB', 'LSB'].includes(side) ? side : ''; theirFreq = Math.round(hz);
    if (![1, 2].includes(version)) return;
    const was = rade; await setRade(version);
    if (was === version && ['USB', 'LSB'].includes(modeNow()) && modeNow() !== sideNow(rade, theirFreq)) { await rig.setMode(sideNow(rade, theirFreq), 1); await rig.setData(1); }
  },
  // Contacts are kept here and handed to the operator's own logging program.
  checkLogger: (host, port, way) => (CHECK.logHost(host) && CHECK.logPort(port) && CHECK.logWay(way) ? deliver(null, host, port, app.getVersion(), way) : 'failed'),
  contacts: () => contacts.list,
  async logContact(c) {
    if (rig.state.simulated) return { error: 'This is the practice radio, so there is no real contact to log.' };
    let r; try { r = contacts.add({ ...c, me: settings.data.call, myGrid: settings.data.grid }); } catch { return { error: 'The contact could not be saved. Is the disk full?' }; }
    return r.error ? r : { state: await passOn(r.contact), list: contacts.list };
  },
  async sendContact(id) { const c = contacts.get(id); return c ? { state: await passOn(c, true), list: contacts.list } : { list: contacts.list }; },
  dropContact(id) { contacts.remove(id); return contacts.list; },
  async saveContacts() {
    if (!contacts.list.length) return false;
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Save your contacts', defaultPath: path.join(app.getPath('documents'), 'RigDeck contacts.adi'), filters: [{ name: 'ADIF log', extensions: ['adi'] }] });
    if (canceled || !filePath) return false;
    await fs.promises.writeFile(filePath, adif(contacts.list, app.getVersion())); return true;
  },
  // Opens a ready-made form in the browser. Only the version, radio model and system are filled in.
  github(kind) {
    if (!['problem', 'feature'].includes(kind)) return;
    const q = new URLSearchParams({ template: kind + '.yml', version: app.getVersion(), radio: `${rig.model.brand} ${rig.model.name}`, system: { darwin: 'macOS', win32: 'Windows' }[process.platform] || process.platform });
    return shell.openExternal('https://github.com/KV9O/rigdeck/issues/new?' + q).then(() => true, () => false);
  },
  // Where RigDeck users meet. Opened in the browser, and only when somebody clicks.
  community: (where) => (Object.hasOwn(COMMUNITY, where) ? shell.openExternal(COMMUNITY[where]).then(() => true, () => false) : false),
  lookForUpdate: () => updates.look(),
  // The download page, in the browser. Its address is fixed here and never taken from the answer.
  openUpdate: () => shell.openExternal(PAGE).then(() => true, () => false),
  cwPage(on) { cwPage = !!on; planCw(); },
  cwChoose: (f) => cw.choose(+f || 0),
  captions: () => capInfo(),
  station: () => station.now,
  setCaptions(on) { if (on && !speech.ready) return; smartFails = 0; settings.save({ capOn: !!on }); plan(); return settings.forUi(); },
  // On a Mac both files are packed inside the program, where other programs cannot open them, so a copy is shown.
  // On Windows they are beside the program, as .txt files.
  notices: async () => {
    try {
      const file = path.join(app.getPath('userData'), 'RigDeck licenses.txt'), read = (f) => { const beside = path.join(__dirname, '..', '..', '..', f.replace('.txt', '') + '.txt'); return fs.readFileSync(__dirname.includes('.asar') && fs.existsSync(beside) ? beside : path.join(__dirname, '..', f), 'utf8'); };
      fs.writeFileSync(file, read('NOTICE.txt') + '\n\nLICENSE OF RIGDECK\n\n' + read('LICENSE'));
      if (await shell.openPath(file)) throw new Error('No program opens text files');
    } catch (e) { diag.error(e); notice('The licenses could not be opened. They are also in the source code, in NOTICE.txt and LICENSE.'); }
  },
  getRuntime: () => shell.openExternal('https://aka.ms/vc14/vc_redist.x64.exe').catch(() => {}),
  getCaptions: () => { settings.save({ capSmart: smartAble }); fetchModel(); },
  translate(on) { settings.save({ capTranslate: !!on, ...(on ? { capSmart: true } : {}) }); plan(); tellCaptions(); return settings.forUi(); },
  stopCaptions: () => { fetching?.stop.abort(new Error('Stopped')); },
  removeCaptions() { if (fetching) return; settings.save({ capOn: false }); captions.stop(); captions.stopSecond(); tongues.all = {}; tongue = null; try { speech.remove(); } catch (e) { notice(`The caption files could not be deleted (${e.code || e.message}).`); } plan(); return settings.forUi(); },
  nameVoice: (id, name, first) => captions.rename(id, String(name || '').toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12), String(first || '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 20)),
  joinVoices: (id, other) => captions.join(id, other),
  splitVoice: (line, part) => captions.split(line, part),
  async saveCaptions(text) {
    const name = `RigDeck-captions-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Save the captions', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (canceled || !filePath) return null;
    try { await fs.promises.writeFile(filePath, String(text).slice(0, 5e6)); } catch (e) { return { error: `Could not save it there (${e.code}). Choose another folder.` }; }
    return { saved: path.basename(filePath) };
  },
  forgetVoices: () => captions.forget(),
  qrz: (call) => { if (isCall(call)) return shell.openExternal('https://www.qrz.com/db/' + encodeURIComponent(call.split('/')[0])).catch(() => {}); },
  noise(nr, strength, nrAm = settings.data.nrAm) { settings.save({ nr, nrStrength: strength, nrAm }); plan(); return settings.forUi(); },
  record(source) {
    if (tape.on || (source === 'radio' && !rig.online) || !['radio', 'mic'].includes(source)) return;
    const s = rig.state, label = source === 'mic' ? 'My voice' : `${(s['freq' + s.vfo] / 1e6).toFixed(3)} ${modeNow()}${rade ? ' RADE' : ''}`;
    try { tape.start(source, label); } catch (e) { notice(`Could not start recording (${e.code || e.message}).`); }
    send('tape', tapeInfo());
  },
  stopRecord: () => endTape(),
  recordings: () => tape.list(),
  // Handed over at its own rate: converting half an hour here would hold up the radio.
  listen: (name) => tape.load(name),
  playOnAir: (name) => onAir(name),
  async trashRecording(name) { const f = tape.file(name); if (f && over?.name !== name) await shell.trashItem(f).catch(() => notice('That recording could not be moved to the trash.')); return tape.list(); },
  showRecordings() { fs.mkdirSync(tape.dir, { recursive: true }); shell.openPath(tape.dir); },
  agree: () => { settings.save({ agreed: new Date().toISOString(), agreedTo: NOTICE }); return settings.forUi(); },
  understand(id) { settings.save({ understood: { ...settings.data.understood, [id]: new Date().toISOString() } }); return settings.forUi(); },
  quit: () => app.quit(),
  findFlex: () => (rig.online ? [] : findFlex().catch(() => [])),
  ports: () => listPorts().catch(() => []),
  // `form` is either the id of a saved radio, or a form to save first.
  saveRadio: (form) => { settings.saveProfile(form); return settings.forUi(); },
  chooseRadio: (id) => { settings.choose(id); return settings.forUi(); },
  removeRadio: (id) => { if (!rig.online) settings.removeProfile(id); return settings.forUi(); },
  async connect(form) {
    if (rig.online) return;
    const model = MODELS[typeof form === 'string' ? settings.profiles.find((p) => p.id === form)?.model : form.model];
    if (!model) return;
    // The window asks first; this makes sure a real radio is never opened without it.
    if (!settings.accepted || (!model.tested && !settings.data.understood[model.id])) return;
    if (typeof form === 'string') settings.choose(form);
    else if (!settings.saveProfile(form)) { notice('There is no room for another radio. Remove one first.'); return; }
    const p = settings.profile, s = settings.data;
    saidData = false;
    diag.begin(model.name);
    rig.txLimitMs = s.txLimitMin * 60000;
    if (model.link === 'usb') rig.connect(model.id, { rxOnly: p.rxOnly, path: p.path, baud: p.baud, key: p.keying, to: p.to, start: { freq: s.handFreq, mode: s.handMode } });
    else if (model.family === 'flex') rig.connect(model.id, { rxOnly: p.rxOnly, host: p.host });
    else if (p.host) rig.connect(model.id, { rxOnly: p.rxOnly, host: p.host, port: p.port, username: p.username, password: form.password || settings.getPassword(), rxRate: s.rxRate, txRate: s.txRate });
    return settings.forUi();
  },
  async simulate(id) {
    const model = MODELS[id];
    if (!model) return;
    saidData = false;
    diag.begin(model.name + ', simulated');
    if (model.link === 'usb') {
      const pretend = simUsb(model);
      rig.connect(model.id, { path: 'simulated', Port: pretend.Port, key: 'rts', to: 'simulated' });
      const link = rig.lan;
      pretend.onAudio = (pcm) => link.pushAudio(pcm);
      rig.patch({ simulated: true });
      return;
    }
    if (model.family === 'flex') {
      flexSim?.stop(); flexSim = new SimFlex({ model });
      rig.connect(model.id, await flexSim.start());
      rig.patch({ simulated: true });
      return;
    }
    if (sim?.model !== model) { sim?.stop(); sim = new SimRadio({ model }); sim.entry = await sim.start(); }
    rig.txLimitMs = settings.data.txLimitMin * 60000;
    rig.connect(model.id, { host: '127.0.0.1', port: sim.entry, username: 'demo', password: 'demo7700', rxRate: 16000, txRate: 8000 });
    rig.patch({ simulated: true });
  },
  async report(note, checks) {
    const text = diag.report({ checks, station: rig, settings, tci: tci.status(), cat: catPort.status(), dsp: { ...dspInfo(), load: dsp.load, seen: radeSeen }, version: app.getVersion(), note: String(note).slice(0, 4000) });
    const name = `RigDeck-report-${rig.model.id}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Save the report', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (canceled || !filePath) return null;
    try { await fs.promises.writeFile(filePath, text); } catch (e) { return { error: `Could not save it there (${e.code}). Choose another folder.` }; }
    return { saved: path.basename(filePath) };
  },
  copyTci(at) {
    const s = tci.status();
    if (!s.addresses.includes(at)) return null;
    clipboard.writeText(`${at}:${s.port}`);
    return `${at}:${s.port}`;
  },
  disconnect: () => rig.disconnect(),
  probeMeters: () => rig.probeMeters(),
  // While a level is being dragged: heard at once, and written down when it is let go.
  tryLevel(p) { settings.merge({ ...('micGain' in p && { micGain: p.micGain }), ...('level' in p && { levels: { ...settings.data.levels, [rig.model.id]: p.level } }) }); },
  async save(p) {
    const before = { ...settings.data };
    if (p.mic !== undefined && p.mic !== before.mic) micLevel.reset();
    settings.save(p);
    plan();
    const s = settings.data;
    rig.txLimitMs = s.txLimitMin * 60000;
    if (before.capCard !== s.capCard) { cardSaid = null; captions.stopSecond(); } if (before.capSmart !== s.capSmart || before.capCard !== s.capCard) { smartFails = 0; plan(); }
    if (before.capWork !== s.capWork || before.capStrict !== s.capStrict) plan();
    if (before.capVoices !== s.capVoices && captions.running) { captions.stop(); send('people', { list: [], you: false, over: true }); plan(); }
    if (['tciOn', 'tciPort', 'tciLan'].some((k) => before[k] !== s[k])) await restartTci();
    else if (before.tciTx !== s.tciTx) tci.setAllowTx(s.tciTx);
    if (['catOn', 'catPort'].some((k) => before[k] !== s[k])) await restartCat(); else if (before.catTx !== s.catTx) catPort.setAllowTx(s.catTx);
    send('tci', tci.status()); send('cat', catPort.status());
    return settings.forUi();
  },
  async micAccess() { return !MAC || systemPreferences.askForMediaAccess('microphone'); }
};
ipcMain.handle('api', (e, name, ...args) => {
  if (!e.senderFrame?.url.startsWith('app://ui/') || !Object.hasOwn(api, name)) throw new Error('Not allowed');
  return api[name](...args);
});
// What the radio's USB sound device hears, captured by the window.
ipcMain.on('heard', (e, chunk) => {
  if (!(chunk instanceof Float32Array) || chunk.length > 48000 || !rig.lan?.usb || rig.state.simulated) return;
  rig.lan.pushAudio(floatToPcm(chunk));
});
ipcMain.on('mic', (e, chunk) => {
  if (!(chunk instanceof Float32Array) || !chunk.length || chunk.length > 4800) return;
  const rate = chunk.length * 50;                       // the window always sends 20 ms
  if (over?.source === 'mic') {
    micLevel.set(settings.data.micAuto, settings.data.micGain);
    if (clipped(chunk, 0.985, 2)) tellClip('mic'); else if (!settings.data.micAuto && clipped(chunk, 1, 3, 10 ** (settings.data.micGain / 20))) tellClip('gain');
    const f = micLevel.process(chunk); speak(f, rate);
    if (++micSaid % 10 === 0) send('mic-level', { gain: micLevel.now, peak: levels(f).peak });
  }
  else if (tape?.on && tape.source === 'mic' && !rig.state.ptt) store(chunk, rate);
});

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 1080, minHeight: 700, backgroundColor: '#17181a', show: false, title: 'RigDeck',
    ...(MAC ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 16, y: 15 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#17181a', symbolColor: '#b9b8b2', height: 44 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false }
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // If the window dies, so does the operator's way to let go of the key.
  win.webContents.on('render-process-gone', () => { rig.setPtt(false, 'app'); win.reload(); });
  win.on('unresponsive', () => { if (rig.pttOwner === 'app') rig.setPtt(false, 'app'); });
  win.on('closed', () => { win = null; });
  win.loadURL('app://ui/index.html');
}

app.whenReady().then(async () => {
  speech = new ModelStore(path.join(app.getPath('userData'), 'speech'), (url, o) => net.fetch(url, o));
  second = new ModelStore(path.join(app.getPath('userData'), 'speech'), (url, o) => net.fetch(url, o), SECOND);
  settings = new Settings(app.getPath('userData'), safeStorage, ['TCI Console', 'IC-7700 Remote'].map((n) => path.join(app.getPath('appData'), n)));
  contacts = new Log(app.getPath('userData'));
  tape = new Tape(path.join(app.getPath('userData'), 'Recordings'));
  rig.select(settings.data.model);
  protocol.handle('app', (req) => {
    const file = path.normalize(path.join(UI, decodeURIComponent(new URL(req.url).pathname)));
    if (!file.startsWith(UI + path.sep)) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  const ours = (wc) => wc?.getURL().startsWith('app://ui/');
  session.defaultSession.setSpellCheckerEnabled(false);      // on Windows it would download a dictionary
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ours(wc) && ['media', 'speaker-selection'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => ours(wc) && ['media', 'speaker-selection'].includes(perm));
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  powerMonitor.on('suspend', () => rig.disconnect());
  settings.onProblem = notice;
  createWindow();
  await restartTci(); await restartCat();
  updates.start();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  const live = !!rig.lan;
  endTape();
  stations.close(); psk.use(null); updates.stop();
  cw.stop(); captions.stop(); captions.stopSecond(); fetching?.stop.abort(new Error('Stopped'));
  rig.disconnect();
  tci.stop(); catPort.stop();
  dsp.stop();
  // Leave time for the goodbye packets, or the radio may stay "busy".
  if (live) { e.preventDefault(); setTimeout(() => app.quit(), 900); }
});
