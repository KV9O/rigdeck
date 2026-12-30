import { MISHAPS } from './mishaps.js';
import { makeMap, place, way } from './map.js';
import { splashDone, finish } from './splash.js';
import { Levels } from './levels.js';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const R = window.radio;
const rig = (name, ...a) => { endTuning(); return R.call('rig', name, ...a); };

let contacts = [], worked = new Map(), logStart = 0;      // the log, needed by the lists and the map from the start
const S = {};            // the radio, as the main process sees it
let cfg = {};
let M = null;            // the chosen radio: its bands, controls, gauges and scales
const has = (k) => !!M.controls[k];
const online = () => S.link === 'online';
const freq = (v = S.vfo) => S['freq' + v];
const mode = (v = S.vfo) => S['mode' + v];
const other = () => (S.vfo === 'A' ? 'B' : 'A');

// ---------- small control kit: each control knows its state key ----------
let controls = [], building = false;     // `per` controls belong to the current radio
function track(node, keys, draw) { controls.push({ node, keys, draw, per: building }); return node; }

function slider(key, name, show = (v) => Math.round(v / 2.55) + '%', toggle) {
  const r = el('input', { type: 'range', min: 0, max: 255 }), out = el('output');
  r.setAttribute('aria-label', name);
  const paint = () => { r.style.setProperty('--p', r.value / 2.55 + '%'); out.textContent = show(+r.value); };
  r.oninput = () => { paint(); rig('set', key, +r.value); };
  const label = toggle ? toggleKey(toggle, name, 'name') : el('span', { className: 'name', textContent: name });
  const box = el('div', { className: 'ctl' }, label, el('div', { className: 'slide' }, r, out));
  return track(box, [key], () => { if (document.activeElement !== r || !r.matches(':active')) r.value = S[key] ?? 0; paint(); });
}
function toggleKey(key, name, cls = '') {
  const b = el('button', { className: cls, textContent: name });
  b.onclick = () => rig('set', key, !S[key]);
  return track(b, [key], () => { b.classList.toggle('on', !!S[key]); b.setAttribute('aria-pressed', !!S[key]); });
}
function choice(key, name, options, set = (v) => rig('set', key, v)) {
  const bs = options.map(([t, v]) => { const b = el('button', { textContent: t }); b.onclick = () => set(v); return [b, v]; });
  const g = el('div', { className: 'keys' }, ...bs.map((x) => x[0]));
  g.setAttribute('role', 'group'); g.setAttribute('aria-label', name);
  return track(el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: name }), g), [key], () => bs.forEach(([b, v]) => { b.classList.toggle('on', S[key] === v); b.setAttribute('aria-pressed', S[key] === v); }));
}
function toggles(name, list) {
  return el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: name }), el('div', { className: 'keys' }, ...list.map(([k, t]) => toggleKey(k, t))));
}
const h3 = (t) => el('h3', { textContent: t });

// ---------- right-hand pages ----------
// Radios with a list of widths, by mode. 0 is the radio's own normal width.
const widths = () => { const m = mode(); return ['LSB', 'USB'].includes(m) ? (S.data ? M.widths.narrow : M.widths.voice) : ['CW', 'CW-R', 'PSK'].includes(m) ? M.widths.narrow : null; };
const widthHz = () => (M.widths ? widths()?.[S.filterWidth - 1] ?? null : S.filterWidth === undefined || mode() === 'FM' ? null : mode() === 'AM' ? 200 * (S.filterWidth + 1) : S.filterWidth < 10 ? 50 * (S.filterWidth + 1) : 600 + (S.filterWidth - 10) * 100);
const hzText = (h) => (h === null ? '' : h >= 1000 ? (h / 1000).toFixed(1) + ' kHz' : h + ' Hz');
const signed = (v) => { const p = Math.round((v - 128) / 1.28); return p > 0 ? '+' + p : String(p); };

function widthControl() {
  const r = el('input', { type: 'range', min: 0 }), out = el('output');
  r.setAttribute('aria-label', 'Filter width');
  r.oninput = () => rig('set', 'filterWidth', +r.value);
  return track(el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: 'Width' }), el('div', { className: 'slide' }, r, out)), ['filterWidth', 'modeA', 'modeB', 'vfo', 'data'], () => {
    if (M.widths) {
      const list = widths(), at = S.filterWidth, usual = /SB$/.test(mode()) ? 3000 : 500, hz = widthHz();
      r.min = 1; r.max = list?.length || 1; r.disabled = !list;
      if (!r.matches(':active')) r.value = !list ? 1 : at || list.indexOf(usual) + 1;
      r.style.setProperty('--p', (list ? (r.value - 1) / (r.max - 1) * 100 : 0) + '%');
      out.textContent = !list ? (/^RTTY/.test(mode()) ? '' : 'Fixed') : at === undefined ? '' : hz === null ? 'Normal' : hz < 1000 ? hz + ' Hz' : hz / 1000 + ' kHz';
      return;
    }
    r.max = mode() === 'AM' ? 49 : mode()?.startsWith('RTTY') ? 31 : 40;
    if (!r.matches(':active')) r.value = S.filterWidth ?? 0;
    r.style.setProperty('--p', (r.value / r.max) * 100 + '%');
    r.disabled = mode() === 'FM';
    out.textContent = hzText(widthHz());
  });
}
function passband() {
  const c = el('canvas', { id: 'pass', title: 'Drag to shift the passband. Double-click to centre it.' });
  let from = null;
  c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); from = [e.clientX, S.pbtIn ?? 128, S.pbtOut ?? 128]; };
  c.onpointermove = (e) => { if (!from) return; const d = (e.clientX - from[0]) * 0.9; rig('set', 'pbtIn', clamp(from[1] + d, 0, 255)); rig('set', 'pbtOut', clamp(from[2] + d, 0, 255)); };
  c.onpointerup = c.onpointercancel = () => { from = null; };
  c.ondblclick = () => { rig('set', 'pbtIn', 128); rig('set', 'pbtOut', 128); };
  return track(c, ['pbtIn', 'pbtOut', 'filterWidth', 'filterShape', 'manualNotch', 'notchPos'], () => {
    const [g, w, h] = fit(c); if (!w) return;
    g.clearRect(0, 0, w, h);
    const max = mode() === 'AM' ? 10000 : 3600, half = clamp((widthHz() ?? max) / max, 0.04, 1) * w * 0.3, slope = S.filterShape ? 16 : 7;
    const shape = (x0, x1) => { g.beginPath(); g.moveTo(x0 - slope, h); g.lineTo(x0, 14); g.lineTo(x1, 14); g.lineTo(x1 + slope, h); };
    const a = w / 2 + ((S.pbtIn ?? 128) - 128) / 128 * half, b = w / 2 + ((S.pbtOut ?? 128) - 128) / 128 * half;
    const lo = Math.max(a, b) - half, hi = Math.min(a, b) + half;
    g.strokeStyle = '#5b5f60'; g.lineWidth = 1;
    shape(a - half, a + half); g.stroke(); shape(b - half, b + half); g.stroke();
    if (hi > lo) { shape(lo, hi); g.fillStyle = '#93c9ba'; g.globalAlpha = 0.85; g.fill(); g.globalAlpha = 1; }
    if (S.manualNotch) { const x = w * (0.2 + 0.6 * (S.notchPos ?? 128) / 255); g.fillStyle = '#0f1011'; g.beginPath(); g.moveTo(x - 7, 13); g.lineTo(x, h); g.lineTo(x + 7, 13); g.fill(); }
    g.strokeStyle = '#ebe9e2'; g.beginPath(); g.moveTo(w / 2 + .5, 0); g.lineTo(w / 2 + .5, 8); g.stroke();
  });
}
// Only what this radio has; a heading goes when everything under it does.
const part = (title, ...kids) => { const k = kids.filter(Boolean); return k.length ? [title && h3(title), ...k].filter(Boolean) : []; };
const opts = (key, name, fallback, act) => has(key) && choice(key, name, Array.isArray(M.controls[key]) ? M.controls[key] : fallback, act);
const knob = (key, name, show, toggle) => has(key) && slider(key, name, show, toggle && has(toggle) ? toggle : undefined);
// A level with its own switch, or just the switch where there is no level.
const pairOf = (key, name, sw, show) => knob(key, name, show, sw) || (Array.isArray(M.controls[sw]) ? opts(sw, name) : has(sw) && choice(sw, name, [['Off', false], ['On', true]]));
const some = (name, list) => { const l = list.filter(([k]) => has(k)); return l.length > 0 && toggles(name, l); };
const watts = (v) => Math.round(v / 255 * M.watts) + ' W';

// ---------- AI noise reduction and RADE ----------
// These belong to RigDeck, not to the radio, so they repaint from D and cfg.
let D = { rade: 0, nr: 0, strength: 50, nrOn: false, on: false }, mine = [];
const nrHint = el('p');
function choiceOf(name, options, get, set) {
  const bs = options.map(([t, v]) => { const b = el('button', { textContent: t }); b.onclick = () => set(v); return [b, v]; });
  const g = el('div', { className: 'keys' }, ...bs.map((x) => x[0]));
  g.setAttribute('role', 'group'); g.setAttribute('aria-label', name);
  mine.push(() => bs.forEach(([b, v]) => { b.classList.toggle('on', get() === v); b.setAttribute('aria-pressed', get() === v); }));
  return el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: name }), g);
}
function strengthControl() {
  const r = el('input', { type: 'range', min: 0, max: 100 }), out = el('output');
  r.setAttribute('aria-label', 'AI filter strength');
  const paint = () => { r.style.setProperty('--p', r.value + '%'); out.textContent = r.value + '%'; };
  r.oninput = () => { paint(); setNoise(cfg.nr, +r.value); };
  mine.push(() => { if (!r.matches(':active')) r.value = cfg.nrStrength; paint(); });
  return el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: 'Strength' }), el('div', { className: 'slide' }, r, out));
}
// The two levels on the way out: your voice from this computer's microphone, and the FreeDV signal into the radio.
const dBs = (v) => (v > 0 ? '+' : '') + Math.round(v) + ' dB', levelNow = () => cfg.levels?.[M.id] || 0; let micNow = null;
function levelControl(name, min, max, get, live, keep, tell) {
  const r = el('input', { type: 'range', min, max, step: 1 }), out = el('output');
  r.setAttribute('aria-label', name);
  const paint = () => { r.style.setProperty('--p', (r.value - min) / (max - min) * 100 + '%'); out.textContent = tell?.() ?? dBs(+r.value); };
  r.oninput = () => { live(+r.value); R.call('tryLevel', keep(+r.value)); paint(); };
  r.onchange = async () => { live(+r.value); cfg = await R.call('save', name === 'Mic level' ? { micGain: +r.value } : { levels: { ...cfg.levels, [M.id]: +r.value } }); paintDsp(); };
  r.ondblclick = () => { r.value = 0; r.oninput(); r.onchange(); }; r.title = 'Double-click for 0 dB';
  mine.push(() => { if (!r.matches(':active')) r.value = get(); paint(); });
  return el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: name }), el('div', { className: 'slide' }, r, out));
}
function txLevels() {
  const hand = levelControl('Mic level', -20, 30, () => cfg.micGain, (v) => { cfg.micGain = v; }, (v) => ({ micGain: v })), auto = el('p'), gauge = M.gauges.some((x) => x.name === 'ALC') ? 'ALC' : M.gauges.some((x) => x.name === 'Level') ? 'Level' : '';
  mine.push(() => { hand.hidden = cfg.micAuto; auto.hidden = !cfg.micAuto; auto.textContent = micNow === null ? 'Brings your voice to the right level by itself.' : `Your voice is adjusted by ${dBs(micNow)}.`; });
  return [choiceOf('Microphone', [['Automatic', true], ['By hand', false]], () => !!cfg.micAuto, async (v) => { cfg = await R.call('save', { micAuto: v }); micNow = null; paintDsp(); }), hand, auto, el('p', { className: 'clipsay', hidden: true }),
    levelControl('FreeDV level', -30, 5, levelNow, (v) => { cfg.levels = { ...cfg.levels, [M.id]: v }; }, (v) => ({ level: v })),
    el('p', { textContent: 'How strongly the FreeDV signal drives the radio. ' + (gauge === 'ALC' ? 'While you transmit, lower it until ALC barely moves.' : gauge === 'Level' ? 'While you transmit, keep the Level meter below 0 dB.' : 'While you transmit, lower it until the ALC meter on the radio barely moves.') })];
}
// The clipping light is there while you transmit, and stays red for a moment so that it can be seen.
const CLIP = { mic: "Your microphone is too loud. Turn it down in this computer's sound settings, or move back from it.", gain: 'Mic level is too high. Turn it down.', tci: 'The TCI program is too loud. Turn its transmit level down.' };
let clipOff = 0, clipWhy = '';
function showClip(from) {
  clearTimeout(clipOff); clipWhy = CLIP[from] || ''; $('clip').classList.toggle('on', !!clipWhy);
  $('clip').title = clipWhy || 'Transmit audio is not clipping'; $('clip').setAttribute('aria-label', clipWhy ? 'Clipping. ' + clipWhy : 'Clipping light');
  for (const p of document.querySelectorAll('.clipsay')) { p.textContent = clipWhy; p.hidden = !clipWhy; }
  if (clipWhy) clipOff = setTimeout(showClip, 2000);
}
R.onClip((from) => { if (S.ptt) showClip(from); });
$('clip').onclick = () => document.querySelector('[data-tab=tx]').click();
R.onMicLevel((m) => { const v = Math.round(m.gain); if (cfg.micAuto && v !== micNow) { micNow = v; paintDsp(); } });
let nrPick, nrPickAm;      // the filter choice, and the one for AM
// AM sound: steady volume through fading, and warmth. Both happen in the speaker, so only what you hear changes.
let amPart = [], amTrace = [], amMeter = null, amDrawn = 0;
const amOn = () => inAm() && !D.rade;
function amPush() { player?.port.postMessage({ am: { on: amOn() && (cfg.amLevel > 0 || cfg.amWarmth > 0), level: cfg.amLevel || 0, warm: (cfg.amWarmth || 0) / 100 } }); }
async function saveAm(p) { Object.assign(cfg, p); amPush(); paintDsp(); cfg = await R.call('save', p); }
function warmthControl() {
  const r = el('input', { type: 'range', min: 0, max: 100, step: 5 }), out = el('output');
  r.setAttribute('aria-label', 'Warmth');
  const paint = () => { r.style.setProperty('--p', r.value + '%'); out.textContent = +r.value ? r.value + '%' : 'Off'; };
  r.oninput = () => { paint(); cfg.amWarmth = +r.value; amPush(); };
  r.onchange = () => saveAm({ amWarmth: +r.value });
  mine.push(() => { if (!r.matches(':active')) r.value = cfg.amWarmth || 0; paint(); });
  return el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: 'Warmth' }), el('div', { className: 'slide' }, r, out));
}
// The last 12 seconds: the station as it fades, and what you hear after the lift.
function amChart() {
  const c = el('canvas'), lift = el('b'), box = el('div', { className: 'amchart' }, c,
    el('div', { className: 'amkey' }, el('span', { className: 'st', textContent: 'Station' }), el('span', { className: 'hd', textContent: 'You hear' }), el('span', { textContent: 'Lift ' }, lift)));
  amMeter = { c, lift, box };
  return box;
}
function drawAm(m) {
  // Smoothed over about a third of a second, so the fades show rather than every syllable.
  const last = amTrace.at(-1), ease = (k) => (!last || last[k] < -90 || m[k] < -90 ? m[k] : last[k] + (m[k] - last[k]) * 0.15);
  amTrace.push({ station: ease('station'), heard: ease('heard'), gain: m.gain }); if (amTrace.length > 240) amTrace.shift();
  if (!amMeter || document.hidden || !amMeter.c.offsetParent || performance.now() - amDrawn < 90) return;
  amDrawn = performance.now();
  const [g, w, h] = fit(amMeter.c), v = amTrace.filter((t) => t.station > -90), top = Math.max(-60, ...v.map((t) => Math.max(t.station, t.heard))) + 2;
  g.clearRect(0, 0, w, h);
  const y = (d) => 2 + Math.min(1, Math.max(0, (top - d) / 32)) * (h - 4), line = (k, color) => {
    g.strokeStyle = color; g.lineWidth = 1.5; g.beginPath(); let pen = false;
    amTrace.forEach((t, i) => { const x = w - (amTrace.length - 1 - i) * w / 239; if (t[k] < -90) { pen = false; return; } if (pen) g.lineTo(x, y(t[k])); else g.moveTo(x, y(t[k])); pen = true; });
    g.stroke();
  };
  line('station', '#6c6f6b'); line('heard', '#93c9ba');
  amMeter.lift.textContent = (m.gain >= 0.5 ? '+' : '') + Math.round(m.gain) + ' dB';
}
const inAm = () => mode() === 'AM' && !S.data, amKind = () => (cfg.nrAm >= 0 ? cfg.nrAm : cfg.nr ? 1 : 0);
async function setNoise(nr, strength, am = cfg.nrAm) { cfg.nr = nr; cfg.nrStrength = strength; cfg.nrAm = am; paintDsp(); const c = await R.call('noise', nr, strength, am); cfg = c; paintDsp(); }
// At the top: what you are listening to. FreeDV is silent between signals, which can look like a fault.
let lastRade = 2;
function paintSound() {
  if (D.rade) lastRade = D.rade;
  const b = $('sound'); b.hidden = !online(); b.classList.toggle('fdv', !!D.rade);
  b.textContent = D.rade ? 'FREEDV' : 'ANALOG';
  b.title = D.rade ? `FreeDV digital voice, RADE V${D.rade}. It is silent until it decodes a station, so silence is normal. Click for analog.` : 'Analog: you hear the radio as it is, static included. Click for FreeDV digital voice.';
  b.setAttribute('aria-label', D.rade ? 'FreeDV. Switch to analog' : 'Analog. Switch to FreeDV');
}
$('sound').onclick = () => document.querySelector(`#radeKeys [data-rade="${D.rade || lastRade}"]`).click();
function paintDsp() {
  paintSound();
  mine.forEach((f) => f());
  if (nrPick) { nrPick.hidden = inAm(); nrPickAm.hidden = !inAm(); for (const e of amPart) e.hidden = !amOn() || (e === amMeter?.box && !cfg.amLevel); }
  amPush();
  nrHint.textContent = inAm() && D.nrOn ? (D.am ? 'Made for AM stations: keeps music and speech, and removes noise, static and whistles.' : 'Best for talk. Music sounds damaged, so choose Broadcast for stations that play it.')
    : inAm() && !D.rade ? 'Voice is for talk, Broadcast for AM stations with music. TCI programs always get the original sound.' : !cfg.nr ? 'Trained on real shortwave noise, for voice and CW. TCI programs always get the original sound.'
    : D.rade ? 'Paused while RADE is on.' : !online() ? '' : D.nrOn ? (/^CW/.test(mode()) ? 'Using the CW filter.' : 'Using the voice filter.') : 'Paused: this mode carries data, which the filter would damage.';
  for (const b of $('radeKeys').children) { const on = D.rade === +b.dataset.rade; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = !online(); }
  const from = hearing(); $('radeSay').textContent = from ? `Hearing ${from.call} at ${from.snr} dB` : S.canTx === false ? 'This radio is set to receive only.' : cfg.useMic ? 'To talk, press Transmit. Keep ALC near zero, with compression off.' : 'To talk, turn on Microphone first.';
  const was = $('rade').hidden;
  $('rade').hidden = !D.rade;
  document.querySelector('.scope').classList.toggle('digital', !!D.rade);
  if (!D.rade) showMore(false); paintSpots();
  if (was && D.rade) { snrs = []; paintStats({ sync: false }); }
}
R.onDsp((d) => { const was = D.rade; D = d; if (!was && d.rade) askCall('FreeDV sends it inside your signal, so the people who hear you can see who you are.'); if (!!was !== !!d.rade) mapFor(!!d.rade && !$('tab-fdv').hidden); if (cfg.nr !== d.nr) cfg.nr = d.nr; cfg.nrAm = d.nrAm; player?.port.postMessage({ lead: D.rade === 1 ? 0.2 : D.rade ? 0.12 : 0.08 }); paintDsp(); paintCw(); });
track($('rade'), ['modeA', 'modeB', 'vfo', 'data', 'link', 'canTx'], paintDsp);
for (const b of $('radeKeys').children) b.onclick = () => { if (S.ptt) return notice('Stop transmitting first.'); const v = +b.dataset.rade, on = D.rade !== v; if (on) document.querySelector('[data-tab=fdv]').click(); R.call('rade', on ? v : 0); };
let snrs = [], cells = null, wasSending = false;
// ---------- signal details ----------
// One point a second for five minutes: how you hear them. `theirs` is how others hear you.
const SPAN = 300;
let trace = [], theirs = [], drops = [], lockedNow = false, lostAt = 0, endedAt = 0, latest = null;
function keepTrace(s, now = Date.now()) {
  latest = s;
  if (s.ended) endedAt = now;
  // Lost and found again within ten seconds, without the station having signed off, is a dropout.
  if (lockedNow && !s.sync) lostAt = now - endedAt > 2000 ? now : 0;
  else if (!lockedNow && s.sync && lostAt && now - lostAt < 10000) drops.push(now);
  lockedNow = !!s.sync;
  const at = Math.floor(now / 1000), last = trace[trace.length - 1];
  if (last?.at === at) { if (s.sync) Object.assign(last, { snr: s.snr, off: s.offset }); } else trace.push({ at, snr: s.sync ? s.snr : null, off: s.sync ? s.offset : null });
  while (trace.length && trace[0].at < at - SPAN) trace.shift();
  while (drops.length && drops[0] < now - SPAN * 1000) drops.shift();
  if (!$('radeMore').hidden && last?.at !== at) paintMore();
}
function keepTheirs(now = Date.now()) {
  for (const [s, h] of listeners()) if (h.live && !theirs.some((x) => x.id === s.id && x.when === h.at)) theirs.push({ id: s.id, call: s.call, when: h.at, snr: h.snr });
  while (theirs.length && theirs[0].when < now - SPAN * 1000) theirs.shift();
}
// How fast their frequency moves, in Hz a minute, over the last half minute of steady signal.
function driftOf(list) {
  const p = []; for (let i = list.length - 1; i >= 0 && list[i].off !== null && p.length < 30; i--) p.push(list[i]);
  if (p.length < 12) return null;
  const mx = p.reduce((a, x) => a + x.at, 0) / p.length, my = p.reduce((a, x) => a + x.off, 0) / p.length;
  return 60 * p.reduce((a, x) => a + (x.at - mx) * (x.off - my), 0) / p.reduce((a, x) => a + (x.at - mx) ** 2, 0);
}
function showMore(on) {
  if ($('radeMore').hidden === !on) return;
  $('radeMore').hidden = !on; $('radeSig')?.setAttribute('aria-expanded', on); if (on) paintMore();
}
$('rmShut').onclick = () => showMore(false);
function paintMore() {
  const now = Date.now(), s = latest || {}, on = s.sync && !S.ptt, seen = trace.filter((p) => p.snr !== null), sign = (v, n = 0) => (v > 0 ? '+' : '') + v.toFixed(n).replace(/^-(0(\.0+)?)$/, '$1');
  const drift = on ? driftOf(trace) : null, byCall = new Map(); for (const x of theirs) byCall.set(x.call, x);
  const best = [...byCall.values()].sort((a, b) => b.snr - a.snr)[0], v2 = D.rade === 2;
  const rows = [
    ['Signal now', on ? s.snr.toFixed(1) + ' dB' : '–'],
    ['Average', seen.length ? (seen.reduce((a, p) => a + p.snr, 0) / seen.length).toFixed(1) + ' dB' : '–'],
    ['Lowest, highest', seen.length ? `${Math.min(...seen.map((p) => p.snr)).toFixed(0)}, ${Math.max(...seen.map((p) => p.snr)).toFixed(0)} dB` : '–'],
    ['Dropouts', String(drops.length), drops.length > 2 ? 'bad' : ''],
    ['Off frequency', on ? sign(s.offset) + ' Hz' : '–'],
    ['Drift', drift === null ? '–' : Math.abs(drift) < 1.5 ? 'Steady' : sign(drift) + ' Hz a minute', Math.abs(drift || 0) > 20 ? 'bad' : ''],
    ...(v2 ? [['Sound clock', on ? sign(s.ppm) + ' ppm' : '–', on && Math.abs(s.ppm) > 125 ? 'bad' : ''], ['Auto gain', on && s.gain > 0 ? dB(s.gain).toFixed(0) + ' dB' : '–']] : []),
    ['Best report', best ? `${best.call}, ${best.snr} dB` : '–'],
    ['Engine load', s.load === undefined ? '–' : Math.round(s.load * 100) + '%', s.load > 0.8 ? 'bad' : '']
  ];
  $('rmList').replaceChildren(...rows.map(([a, b, cls]) => el('div', {}, el('dt', { textContent: a }), el('dd', { textContent: b, className: cls || '' }))));
  const [g, w, hh] = fit($('rmLine')); if (w < 40) return;
  g.clearRect(0, 0, w, hh);
  const L = 26, bottom = hh - 4, lo = -10, hi = 30, y = (v) => bottom - (clamp(v, lo, hi) - lo) / (hi - lo) * (bottom - 6), x = (t) => L + (1 - (now / 1000 - t) / SPAN) * (w - L - 2);
  g.font = '10px system-ui'; g.textAlign = 'right'; g.lineWidth = 1;
  for (const v of [-10, 0, 10, 20, 30]) { g.strokeStyle = v ? '#ffffff12' : '#ffffff2b'; g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w, y(v)); g.stroke(); g.fillStyle = '#8f918d'; g.fillText(v, L - 6, y(v) + 3); }
  const line = (pts, color, gap) => { g.strokeStyle = color; g.lineWidth = 1.75; g.lineJoin = 'round'; g.beginPath(); let was = null; for (const p of pts) { if (p.v === null) { was = null; continue; } if (was !== null && p.t - was <= gap) g.lineTo(x(p.t), y(p.v)); else { g.moveTo(x(p.t) - 1, y(p.v)); g.lineTo(x(p.t), y(p.v)); } was = p.t; } g.stroke(); };
  for (const call of byCall.keys()) line(theirs.filter((p) => p.call === call).map((p) => ({ t: p.when / 1000, v: p.snr })), call === best.call ? '#93c9ba' : '#93c9ba55', 6);
  line(trace.map((p) => ({ t: p.at, v: p.snr })), '#f0cf87', 2);
  g.strokeStyle = '#e3725f'; g.lineWidth = 1; for (const d of drops) { g.beginPath(); g.moveTo(x(d / 1000), 4); g.lineTo(x(d / 1000), bottom); g.stroke(); }
}
function buildStats() {
  cells = {};
  const cell = (k, name, line) => { const o = el('output'), n = el('span', { textContent: name }), box = el('div', {}, n, o); cells[k] = { o, n }; if (line) { box.className = 'withline'; box.append(cells.line = el('canvas')); } return box; };
  const vu = cell('v', 'Voice'); vu.append(cells.vu = el('div', { className: 'vubar' }, el('i'), el('b')));
  const more = ['d', 'e', 'f'].map((k, i) => { const c = cell(k, ['Clock error', 'Timing', 'Auto gain'][i]); c.classList.add('v2only'); return c; });
  const hb = cells.hb = el('button', { type: 'button', id: 'heardBy', title: 'See who is hearing you, on the map' }, el('span'), el('b'));
  hb.onclick = () => wantMap(!mapOn);
  const sig = cell('b', 'Signal to noise', true); sig.id = 'radeSig'; sig.tabIndex = 0; sig.setAttribute('role', 'button'); sig.title = 'Click for signal details';
  sig.onclick = () => showMore($('radeMore').hidden); sig.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); sig.onclick(); } };
  $('rade').replaceChildren(cell('a', 'RADE'), sig, vu, cell('c', 'Tuning'), ...more, cell('g', 'Engine'), hb);
  paintHeard();
}
const put = (k, name, text, cls = '') => { cells[k].n.textContent = name; cells[k].o.textContent = text; cells[k].o.className = cls; };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const dB = (v) => (v > 0.00001 ? Math.max(-99, 20 * Math.log10(v)) : -99);
// The voice meter falls at a steady 24 dB a second and holds its peak, like the one for recording.
let vox = 0, voxTop = 0, voxAt = 0, voxLast = 0, voxRun = false;
function voxTo(db) { vox = Math.max(vox, clamp((db + 60) / 60, 0, 1)); if (!voxRun) { voxRun = true; voxLast = performance.now(); requestAnimationFrame(voxDraw); } }
function voxDraw(t) {
  const dt = Math.max(0, t - voxLast) / 1000; voxLast = t;
  if (vox >= voxTop) { voxTop = vox; voxAt = t; } else if (t - voxAt > 900) voxTop = Math.max(vox, voxTop - dt * 0.5);
  cells.vu.children[0].style.clipPath = `inset(0 ${(1 - vox) * 100}% 0 0)`; cells.vu.children[1].style.opacity = voxTop > 0.01 ? 1 : 0; cells.vu.children[1].style.left = `calc(${voxTop * 100}% - ${voxTop > 0.01 ? 2 : 0}px)`;
  vox = Math.max(0, vox - dt * 0.4);
  if (voxTop > 0) requestAnimationFrame(voxDraw); else voxRun = false;
}
function paintStats(s) {
  if (!cells) buildStats();
  if (wasSending !== !!s.sending) { wasSending = !!s.sending; snrs = []; }
  $('rade').classList.toggle('one', D.rade === 1);
  const talk = dB(s.speech); voxTo(s.sending || s.sync ? talk : -99);
  put('v', s.sending ? 'Your voice' : 'Their voice', talk > -60 && (s.sending || s.sync) ? talk.toFixed(0) + ' dB' : '–', s.sending && talk > -1 ? 'bad' : '');
  const name = 'RADE ' + (D.rade === 1 ? 'V1' : 'V2'), load = s.load === undefined ? '–' : Math.round(s.load * 100) + '%';
  if (s.sending) {
    const v = dB(s.speech);
    put('a', name, 'Sending', 'hot'); put('b', 'Time', mmss(s.sent));
    put('d', 'Frames sent', String(s.frames)); put('e', 'Buffer', Math.round(s.queue * 1000) + ' ms', s.queue < 0.02 ? 'bad' : '');
    const alc = M.gauges.find((x) => x.name === 'ALC'), a = alc && S[alc.key] !== undefined ? cal(alc.cal, S[alc.key]) : null;
    put('c', 'ALC', a === null ? '–' : Math.round(a) + '%', a > 100 ? 'bad' : ''); const sw = M.gauges.find((x) => x.name === 'SWR'), r = sw && S[sw.key] !== undefined ? cal(sw.cal, S[sw.key]) : null;
    put('f', 'Engine', load, s.load > 0.8 ? 'bad' : ''); put('g', 'SWR', r === null ? '–' : r.toFixed(1), r > 2 ? 'bad' : '');
    snrs.push((clamp(v, -60, 0) + 60) / 60 * 30 - 5);
  } else {
    keepTrace(s);
    put('a', name, s.sync ? 'Locked ' + mmss(s.locked || 0) : s.mistune ? 'Off frequency' : 'Listening', s.sync ? 'good' : s.mistune ? 'bad' : '');
    put('b', 'Signal to noise', s.sync ? s.snr.toFixed(1) + ' dB' : '–', s.sync ? 'good' : '');
    // Positive means the signal sits above us in the audio, so on upper sideband tune up.
    put('c', 'Tuning', s.sync ? (s.offset > 0 ? '+' : '') + s.offset.toFixed(1) + ' Hz' : s.mistune ? ((s.mistune > 0) === (mode() !== 'LSB') ? 'Tune up ▲' : 'Tune down ▼') : '–', s.mistune && !s.sync ? 'bad' : '');
    const v2 = D.rade === 2 && s.sync;
    put('d', 'Clock error', v2 ? (s.ppm > 0 ? '+' : '') + s.ppm.toFixed(0) + ' ppm' : '–', v2 && Math.abs(s.ppm) > 125 ? 'bad' : '');
    put('e', 'Timing', v2 ? (s.timing / 8).toFixed(1) + ' ms' : '–'); put('f', 'Auto gain', v2 && s.gain > 0 ? dB(s.gain).toFixed(0) + ' dB' : '–'); put('g', 'Engine', load, s.load > 0.8 ? 'bad' : '');
    snrs.push(s.sync ? s.snr : null);
  }
  if (snrs.length > 150) snrs.shift();
  const [g, w, hh] = fit(cells.line); if (!w) return;
  g.clearRect(0, 0, w, hh); g.lineWidth = 1.5; g.strokeStyle = s.sending ? '#e4523b' : '#93c9ba'; g.beginPath();
  let pen = false;
  snrs.forEach((v, i) => { if (v === null) { pen = false; return; } const x = i / 149 * w, y = hh - 1 - clamp((v + 5) / 30, 0, 1) * (hh - 2); if (pen) g.lineTo(x, y); else g.moveTo(x, y); pen = true; });
  g.stroke();
}
R.onStats((s) => { if (!D.rade) return; whoIsOn(s); if (!document.hidden) paintStats(s); });

// The radio's volume does not touch what it sends here. Left out for a sound interface, which may be fed from the speaker or headphone jack.
const ownVolume = () => ['civ', 'yaesu', 'kenwood'].includes(M.family) && has('afGain');
function buildPages() {
mine = [];
$('volume').parentElement.title = 'How loud RigDeck is on this computer.' + (ownVolume() ? ' You can turn the volume down on the radio itself and still hear it here.' : '');
$('micOn').title = 'Talk with the microphone on this computer instead of the one on the radio. Turn this on, then press Transmit.' + (M.family === 'yaesu' ? ' On this radio, press Data first.' : '');
$('tab-rx').replaceChildren(
  ...part('AI noise reduction', nrPick = choiceOf('AI filter', [['Off', 0], ['Standard', 1], ['Premium', 2]], () => cfg.nr, (v) => setNoise(v, cfg.nrStrength)),
    nrPickAm = choiceOf('AI filter', [['Off', 0], ['Voice', 1], ['Broadcast', 2]], amKind, (v) => setNoise(cfg.nr, cfg.nrStrength, v)), strengthControl(), nrHint),
  ...(amPart = part('AM sound', choiceOf('Steady volume', [['Off', 0], ['Gentle', 1], ['Strong', 2]], () => cfg.amLevel || 0, (v) => saveAm({ amLevel: v })), warmthControl(), amChart(),
    el('p', { textContent: 'Steady volume evens out fading. Warmth adds fuller bass and a little width. Only what you hear changes.' }))),
  ...part('Receiver', opts('sdrSound', 'SDR sound'), knob('afGain', M.family === 'flex' ? 'SDR volume' : 'AF gain'), ownVolume() && el('p', { id: 'afTip', textContent: 'AF gain is the volume on the radio itself. You hear the radio through this computer, so you can turn it down. RigDeck keeps playing.' }), knob('rfGain', 'RF gain'), knob('agcT', 'AGC level'), pairOf('squelch', 'Squelch', 'sql'),
    opts('preamp', 'Preamp'), opts('att', 'Attenuator'), opts('agc', 'AGC'), opts('ant', 'Antenna', null, (v) => rig('setAntenna', v, S.rxAnt))),
  ...part('Filter', has('pbtIn') && passband(), opts('filter', 'Filter', [['1', 1], ['2', 2], ['3', 3]], (v) => rig('setMode', mode(), v)),
    has('filterWidth') && widthControl(), knob('pbtIn', 'Inner PBT', signed), knob('pbtOut', 'Outer PBT', signed),
    opts('roofing', 'Roofing'), opts('filterShape', 'Shape', [['Sharp', 0], ['Soft', 1]])),
  ...part('Noise and notch', pairOf('nbLevel', 'Blanker', 'nb'), pairOf('nrLevel', 'Reduction', 'nr'), pairOf('notchPos', 'Notch', 'manualNotch'), pairOf('digiSelPos', 'DIGI-SEL', 'digiSel', signed),
    some('Extra', [['autoNotch', 'Auto notch'], ['twinPeak', 'Twin peak']])),
  ...part('RIT', has('ritOffset') && ritControl(), some('Apply to', [['rit', 'Receive'], ['xit', 'Transmit']]))
);
const usb = M.link === 'usb', hint = (t) => el('p', { textContent: t });
$('tab-tx').replaceChildren(
  ...part('', knob('rfPower', 'RF power', ['civ', 'flex'].includes(M.family) ? undefined : watts), knob('micGain', 'Mic gain'), knob('drive', 'Drive'),
    has('tuner') && choice('tuner', 'Tuner', [['Off', 0], ['On', 1]]), opts('txWidth', 'Bandwidth', [['Wide', 0], ['Mid', 1], ['Narrow', 2]])),
  ...part('Sound from this computer', ...txLevels()),
  ...part('Processing', pairOf('compLevel', 'Compressor', 'comp'), pairOf('moniGain', 'Monitor', 'monitor'), pairOf('voxGain', 'VOX', 'vox'), knob('antiVox', 'Anti-VOX')),
  ...part(M.family === 'plain' ? 'Transmitting' : 'Audio from', opts('modOff', 'Voice'), opts('modData1', 'Data mode'), knob('lanModLevel', 'Net level'), knob('usbModLevel', 'USB level'),
    M.family === 'plain' ? hint('Set power, microphone gain and compression on the radio. Keep its ALC near zero, with compression off. With Microphone on, RigDeck sends this computer\'s sound.')
      : M.family === 'yaesu' ? hint('Data sends this computer\'s audio. In plain voice modes the radio uses its own microphone unless its menu says otherwise.')
      : ['kenwood', 'flex'].includes(M.family) ? hint('With Microphone on, the radio sends this computer\'s sound. With it off, the radio sends its own microphone.' + (M.family === 'flex' ? ' SmartSDR or AetherSDR gets its microphone back after every over.' : ''))
        : hint(usb ? 'These change the radio\'s own menu and stay set. USB is this computer or a TCI program. Choose Mic to go back to the microphone on the radio.'
          : 'These change the radio\'s own menu and stay set. Net is this computer or a TCI program. S/P is the digital audio input, and Both is Mic plus ACC. Choose Mic to go back to the microphone on the radio.'))
);
$('fdvLevels').replaceChildren(...txLevels());
buildCw(); paintDsp();
}
function ritControl() {
  const r = el('input', { type: 'range', min: -9999, max: 9999, step: 10 }), out = el('output');
  r.setAttribute('aria-label', 'RIT offset');
  r.oninput = () => { paint(); rig('set', 'ritOffset', +r.value); };
  const paint = () => { out.textContent = (r.value > 0 ? '+' : '') + (r.value / 1000).toFixed(2); r.style.setProperty('--p', (+r.value + 9999) / 199.98 + '%'); };
  r.ondblclick = () => rig('set', 'ritOffset', 0);
  r.title = 'Double-click to clear';
  return track(el('div', { className: 'ctl' }, el('span', { className: 'name', textContent: 'Offset kHz' }), el('div', { className: 'slide' }, r, out)), ['ritOffset'], () => { if (!r.matches(':active')) r.value = S.ritOffset ?? 0; paint(); });
}
// ---------- CW: read, chat and match speed ----------
const wpmNow = () => Math.round(6 + (S.keySpeed ?? 97) / 255 * 42);
const CALL = /^(?:[A-Z0-9]{1,3}\/)?(?:[A-Z]{1,2}|[0-9][A-Z]|[A-Z][0-9])[0-9][A-Z]{1,4}(?:\/[A-Z0-9]{1,4})?$/;
let cwList = [], cwState = 'off', cwBoxes = null, cwHeard = '', cwLast = 0, cwHis = '', cwWho = '';
function buildCw() {
  const log = el('div', { className: 'cwlog', tabIndex: 0 }), now = el('p', { className: 'cwnow' }), list = el('div', { className: 'cwlist' });
  log.setAttribute('role', 'log'); log.setAttribute('aria-label', 'CW conversation');
  const text = el('input', { placeholder: 'Enter sends', maxLength: 300, spellcheck: false, autocomplete: 'off' }), his = el('input', { placeholder: 'Their call', maxLength: 14, spellcheck: false, autocomplete: 'off', className: 'his', value: cwHis });
  text.setAttribute('aria-label', 'CW message'); his.setAttribute('aria-label', 'Their call sign');
  his.oninput = () => { his.value = his.value.toUpperCase(); cwHis = his.value; his.dataset.mine = cwHis ? '1' : ''; };
  const go = el('button', { className: 'solid', textContent: 'Send' }), stop = el('button', { className: 'plain', textContent: 'Stop' });
  const send = () => {
    if (!text.value.trim()) return;
    if (S.rxOnly) return notice(NO_TX);
    if (M.noCw || M.cwNote?.startsWith('This radio has no')) return notice(M.cwNote || 'This radio has no command for typed CW.');
    if (!mode()?.startsWith('CW')) return notice('Switch to CW first.');
    if (has('breakIn') && !S.breakIn) return notice('Turn break-in on below, or the radio only plays the sidetone.');
    rig('sendCw', text.value.trim()); text.value = '';
  };
  go.onclick = send; stop.onclick = () => rig('stopCw');
  text.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); } else if (e.key === 'Escape') rig('stopCw'); };
  // These only fill in the box. Nothing is sent until Enter.
  const ready = (name, make) => el('button', { type: 'button', textContent: name, onclick: () => {
    if (!cfg.call) return notice('Type your call sign in Settings first.');
    if (/\bHIS\b/.test(make) && !cwHis) return notice('Fill in their call sign first, or double-click it in the text.');
    text.value = make.replace(/\bHIS\b/g, cwHis).replace(/\bMY\b/g, cfg.call); text.focus();
  } });
  const auto = el('button', { className: 'key', type: 'button', textContent: 'Auto', title: 'Set my sending speed to match the station I am reading' });
  auto.onclick = async () => { cfg = await R.call('save', { cwAuto: !cfg.cwAuto }); paintAuto(); };
  const paintAuto = () => { auto.classList.toggle('on', cfg.cwAuto); auto.setAttribute('aria-pressed', cfg.cwAuto); };
  const reader = el('input', { type: 'checkbox', checked: cfg.cwRead }); reader.onchange = async () => { cfg = await R.call('save', { cwRead: reader.checked }); paintCw(); };
  const clear = el('button', { className: 'plain left', type: 'button', textContent: 'Clear', onclick: () => { log.replaceChildren(); cwWho = ''; } });
  log.ondblclick = () => { const w = String(getSelection()).trim().toUpperCase(); if (CALL.test(w)) { cwHis = his.value = w; his.dataset.mine = '1'; } };
  cwBoxes = { log, now, list, his, reader };
  $('tab-cw').replaceChildren(
    el('div', { className: 'cwtop' }, now, el('label', { className: 'check' }, reader, el('span', { textContent: 'Decode' })), clear), log,
    el('div', { className: 'cwsend' }, text, go, stop),
    el('div', { className: 'keys cwready' }, ready('CQ', 'CQ CQ CQ DE MY MY K'), ready('Answer', 'HIS DE MY MY K'), ready('Report', 'HIS DE MY TNX UR RST 599 599 BK'), ready('73', 'HIS DE MY TNX QSO 73 TU')),
    el('label', { className: 'grid' }, 'Their call sign', his),
    el('div', { className: 'cwspeed' }, knob('keySpeed', 'Speed', (v) => Math.round(6 + v / 255 * 42) + ' wpm'), auto),
    el('p', { id: 'cwTip' }), list,
    ...part('Keying', opts('breakIn', 'Break-in', [['Off', 0], ['Semi', 1], ['Full', 2]]), knob('breakDelay', 'Delay'), knob('cwPitch', 'Pitch', (v) => Math.round((300 + v / 255 * 600) / 5) * 5 + ' Hz'),
      opts('apf', 'Peak filter', [['Off', 0], ['Wide', 1], ['Mid', 2], ['Narrow', 3]]), knob('apfPos', 'Peak pitch', signed)),
    ...(M.cwNote ? [el('p', { textContent: M.cwNote })] : []));
  paintAuto(); paintCw();
}
// One line for each turn: what was heard, or what was sent.
function cwLine(kind) {
  const { log } = cwBoxes, low = log.scrollHeight - log.scrollTop - log.clientHeight < 30, n = el('div', { className: 'ln ' + kind });
  if (kind === 'rx') n.append(el('span', { className: 'txt' }), el('span', { className: 'draft' })); log.append(n);
  while (log.children.length > 300) log.firstChild.remove();
  if (low) log.scrollTop = log.scrollHeight;
  cwWho = kind; return n;
}
function cwHear(t) {
  const { log, his } = cwBoxes, low = log.scrollHeight - log.scrollTop - log.clientHeight < 30, at = (o) => Date.now() - o.ago * 1000;
  log.querySelectorAll('.draft').forEach((d) => { d.textContent = ''; });
  if (t.start && t.fresh.length && cwLast) { const n = cwLine('mark'); n.textContent = `Now reading ${Math.round(t.f)} Hz`; cwHeard = ''; }
  for (const o of t.fresh) {
    if (cwWho !== 'rx' || at(o) - cwLast > Math.max(3000, 30000 / (t.wpm || 20) * 1.2)) { cwLine('rx'); cwHeard += ' '; }
    const box = log.lastElementChild.querySelector('.txt');
    box.append((o.space && box.textContent ? ' ' : '')); box.append(o.p < 0.75 ? el('i', { textContent: o.c, title: 'Not certain' }) : o.c);
    cwHeard = (cwHeard + (o.space ? ' ' : '') + o.c).slice(-300); cwLast = at(o);
  }
  if (t.draft) { if (cwWho !== 'rx') cwLine('rx'); log.lastElementChild.querySelector('.draft').textContent = t.draft; }
  // Their call sign follows DE. A finished word only, so half a call is never taken.
  const m = [...cwHeard.matchAll(/\bDE ([A-Z0-9/]{3,12}) /g)].map((x) => x[1]).filter((c) => CALL.test(c) && c !== cfg.call).pop();
  if (m && !his.dataset.mine && m !== cwHis) { cwHis = his.value = m; }
  if (low) log.scrollTop = log.scrollHeight;
}
function paintCw() {
  if (!cwBoxes) return;
  const t = cwList.find((x) => x.chosen), { now, list, reader } = cwBoxes; reader.checked = cfg.cwRead;
  now.textContent = !cfg.cwRead ? 'Decoding is off' : D.rade ? 'Paused while RADE is on' : cwState === 'loading' ? 'Starting the decoder…' : cwState !== 'on' ? 'Choose a CW mode to start decoding' : t?.wpm ? `${Math.round(t.wpm)} wpm at ${Math.round(t.f)} Hz` : 'Listening for CW…';
  const others = cwList.filter((x) => !x.chosen && x.tail);
  $('cwTip').textContent = others.length ? 'Also heard. Click one to decode it:' : cwState === 'on' && !onBand() ? 'Every CW signal you can hear is labelled on the spectrum. Click a label to decode that one.' : '';
  list.replaceChildren(...others.map((x) => el('button', { type: 'button', className: 'cwsig', onclick: () => cwPick(x) }, el('span', { textContent: `${Math.round(x.f)} Hz, ${Math.round(x.wpm)} wpm` }), el('b', { textContent: x.tail }))));
  cwTags();
}
const cwPick = (x) => { cwBoxes.his.dataset.mine = ''; cwHis = cwBoxes.his.value = ''; R.call('cwChoose', x.f); };
// Labels on the spectrum, above each signal.
const tags = new Map();
function cwTags() {
  const box = $('cwTags'), w = box.clientWidth, m = mapping(), shown = cwState === 'on' ? cwList.filter((x) => x.tail) : [];
  const rows = [-99, -99, -99], keep = new Set();
  for (const [x, t] of shown.map((t) => [onBand() ? (pan && m ? (m.base + m.dir * t.f - pan.lo) / (pan.hi - pan.lo) * w : -1) : xOf(t.f, w), t]).sort((a, b) => a[0] - b[0])) {
    if (!(x >= 0 && x <= w)) continue;
    let b = tags.get(t.id);
    if (!b) { b = el('button', { type: 'button', className: 'cwtag' }); b.onclick = () => cwPick(b.sig); tags.set(t.id, b); box.append(b); }
    b.sig = t; keep.add(t.id); b.textContent = t.tail.slice(-12); b.title = `${Math.round(t.f)} Hz, ${Math.round(t.wpm)} wpm. Click to read this one.`;
    const left = clamp(x - 50, 2, w - 102), row = rows.findIndex((e) => e <= left); if (row < 0) { b.hidden = true; continue; }
    rows[row] = left + 104; b.hidden = false; b.style.left = left + 'px'; b.style.top = 3 + row * 21 + 'px'; b.classList.toggle('on', t.chosen);
  }
  for (const [id, b] of tags) if (!keep.has(id)) { b.remove(); tags.delete(id); }
}
R.onCw((m) => {
  cwState = m.state; cwList = m.list; if (!cwBoxes) return;
  const t = m.list.find((x) => x.chosen);
  if (t) cwHear(t);
  if (m.moved) { cwBoxes.log.querySelectorAll('.draft').forEach((d) => { d.textContent = ''; }); cwWho = ''; cwHeard = ''; cwLast = 0; if (!cwBoxes.his.dataset.mine) cwHis = cwBoxes.his.value = ''; }
  paintCw();
});
R.onCwSent((text) => { if (cwBoxes) cwLine('tx').textContent = text; });
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => {
  document.querySelectorAll('[data-tab]').forEach((x) => { x.setAttribute('aria-selected', x === b); $('tab-' + x.dataset.tab).hidden = x !== b; });
  if (b.dataset.tab === 'fdv') mapFor(true); else if (!D.rade) mapFor(false);
  showStations(); R.call('cwPage', !$('tab-cw').hidden);
  drawAll();
}; });

// ---------- frequency ----------
function digits(box, v) {
  const places = [...(M.fmax >= 1e9 ? [1e9] : []), ...(M.fmax >= 1e8 ? [1e8] : []), 1e7, 1e6, 0, 1e5, 1e4, 1e3, 0, 100, 10, 1];
  const spans = places.map((p) => { const s = el('span', { className: p ? '' : 'dot', textContent: p ? '0' : '.' }); s.dataset.p = p; return s; });
  box.replaceChildren(...spans);
  box.classList.toggle('long', M.fmax >= 1e8);
  const name = () => (v === 'main' ? S.vfo : other());
  box.onwheel = (e) => { e.preventDefault(); const p = +e.target.dataset?.p; if (p) nudge(p * wheel(e, 1), name()); };
  box.onclick = (e) => { if (v === 'main') openEntry(); else rig('selectVfo', name()); };
  box.title = v === 'main' ? 'Scroll over a digit to tune. Click to type a frequency.' : 'Scroll over a digit to tune. Click to use this VFO.';
  return () => {
    const f = freq(name()) ?? 0;
    let lead = true;
    spans.forEach((s) => { const p = +s.dataset.p; if (!p) { s.classList.toggle('lead', lead); return; } const d = Math.floor(f / p) % 10; if (d || p === 1e6) lead = false; s.textContent = d; s.classList.toggle('lead', lead); });
  };
}
// A mouse click of the wheel is always one step, however fast the computer says it turned. A trackpad
// slides, so its movement is added up; over a digit (most = 1) it counts every number in turn.
const onMac = navigator.platform.startsWith('Mac');
let wheelSum = 0, wheelAt = 0, wheelOn = null, stepAt = 0;
function wheel(e, most = 20) {
  if (!e.deltaY) return 0;
  const way = -Math.sign(e.deltaY), now = e.timeStamp, wd = Math.abs(e.wheelDeltaY);
  // macOS gives whole numbers only for a trackpad; Windows gives a mouse 120 for each click.
  if (e.deltaMode || (onMac ? !Number.isInteger(e.deltaY) : wd >= 120 && wd % 120 === 0)) { wheelSum = 0; return way; }
  if (now - wheelAt > 250 || e.target !== wheelOn || wheelSum * e.deltaY < 0) wheelSum = 0;
  wheelAt = now; wheelOn = e.target; wheelSum += e.deltaY;
  const n = Math.min(most, Math.trunc(Math.abs(wheelSum) / 30));
  if (!n) return 0;
  if (most === 1) { wheelSum = 0; if (now - stepAt < 35) return 0; stepAt = now; } else wheelSum += way * n * 30;
  return way * n;
}
// While tuning here, an older frequency coming back from the radio must not move the dial back.
const tuning = {};
function keepMine(k) {
  clearTimeout(tuning[k]?.timer);
  tuning[k] = { timer: setTimeout(() => { const { late } = tuning[k]; delete tuning[k]; if (late !== undefined && late !== S[k]) { S[k] = late; dirty.add(k); queueDraw(); } }, 300) };
}
function endTuning() { for (const k in tuning) { clearTimeout(tuning[k].timer); delete tuning[k]; } }
function nudge(hz, v = S.vfo) {
  if (!hz || !online() || S.dialLock || !freq(v)) return;
  const f = clamp(freq(v) + hz, M.fmin, M.fmax);
  S['freq' + v] = f;
  rig('setFreq', f, v); keepMine('freq' + v);
  dirty.add('freq' + v); queueDraw();
}
let drawMain, drawSub;
const vkeys = ['vfo', 'freqA', 'freqB', 'modeA', 'modeB', 'split', 'ptt', 'data', 'filter', 'dialLock'];
track($('digA'), vkeys, () => {
  drawMain(); drawSub();
  const tag = (v, isMain) => {
    const t = [el('b', { textContent: 'VFO ' + v }), el('span', { textContent: (mode(v) || '') + (isMain && S.data ? ' data' : '') })];
    if (isMain && S.dialLock) t.push(el('span', { textContent: 'Locked' }));
    if (S.ptt ? isMain !== !!S.split : S.split && !isMain) t.push(el('em', { textContent: 'TX' }));
    return t;
  };
  $('tagA').replaceChildren(...tag(S.vfo || 'A', true)); $('tagB').replaceChildren(...tag(other(), false));
  document.querySelector('.vfo.main').classList.toggle('hot', !S.split); document.querySelector('.vfo.sub').classList.toggle('hot', !!S.split);
  $('split').classList.toggle('on', !!S.split);
});
document.querySelector('.vfobtns').onclick = (e) => { const a = e.target.dataset.act; if (a === 'swap') rig('swapVfos'); if (a === 'equal') rig('equalVfos'); if (a === 'split') rig('set', 'split', !S.split); };
function openEntry(first = '') { if (!online()) return; const i = $('entryHz'); i.value = first || (freq() / 1e6).toFixed(6).replace(/0{1,3}$/, ''); $('entry').showModal(); if (!first) i.select(); }
$('entry').onclose = () => {
  if ($('entry').returnValue === 'x') return;
  const n = parseFloat($('entryHz').value.replace(',', '.'));
  if (!Number.isFinite(n)) return;
  const top = M.fmax / 1e6 + 1, hz = Math.round(n < top ? n * 1e6 : n < top * 1000 ? n * 1e3 : n);   // MHz, kHz or Hz
  if (hz < M.fmin || hz > M.fmax) return notice(`The ${M.name} tunes from ${M.fmin / 1e6} to ${M.fmax / 1e6} MHz.`);
  rig('setFreq', hz, S.vfo);
};
$('entry').addEventListener('cancel', () => { $('entry').returnValue = 'x'; });
$('entry').querySelector('form').onsubmit = () => { $('entry').returnValue = ''; };

// ---------- bands and modes ----------
function buildKeys() {
const bandBtns = M.bands.map(({ id, name, lo, hi }) => { const b = el('button', { textContent: name }); b.onclick = () => rig('selectBand', id); return [b, lo, hi]; });
$('bands').replaceChildren(...bandBtns.map((x) => x[0]));
track($('bands'), ['freqA', 'freqB', 'vfo'], () => bandBtns.forEach(([b, lo, hi]) => b.classList.toggle('on', freq() >= lo && freq() <= hi)));
const modeBtns = M.modes.map((m) => { const b = el('button', { textContent: m }); b.onclick = () => rig('setMode', m, S.filter || 1); return [b, m]; });
const dataBtn = el('button', { textContent: 'Data' }); dataBtn.onclick = () => rig('setData', S.data ? 0 : 1);
const lockBtn = el('button', { textContent: 'Lock' }); lockBtn.onclick = () => rig('set', 'dialLock', !S.dialLock);
lockBtn.hidden = !has('dialLock'); $('tune').hidden = !has('tuner'); dataBtn.hidden = document.querySelector('.vfobtns [data-act=split]').hidden = M.family === 'plain';
$('modes').replaceChildren(...modeBtns.map((x) => x[0]), dataBtn, lockBtn);
track($('modes'), ['modeA', 'modeB', 'vfo', 'data', 'dialLock'], () => { modeBtns.forEach(([b, m]) => b.classList.toggle('on', mode() === m)); dataBtn.classList.toggle('on', !!S.data); dataBtn.disabled = !['LSB', 'USB', 'AM', 'FM'].includes(mode()); lockBtn.classList.toggle('on', !!S.dialLock); });
}

// ---------- meters (each radio brings its own scales) ----------
const cal = (t, x) => { const c = M.cal[t]; for (let i = 1; i < c.length; i++) if (x <= c[i][0] || i === c.length - 1) { const [a, b] = c[i - 1], [d, e] = c[i]; return b + (x - a) * (e - b) / (d - a); } };
const raw = (t, v) => { const c = M.cal[t]; for (let i = 1; i < c.length; i++) if (v <= c[i][1] || i === c.length - 1) { const [a, b] = c[i - 1], [d, e] = c[i]; return a + (v - b) * (d - a) / (e - b); } };
const full = (t) => M.cal[t].at(-1)[0];
function scale() {
  const svg = $('scale'), w = svg.clientWidth, tx = S.ptt;
  const marks = tx ? M.poTicks.map((v, i) => [raw('po', v) / full('po'), v + (i === M.poTicks.length - 1 ? ' W' : ''), v > M.watts])
    : [...[1, 3, 5, 7, 9].map((n) => [raw('s', (n - 9) * 6) / full('s'), n === 1 ? 'S1' : String(n), false]), ...[20, 40, 60].map((d) => [raw('s', d) / full('s'), '+' + d, true])];
  const minor = tx ? M.poTicks.slice(2).map((v, i) => (v + M.poTicks[i + 1]) / 2) : [2, 4, 6, 8].map((n) => (n - 9) * 6).concat([10, 30, 50]);
  const ns = 'http://www.w3.org/2000/svg', out = [];
  const add = (t, a, text) => { const n = document.createElementNS(ns, t); for (const k in a) n.setAttribute(k, a[k]); if (text) n.textContent = text; out.push(n); };
  for (const v of minor) { const x = raw(tx ? 'po' : 's', v) / full(tx ? 'po' : 's') * w; add('line', { x1: x, x2: x, y1: 16, y2: 20 }); }
  for (const [p, t, over] of marks) { const x = p * w; add('line', { x1: x, x2: x, y1: 13, y2: 20, class: over ? 'over' : '' }); add('text', { x, y: 9, 'text-anchor': p > 0.97 ? 'end' : p < 0.02 ? 'start' : 'middle', class: over ? 'over' : '' }, t); }
  svg.replaceChildren(...out);
}
track($('scale'), ['ptt'], scale);
let peak = 0, peakAt = 0;
// A radio tuned by hand has no meter to show, so the place is used to say what to set on it.
track($('byHand'), ['freqA', 'freqB', 'modeA', 'modeB', 'vfo', 'link'], () => {
  const on = online() && M.family === 'plain'; $('byHand').hidden = !on; document.body.classList.toggle('handtuned', on);
  if (on && freq()) $('byHand').replaceChildren('Set your radio to ', el('b', { textContent: `${(freq() / 1e6).toFixed(freq() % 1000 ? 4 : 3)} MHz ${mode()}` }), '. RigDeck cannot tune it for you.');
});
track($('meterText'), ['sMeter', 'poMeter', 'ptt'], () => {
  const tx = S.ptt, p = clamp((tx ? S.poMeter : S.sMeter) / full(tx ? 'po' : 's') || 0, 0, 1);
  if (p > peak || performance.now() - peakAt > 1200) { peak = p; peakAt = performance.now(); }
  $('barFill').style.transform = `scaleX(${p})`; $('barPeak').style.left = `calc(${peak * 100}% - 2px)`;
  if (tx) $('meterText').textContent = cal('po', S.poMeter ?? 0).toFixed(M.watts <= 10 ? 1 : 0) + ' W';
  else { const db = cal('s', S.sMeter ?? 0); $('meterText').textContent = db > 0.5 ? 'S9+' + Math.round(db) : 'S' + clamp(Math.round(9 + db / 6), 0, 9); }
});
// Small gauges. `at` turns a raw reading into 0..1 along the bar, `ticks` are
// [position, label], `red` is where the bar enters the part to stay out of.
let gaugeTimers = [];
function buildGauges() {
gaugeTimers.forEach(clearInterval); gaugeTimers = []; $('gauges').replaceChildren();
const gauges = M.gauges.map((g) => {
  const top = raw(g.cal, g.to);
  const place = (v) => (g.lin ? (v - g.from) / (g.to - g.from) : raw(g.cal, v) / top);
  return { ...g, at: (r) => (g.lin ? place(cal(g.cal, r)) : r / top), text: (r) => cal(g.cal, r).toFixed(g.dp || 0) + g.unit, ticks: g.ticks.map((v) => [place(v), String(v)]), red: g.red === undefined ? 0 : place(g.red) };
});
for (const g of gauges) {
  const out = el('output'), fill = el('i'), mark = el('b'), track_ = el('div', { className: 'track' }, fill, mark);
  const scale_ = el('div', { className: 'ticks' }, ...g.ticks.map(([p, t]) => { const s = el('span', { textContent: t }); s.style.left = p * 100 + '%'; if (p === 0) s.className = 'lo'; if (p === 1) s.className = 'hi'; return s; }));
  if (g.red) track_.style.setProperty('--red', g.red * 100 + '%'); else track_.classList.add('plainbar');
  if (g.needle) track_.classList.add('needle');
  const box = el('div', { className: 'gauge' }, el('div', { className: 'gtop' }, el('span', { textContent: g.name }), out), track_, scale_);
  $('gauges').append(box);
  let top = 0, topAt = 0;
  const draw = () => {
    // The radio answers 0 V until its transmitter is running.
    const live = (g.rx ? online() : !!S.ptt) && S[g.key] !== undefined && !(g.needle && !S[g.key]), v = live ? S[g.key] : 0;
    const p = live ? clamp(g.at(v), 0, 1) : 0;
    if (p >= top || !live || performance.now() - topAt > 1500) { top = p; topAt = performance.now(); }
    out.textContent = live ? g.text(v) : '–';
    box.classList.toggle('idle', !live);
    box.classList.toggle('hot', !!g.red && p > g.red);
    fill.style.clipPath = `inset(0 ${100 - p * 100}% 0 0)`;
    mark.hidden = !live || !(g.needle || g.hold);
    mark.style.left = `calc(${(g.needle ? p : top) * 100}% - ${g.needle ? 1.5 : 2}px)`;
  };
  track(box, ['ptt', 'link', g.key], draw);
  if (g.hold) gaugeTimers.push(setInterval(() => { if (S.ptt) draw(); }, 500));   // lets a held peak fall when the reading is steady
}
}

// ---------- spectrum and waterfall of what the receiver hears ----------
const N = 4096;
let hist = new Float32Array(N), avg = new Float32Array(N / 2).fill(-110), rate = 16000, span = 4000, fresh = 0; const levels = new Levels();
const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const rev = Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 0; b < 12; b++) r |= ((i >> b) & 1) << (11 - b); return r; });
const cosT = Float32Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), sinT = Float32Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N));
function fft() {
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let i = 0; i < N; i++) re[rev[i]] = hist[i] * win[i];
  for (let s = 2; s <= N; s <<= 1) for (let i = 0, h = s >> 1, st = N / s; i < N; i += s) for (let j = 0; j < h; j++) {
    const a = i + j, b = a + h, c = cosT[j * st], d = sinT[j * st], x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c;
    re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
  }
  const out = new Float32Array(N / 2);
  for (let i = 0; i < N / 2; i++) out[i] = 10 * Math.log10((re[i] * re[i] + im[i] * im[i]) / (N * N / 16) + 1e-13);
  return out;
}
const STOPS = [[0, 15, 16, 17], [.22, 24, 42, 47], [.48, 58, 112, 111], [.74, 161, 201, 176], [1, 250, 246, 226]];
const LUT = Array.from({ length: 256 }, (_, i) => { const t = i / 255; let k = 1; while (STOPS[k][0] < t) k++; const [a, b] = [STOPS[k - 1], STOPS[k]], u = (t - a[0]) / (b[0] - a[0]); return [1, 2, 3].map((c) => a[c] + (b[c] - a[c]) * u); });
function fit(c) { const d = devicePixelRatio, w = c.clientWidth, h = c.clientHeight, W = Math.round(w * d), H = Math.round(h * d); const g = c.getContext('2d'); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } g.setTransform(d, 0, 0, d, 0, 0); return [g, w, h]; }

// Where audio sits on the band: f = base + dir * audio. null when one audio
// frequency doesn't map to one radio frequency (AM, FM) or we can't be sure.
function mapping() {
  const m = mode(), f = freq();
  if (!f) return null;
  if (m === 'USB') return { base: f, dir: 1 };
  if (m === 'LSB') return { base: f, dir: -1 };
  if ((m === 'CW' || m === 'CW-R') && S.cwSide !== undefined) { const dir = (S.cwSide === 1) === (m === 'CW') ? 1 : -1, pitch = 300 + (S.cwPitch ?? 128) / 255 * 600; return { base: f - dir * pitch, dir, pitch }; }
  return null;
}
// The band itself, on radios that send their scope; otherwise what the receiver hears.
let pan = null, wantBand = true;
const onBand = () => !!M.scope && wantBand;
const limit = () => Math.min(span, rate / 2);
const flip = () => mapping()?.dir === -1;
const xOf = (af, w) => (flip() ? 1 - af / limit() : af / limit()) * w;
const afOf = (x, w) => (flip() ? 1 - x / w : x / w) * limit();
let seen = null;
// Slide old lines with the dial so a signal keeps its place on the frequency axis.
function follow() {
  const c = $('fall'), g = c.getContext('2d'), m = mapping(), now = onBand() ? pan && { base: pan.lo, dir: 1, span: pan.hi - pan.lo } : m && { ...m, span: limit() };
  if (seen && now && now.dir === seen.dir && now.span === seen.span) {
    const dx = Math.round((seen.base - now.base) / now.span * c.width);
    if (dx) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (Math.abs(dx) < c.width) { g.globalCompositeOperation = 'copy'; g.drawImage(c, dx, 0); g.globalCompositeOperation = 'source-over'; }
      else g.clearRect(0, 0, c.width, c.height);
      seen = now;
    }
    return;
  }
  if (JSON.stringify(seen) !== JSON.stringify(now)) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); }
  seen = now;
}
// `level(x0, x1, w)` is how strong the picture is between two columns, 0..1.
const strongest = (line, a, b) => { let m = -200; for (let i = Math.max(0, Math.floor(Math.min(a, b))); i <= Math.max(a, b) && i < line.length; i++) m = Math.max(m, line[i]); return m; };
const audioAt = (line, low, range) => (x, w) => { const bins = line.length / (rate / 2); return (strongest(line, afOf(x, w) * bins, afOf(x + 1, w) * bins) - low) / range; };
const bandAt = (line, max) => (x, w) => strongest(line, x / w * line.length, (x + 1) / w * line.length - 1e-6) / max;
// Where the frequency lines go on the graph, and what each one says.
function lines(w) {
  if (!onBand()) return marks().map((af) => [xOf(af, w), kHz(af, af % 1000 ? 1 : 0)]);
  if (!pan) return [];
  const wide = pan.hi - pan.lo, n = [1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5].find((x) => wide / x <= 12) || 5e5, out = [];
  for (let f = Math.ceil(pan.lo / n) * n; f <= pan.hi; f += n) out.push([(f - pan.lo) / wide * w, kHz(f, 0)]);
  return out;
}
function drawScope(level) {
  const [g, w, h] = fit($('spec')); if (!w) return;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#232627'; g.lineWidth = 1; g.beginPath();
  for (let d = 10; d < 62; d += 10) { const y = Math.round(h * d / 62) + .5; g.moveTo(0, y); g.lineTo(w, y); }
  const grid = lines(w);
  for (const [f] of grid) { const x = Math.round(f) + .5; if (x > 1 && x < w - 1) { g.moveTo(x, 0); g.lineTo(x, h); } }
  g.stroke();
  g.beginPath();
  for (let x = 0; x < w; x++) { const y = h - 3 - clamp(level(x, w), 0, 1) * (h - 8); x ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.strokeStyle = '#ebe9e2'; g.lineWidth = 1.25; g.stroke();
  g.lineTo(w, h); g.lineTo(0, h); g.fillStyle = '#93c9ba26'; g.fill();
  const at = onBand() ? pan && (freq() - pan.lo) / (pan.hi - pan.lo) * w : mapping()?.pitch && xOf(mapping().pitch, w);
  if (at > 0 && at < w) { const x = Math.round(at) + .5; g.strokeStyle = '#93c9ba'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  // The CW call signs use the same place; the numbers are below the waterfall too.
  if ($('cwTags').childElementCount) return;
  g.font = '600 11px ' + getComputedStyle(document.body).fontFamily;
  let end = 0;
  for (const [f, t] of grid.sort((a, b) => a[0] - b[0])) {
    const wide = g.measureText(t).width, x = f + 5 + wide > w - 2 ? f - 5 - wide : f + 5; if (x < end) continue;
    end = x + wide + 6;
    g.fillStyle = '#101112cc'; g.fillRect(x - 3, 2, wide + 6, 15); g.fillStyle = '#d3d1ca'; g.fillText(t, x, 13);
  }
}
function drawFall(level) {
  const c = $('fall'), [g] = fit(c), W = c.width, H = c.height; if (!W || !H) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  const step = Math.max(1, Math.round(devicePixelRatio));
  g.drawImage(c, 0, step);
  const img = g.createImageData(W, step);
  for (let x = 0; x < W; x++) {
    const q = LUT[clamp(Math.round(level(x, W) * 255), 0, 255)];
    for (let y = 0; y < step; y++) { const o = (y * W + x) * 4; img.data[o] = q[0]; img.data[o + 1] = q[1]; img.data[o + 2] = q[2]; img.data[o + 3] = 255; }
  }
  g.putImageData(img, 0, 0);
}
// Audio frequencies to mark, 0 and the far edge included.
const marks = () => { const n = limit() > 2000 ? 1000 : 500, out = []; for (let f = 0; f <= limit(); f += n) out.push(f); return out; };
const kHz = (f, places) => (f / 1000).toFixed(places) + ' kHz';
function drawAxis() {
  const [g, w, h] = fit($('axis')); if (!w) return;
  g.clearRect(0, 0, w, h); g.fillStyle = '#8b8d89'; g.font = '11px ' + getComputedStyle(document.body).fontFamily; g.textAlign = 'center';
  if (onBand()) {
    if (!pan) return;
    for (const [x, t] of lines(w)) tickAt(x, t);
    return;
  }
  const m = mapping(), n = limit() > 4000 ? 2000 : limit() > 2000 ? 500 : 250;
  // Below: where that is on the band. Above, brighter: the audio you hear.
  if (m) { const lo = Math.min(m.base, m.base + m.dir * limit()); for (let f = Math.ceil(lo / n) * n; f <= lo + limit(); f += n) { const x = (f - lo) / limit() * w; if (x > 40 && x < w - 40) g.fillText(kHz(f, n === 250 ? 2 : n < 1000 ? 1 : 0), x, 32); } }
  g.fillStyle = '#ebe9e2'; g.font = '600 12px ' + getComputedStyle(document.body).fontFamily;
  for (const af of marks()) {
    const x = xOf(af, w), left = x < 30, right = x > w - 30;
    g.fillRect(clamp(Math.round(x), 0, w - 1), 0, 1, 5);
    g.textAlign = left ? 'left' : right ? 'right' : 'center';
    g.fillText(kHz(af, af % 1000 ? 1 : 0), left ? x + 6 : right ? x - 6 : x, 16);
  }
  function tickAt(x, t) { g.fillRect(Math.round(x), 0, 1, 4); if (x > 34 && x < w - 34) g.fillText(t, x, 16); }
}
track($('axis'), ['freqA', 'freqB', 'modeA', 'modeB', 'vfo', 'cwSide', 'cwPitch'], () => { drawAxis(); follow(); document.querySelector('.scope').classList.toggle('tunable', onBand() || !!mapping()); });
for (const c of [$('spec'), $('fall')]) {
  c.addEventListener('wheel', (e) => { e.preventDefault(); nudge(wheel(e) * cfg.step); }, { passive: false });
  c.onmousemove = (e) => { const r = c.getBoundingClientRect(); if (onBand()) { $('cursor').textContent = pan ? ((pan.lo + (pan.hi - pan.lo) * (e.clientX - r.left) / r.width) / 1e3).toFixed(2) + ' kHz' : ''; return; } const af = afOf(e.clientX - r.left, r.width), m = mapping(); $('cursor').textContent = `Audio ${kHz(af, 2)}${m ? `, on the band ${kHz(m.base + m.dir * af, 2)}` : ''}`; };
  c.onmouseleave = () => { $('cursor').textContent = ''; };
  c.onclick = (e) => {
    if (S.dialLock) return;
    if (onBand()) { if (!pan) return; const b = c.getBoundingClientRect(), f = pan.lo + (pan.hi - pan.lo) * (e.clientX - b.left) / b.width, st = Math.max(10, Math.min(cfg.step, 1000)); return void rig('setFreq', Math.round(f / st) * st, S.vfo); }
    const m = mapping(); if (!m) return;
    const r = c.getBoundingClientRect(), f = m.base + m.dir * afOf(e.clientX - r.left, r.width);
    rig('setFreq', Math.round(f / 10) * 10, S.vfo);   // CW lands on the pitch; SSB puts the carrier there
  };
}
function pick(box, opts, get, set) { const bs = opts.map(([t, v]) => { const b = el('button', { textContent: t }); b.onclick = () => { set(v); paint(); }; return [b, v]; }); const paint = () => bs.forEach(([b, v]) => b.classList.toggle('on', get() === v)); box.replaceChildren(...bs.map((x) => x[0])); return paint; }
const paintSteps = pick($('steps'), [['10 Hz', 10], ['100 Hz', 100], ['1 kHz', 1000], ['5 kHz', 5000]], () => cfg.step, (v) => { cfg.step = v; R.call('save', { step: v }); });
const restart = () => { seen = null; const c = $('fall'), g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); $('spec').getContext('2d').clearRect(0, 0, 1e5, 1e5); drawAxis(); follow(); };
let half = 25000;
// SmartSDR shares its band picture in these widths.
const bandSpans = () => (M.family === 'flex' ? [5000, 24000, 48000, 96000] : [5000, 25000, 100000, 250000]);
function buildScope() {
  document.querySelector('.scope').classList.toggle('heard', !onBand());
  $('axis').title = onBand() ? 'Radio frequency, in kHz' : 'Top: the audio you hear, in kHz. Below it: where that is on the band.';
  $('views').hidden = !M.scope; $('scopeTitle').hidden = !!M.scope;
  document.querySelector('.scope').classList.toggle('tunable', onBand() || !!mapping());
  if (M.scope) pick($('views'), [['Band', true], ['Audio', false]], () => wantBand, (v) => { wantBand = v; buildScope(); restart(); })();
  if (onBand()) pick($('spans'), bandSpans().map((x) => [`±${x / 1000} k`, x]), () => half, (v) => { half = v; rig('setScopeSpan', v); })();
  else pick($('spans'), [['2 kHz', 2000], ['4 kHz', 4000], ['8 kHz', 8000]], () => span, (v) => { span = v; drawAxis(); seen = null; follow(); })();
}
R.onScope(({ lo, hi, max, data }) => {
  if (!M?.scope || !online() || hi <= lo) return;
  const moved = !pan || pan.lo !== lo || pan.hi !== hi;
  pan = { lo, hi };
  if (!onBand() || document.hidden) return;
  if (moved) { const near = bandSpans().find((x) => Math.abs((hi - lo) / 2 - x) < 1); if (near && near !== half) { half = near; buildScope(); } follow(); drawAxis(); }
  drawScope(bandAt(data, max)); drawFall(bandAt(data, max * 0.75));
});

R.onAudio((b) => {
  const n = b.byteLength >> 1, dv = new DataView(b.buffer, b.byteOffset, b.byteLength), f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = dv.getInt16(i * 2, true) / 32768;
  if (S.rxRate) rate = S.rxRate;
  hist.copyWithin(0, n); hist.set(f, N - n); fresh += n;
  if (!D.on) player?.port.postMessage(f);
  if (fresh < rate / 20) return;
  fresh = 0;
  // A radio that tells its filter is measured inside it; for the rest, the levels find where the sound is.
  const line = fft(), known = S.passHi > 0, to = Math.min(limit(), known ? S.passHi : 1e9), from = known ? S.passLo : 0, edge = known ? (to - from) * 0.1 : 0, bin = (f) => Math.floor(f / rate * N);
  if (!S.ptt && hist[0]) levels.update(line, Math.max(known ? 4 : 16, bin(from + edge)), bin(to - edge), { known, wide: !!D.rade, least: /^(CW|RTTY|PSK)/.test(mode() || '') ? bin(250) : 0 });
  for (let i = 0; i < avg.length; i++) avg[i] += (line[i] - avg[i]) * (line[i] > avg[i] ? 0.6 : 0.25);
  if (!document.hidden && !onBand()) { drawScope(audioAt(avg, levels.noise - 8, 62)); drawFall(audioAt(line, levels.low, levels.range)); }
});

// With RADE or the AI filter on, this is what you hear; the spectrum still shows the plain signal.
R.onVoice((f) => { if (D.on) player?.port.postMessage(f); });

// ---------- sound ----------
let out, player, gain, mic, retries = 0;
async function openSpeaker() {
  if (out?.sampleRate === S.rxRate) return;
  await out?.close();
  out = new AudioContext({ sampleRate: S.rxRate, latencyHint: 'interactive' });
  await out.audioWorklet.addModule('worklets.js');
  player = new AudioWorkletNode(out, 'player', { numberOfInputs: 0, outputChannelCount: [2] });
  gain = new GainNode(out, { gain: cfg.volume ** 2 });
  player.connect(gain).connect(out.destination);
  player.port.onmessage = ({ data }) => drawAm(data); amPush();
  if (D.rade) player.port.postMessage({ lead: D.rade === 1 ? 0.2 : 0.12 });
  if (cfg.speaker) await out.setSinkId(cfg.speaker).catch(() => notice('That speaker is gone, so using the default one.'));
  const mine = out;
  // Devices come and go; reopen a few times before troubling the operator.
  mine.onerror = () => {
    if (out !== mine || !online()) return;
    out = player = null;
    mine.close().catch(() => {});
    if (retries++ < 4) setTimeout(() => { if (online() && !out) openSpeaker().catch(() => {}); }, 800);
    else notice('The speaker stopped working. Choose another in Settings.');
  };
  mine.resume();
}
async function closeSpeaker() { const o = out; out = player = null; await o?.close(); }
// One at a time, or two quick presses would open the microphone twice.
let micJob = Promise.resolve();
const openMic = () => (micJob = micJob.then(openMicNow, openMicNow));
async function openMicNow() {
  // RADE and recordings want the full voice; a plain transmission only needs what the radio takes.
  const want16 = !!D.rade || T.source === 'mic' || recMic, hz = want16 ? 16000 : S.txRate || 16000;
  if (mic?.hz === hz) return true;
  closeMic();
  if (!await R.call('micAccess')) { notice('This computer is blocking the microphone. Allow it in your system privacy settings.'); return false; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: cfg.mic ? { exact: cfg.mic } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    const ctx = new AudioContext({ sampleRate: hz });
    await ctx.audioWorklet.addModule('worklets.js');
    const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }) => { if ((S.ptt && S.pttOwner === 'app') || (T.on && T.source === 'mic')) R.mic(data); };
    ctx.createMediaStreamSource(stream).connect(node);
    mic = { stream, ctx, hz };
    return true;
  } catch { notice('Could not open the microphone. Choose one in Settings.'); return false; }
}
// A USB radio is also a sound card: listen to one side, speak into the other.
let ear, mouth;
const raw1 = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
async function openRadioSound() {
  await closeRadioSound();
  if (M.link !== 'usb' || S.simulated || !online()) return;
  const r = cfg.rigs[M.id] || {}, mine = S.epoch, gone = () => S.epoch !== mine || !online();
  if (r.from) {
    if (!await R.call('micAccess')) return notice('This computer is blocking sound input, so the radio can\'t be heard. Allow the microphone for RigDeck in your system privacy settings.');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: r.from }, ...raw1 } });
      const ctx = new AudioContext({ sampleRate: S.rxRate });
      await ctx.audioWorklet.addModule('worklets.js');
      const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
      node.port.onmessage = ({ data }) => R.heard(data);
      ctx.createMediaStreamSource(stream).connect(node);
      stream.getAudioTracks()[0].onended = () => { if (!gone()) notice('The radio\'s sound device stopped. Check the cable, then connect again.'); };
      ear = { stream, ctx };
      if (gone()) return closeRadioSound();
    } catch { if (!gone()) notice('Could not open the sound from the radio. Choose its sound device on the connection page.'); }
  } else notice('Connected without sound. Choose the radio\'s sound devices on the connection page to hear it.');
  if (r.to && !gone()) {
    try {
      const ctx = new AudioContext({ sampleRate: S.txRate, latencyHint: 'interactive' });
      // Point it at the radio before any sound can reach the default speaker.
      await ctx.setSinkId(r.to);
      await ctx.audioWorklet.addModule('worklets.js');
      const node = new AudioWorkletNode(ctx, 'player', { numberOfInputs: 0, outputChannelCount: [2] });
      node.connect(ctx.destination);
      mouth = { ctx, node };
      if (gone()) return closeRadioSound();
      ctx.resume();
    } catch { if (!gone()) notice('Could not open the sound to the radio, so it would transmit silence. Choose its sound device on the connection page.'); }
  }
}
async function closeRadioSound() { const e = ear, m = mouth; ear = mouth = null; e?.stream.getTracks().forEach((t) => t.stop()); await Promise.allSettled([e?.ctx.close(), m?.ctx.close()]); }
R.onTxAudio((b) => {
  if (!mouth) return;
  const n = b.byteLength >> 1, dv = new DataView(b.buffer, b.byteOffset, b.byteLength), f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = dv.getInt16(i * 2, true) / 32768;
  mouth.node.port.postMessage(f);
});
function closeMic() { mic?.stream.getTracks().forEach((t) => t.stop()); mic?.ctx.close(); mic = null; }

// ---------- transmit ----------
let want = false, turn = 0, keying = false;
const voice = () => ['LSB', 'USB', 'AM', 'FM'].includes(mode());
const NO_TX = 'This radio is set to receive only. To transmit, disconnect, choose Edit, and uncheck "Receive only".';
async function key(on) {
  if (!online()) return;
  if (on && S.rxOnly) return notice(NO_TX);
  want = on; const mine = ++turn;
  if (!on) { keying = false; await R.call('ptt', false); if (mine === turn && T.source !== 'mic') closeMic(); return; }
  keying = true;
  if (listening) stopListening();
  const useMic = cfg.useMic && voice();
  // No microphone, no carrier: openMic has already said why.
  if (useMic && !await openMic()) { if (mine === turn) want = keying = false; return; }
  if (mine !== turn) { if (!want) closeMic(); return; }
  const ok = await R.call('ptt', true, useMic);
  if (mine !== turn) return;
  keying = false; if (!ok) { want = false; if (T.source !== 'mic') closeMic(); }
}
$('ptt').onclick = () => key(!S.ptt);
$('tune').onclick = () => rig('set', 'tuner', 2);
// How long it has been tuning, then for a few seconds how it went, on radios that say so.
let tuneFrom = 0, tuneTick = null;
function paintTune() {
  const on = S.tuner === 2, b = $('tune'), left = S.tuned ? S.tuned.at + 6000 - Date.now() : 0;
  if (!on) tuneFrom = 0; else tuneFrom ||= Date.now();
  const s = on ? Math.floor((Date.now() - tuneFrom) / 1000) : 0, swr = !on && left > 0 && S.tuned.swr ? cal('swr', S.tuned.swr) : 0;
  b.textContent = on ? (s ? `Tuning ${s} s` : 'Tuning') : swr ? `${swr < 3 ? 'Tuned, ' : ''}SWR ${swr.toFixed(1)}` : left > 0 ? 'Tuning finished' : 'Tune antenna';
  b.classList.toggle('on', on);
  clearTimeout(tuneTick); tuneTick = on ? setTimeout(paintTune, 250) : left > 0 ? setTimeout(paintTune, left + 20) : null;
}
track($('ptt'), ['ptt', 'rxOnly', 'pttOwner', 'tuner', 'tuned', 'modeA', 'modeB', 'vfo'], () => {
  document.body.classList.toggle('tx', !!S.ptt);
  $('ptt').textContent = S.ptt ? 'Stop transmitting' : S.rxOnly ? 'Receive only' : 'Transmit';
  $('ptt').disabled = $('tune').disabled = !!S.rxOnly && !S.ptt; $('ptt').title = $('tune').title = S.rxOnly ? NO_TX : '';
  paintTune();
  $('micOn').disabled = !voice();
  if (!S.ptt && mic && !want && !recMic && !(T.on && T.source === 'mic')) closeMic();
  $('onAir').setAttribute('aria-label', S.ptt ? 'On the air' : 'Receiving');
  if (S.ptt) stopListening(); paintRecs();
  if (!S.ptt && S.pttOwner !== 'app' && !keying) want = false;
});
$('micOn').onclick = async () => { cfg.useMic = !cfg.useMic; paintCfg(); paintDsp(); await R.call('save', { useMic: cfg.useMic }); };
$('catTx').onchange = (e) => R.call('save', { catTx: e.target.checked }).then((c) => { cfg = c; });
$('tciTx').onchange = (e) => R.call('save', { tciTx: e.target.checked }).then((c) => { cfg = c; });
$('volume').oninput = (e) => { cfg.volume = +e.target.value; if (gain && !listening) gain.gain.value = cfg.volume ** 2; if (listening?.gain) listening.gain.gain.value = cfg.volume ** 2; e.target.style.setProperty('--p', cfg.volume * 100 + '%'); };
$('volume').onchange = () => R.call('save', { volume: cfg.volume });
function paintCfg() { $('micOn').classList.toggle('on', cfg.useMic); $('micOn').setAttribute('aria-pressed', cfg.useMic); $('tciTx').checked = cfg.tciTx; $('catTx').checked = cfg.catTx; $('catTxRow').hidden = !cfg.catOn; $('call').textContent = cfg.call || 'Add your call sign'; $('call').classList.toggle('ask', !cfg.call); $('call').title = cfg.call ? 'Your call sign. Click to change it.' : 'It names you in RADE, on the map and in your log'; $('volume').value = cfg.volume; $('volume').style.setProperty('--p', cfg.volume * 100 + '%'); paintSteps(); }

// ---------- recording ----------
let T = { on: false, source: null, air: null }, recMic = false, recs = [], listening = null, vuNow = 0, vuTop = 0, vuAt = 0, recSecs = 0, airSecs = 0;
const vuPos = (v) => clamp((dB(v) + 60) / 60, 0, 1);
R.onVu((v) => { vuNow = Math.max(vuNow, vuPos(v.peak)); recSecs = v.seconds; if (v.of) airSecs = v.of; vuGo(); });
// The meter falls at a steady 24 dB a second, as a real one does, and holds its peak briefly.
let vuRun = false, vuLast = 0;
function vuGo() { if (!vuRun) { vuRun = true; vuLast = performance.now(); requestAnimationFrame(vuDraw); } }
function vuDraw(t) {
  const dt = Math.max(0, t - vuLast) / 1000; vuLast = t;
  if (vuNow >= vuTop) { vuTop = vuNow; vuAt = t; } else if (t - vuAt > 900) vuTop = Math.max(vuNow, vuTop - dt * 0.5);
  $('vuFill').style.clipPath = `inset(0 ${(1 - vuNow) * 100}% 0 0)`;
  $('vuPeak').style.left = `calc(${vuTop * 100}% - ${vuTop > 0.01 ? 2 : 0}px)`;
  paintQuick();
  const c = $('recNow').querySelector('canvas'), g = c.getContext('2d');
  g.clearRect(0, 0, 52, 10);
  for (let i = 0; i < 13; i++) { g.fillStyle = i / 13 < vuNow ? (i > 11 ? '#e4523b' : i > 9 ? '#e3c27a' : '#93c9ba') : '#34383a'; g.fillRect(i * 4, 0, 3, 10); }
  $('recNow').querySelector('time').textContent = mmss(recSecs);
  const say = T.on ? `Recording ${T.source === 'mic' ? 'your voice' : 'the radio'}, ${mmss(recSecs)}` : T.air ? `Playing on the air, ${mmss(recSecs)} of ${mmss(airSecs)}` : listening ? `Playing, ${mmss(recSecs)} of ${mmss(listening.seconds)}` : '';
  if ($('recSay').textContent !== say) $('recSay').textContent = say;
  vuNow = Math.max(0, vuNow - dt * 0.4);
  if (T.on || T.air || listening || vuTop > 0) requestAnimationFrame(vuDraw); else vuRun = false;
}
function paintTape(t) {
  const was = T; T = t;
  $('recNow').hidden = !t.on; document.body.classList.toggle('taping', t.on); $('recRadio').hidden = $('recMic').hidden = t.on; $('recStop').hidden = !t.on;
  if (t.on && !was.on) { recSecs = 0; stopListening(); }
  if (!t.on && was.on) { if (was.source === 'mic') { recMic = false; if (!S.ptt) closeMic(); } loadRecs(); }
  paintQuick();
  if (t.on !== was.on || t.air !== was.air) vuGo();
  paintRecs();
}
R.onTape(paintTape);
async function loadRecs() { recs = await R.call('recordings'); paintRecs(); }
// Record and play, beside the frequency. The Record page has everything else.
function paintQuick() {
  const say = (b, text) => { if (b.lastChild.textContent !== text) b.lastChild.textContent = text; }, r = $('qRec'), p = $('qPlay');
  r.classList.toggle('go', T.on); p.classList.toggle('go', !!listening);
  say(r, T.on ? mmss(recSecs) : 'Record'); say(p, listening ? mmss(recSecs) : 'Listen');
  const a = $('qAir'), last = recs[0] && recs[0].name.replace(/\.wav$/i, ''); a.classList.toggle('go', !!T.air); say(a, T.air ? 'Stop ' + mmss(recSecs) : 'Play on air');
  a.disabled = !T.air && (T.on || !!S.ptt || !recs.length || !online() || S.canTx === false); a.title = T.air ? 'Stop transmitting' : last ? `Transmit the last recording: ${last}` : 'Transmit the last recording, then return to receive';
  r.setAttribute('aria-label', T.on ? 'Stop recording' : 'Record the radio'); p.setAttribute('aria-label', listening ? 'Stop listening' : 'Listen to the last recording');
  p.disabled = !listening && (T.on || !!T.air || !!S.ptt || !recs.length);
}
function paintRecs() {
  paintQuick();
  const title = (n) => { const m = /^(\d{4}-\d\d-\d\d) (\d\d)(\d\d)\d\dZ (.+)\.wav$/i.exec(n); return m ? [m[4].replace(/^(\d+\.\d+)/, '$1 MHz'), `${m[1]} ${m[2]}:${m[3]} UTC`] : [n.replace(/\.wav$/i, ''), '']; };
  const busy = T.on || !!T.air || S.ptt;
  $('recList').replaceChildren(...recs.map(({ name, seconds }) => {
    const [head, when] = title(name), live = T.air === name, here = listening?.name === name;
    const b = (text, fn, o = {}) => el('button', { textContent: text, onclick: fn, ...o });
    return el('div', { className: 'rec' + (live ? ' now live' : here ? ' now' : '') },
      el('div', {}, el('b', { textContent: head, title: name }), el('small', { textContent: when })), el('time', { textContent: mmss(seconds) }),
      el('div', { className: 'keys' }, here ? b('Stop', () => stopListening()) : b('Listen', () => listen(name, seconds), { disabled: !!busy }),
        live ? b('Stop sending', () => key(false), { className: 'air' }) : b('Play on air', () => { stopListening(); R.call('playOnAir', name); }, { className: 'air', disabled: busy || !online() }),
        b('Delete', async () => { if (here) stopListening(); recs = await R.call('trashRecording', name); paintRecs(); }, { disabled: live, title: 'Move to the trash' })));
  }), ...(recs.length ? [] : [el('p', { textContent: 'Nothing recorded yet. "Record the radio" keeps what you hear, and your own side when you transmit.' })]));
}
async function listen(name, seconds) {
  stopListening();
  const got = await R.call('listen', name), x = got?.x;
  if (!x?.length) return notice('That recording could not be opened.');
  const ctx = new AudioContext({ sampleRate: 48000 }), mine = listening = { name, seconds, ctx };
  if (cfg.speaker) await ctx.setSinkId(cfg.speaker).catch(() => {});
  if (listening !== mine) return;
  const b = ctx.createBuffer(1, x.length, got.rate); b.copyToChannel(x, 0);
  const src = new AudioBufferSourceNode(ctx, { buffer: b }), meter = new AnalyserNode(ctx, { fftSize: 2048 }), g = new GainNode(ctx, { gain: cfg.volume ** 2 }), w = new Float32Array(2048);
  src.connect(meter); src.connect(g).connect(ctx.destination);
  src.onended = () => { if (listening === mine) stopListening(); };
  if (gain) gain.gain.value = 0;                          // the radio is quiet meanwhile
  mine.gain = g; src.start(); const t0 = ctx.currentTime;
  mine.timer = setInterval(() => { meter.getFloatTimeDomainData(w); let p = 0; for (const v of w) p = Math.max(p, Math.abs(v)); vuNow = Math.max(vuNow, vuPos(p)); recSecs = ctx.currentTime - t0; vuGo(); }, 40);
  paintRecs();
}
function stopListening() {
  if (!listening) return;
  const l = listening; listening = null;
  clearInterval(l.timer); l.ctx.close();
  if (gain) gain.gain.value = cfg.volume ** 2;
  paintRecs();
}
$('qRec').onclick = () => (T.on ? R.call('stopRecord') : online() ? R.call('record', 'radio') : undefined);
$('qPlay').onclick = () => (listening ? stopListening() : recs.length && listen(recs[0].name, recs[0].seconds));
$('qAir').onclick = () => { if (T.air) return key(false); if (!recs.length) return; stopListening(); R.call('playOnAir', recs[0].name); };
track($('qAir'), ['ptt', 'link', 'canTx'], paintQuick);
$('recRadio').onclick = () => (online() ? R.call('record', 'radio') : undefined);
$('recMic').onclick = async () => { if (S.ptt) return; recMic = true; if (await openMic()) R.call('record', 'mic'); else recMic = false; };
$('recStop').onclick = () => R.call('stopRecord');
$('recNow').onclick = () => document.querySelector('[data-tab=rec]').click();
$('recShow').onclick = () => R.call('showRecordings');

const typing = () => document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
addEventListener('keydown', (e) => {
  if (!online() || typing() || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space') { if (cfg.spaceTalk) { e.preventDefault(); if (!e.repeat) { spaceHeld = true; key(true); } } return; }
  const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
  if (e.key === 'c' || e.key === 'C') { if (!e.repeat) capTurn(); return; }
  if (d) { e.preventDefault(); nudge(d * cfg.step); }
  else if (/^[0-9.]$/.test(e.key)) { e.preventDefault(); openEntry(e.key); }
  else if (e.key === 'Escape' && S.ptt) key(false);
});
let spaceHeld = false;
const letGo = () => { if (spaceHeld) { spaceHeld = false; key(false); } };
addEventListener('keyup', (e) => { if (e.code === 'Space') letGo(); });
addEventListener('blur', letGo);

// ---------- connection, settings, notices ----------
const num = (id) => parseInt($(id).value, 10);
// The opening screen shows either the saved radios, or the form for one of them.
let editing = null, blank = true, waiting = null;      // editing: null = the list, '' = a new radio, else its id
const chosen = () => cfg.profiles.find((p) => p.id === cfg.profile) || cfg.profiles[0];
const picked = () => models.find((m) => m.id === (editing === null ? chosen()?.model : $('cModel').value)) || models[0];
const formValues = () => {
  const m = picked(), base = { id: editing || undefined, model: m.id, name: $('cName').value, rxOnly: $('cRxOnly').checked };
  return m.link === 'usb' ? { ...base, path: $('cPath').value, baud: num('cBaud'), from: $('cFrom').value, to: $('cTo').value, keying: $('cKey').value }
    : { ...base, host: $('cHost').value, port: num('cPort') || 50001, username: $('cUser').value, password: $('cPass').value, remember: $('cRemember').checked };
};
function edit(id, why) {
  const p = cfg.profiles.find((x) => x.id === id) || {};
  editing = p.id || ''; blank = true;
  $('cModel').value = p.model || cfg.model; $('cName').value = p.name || '';
  $('cKey').value = p.keying || 'none'; $('cHost').value = p.host || ''; $('cPort').value = p.port || 50001; $('cUser').value = p.username || ''; $('cRemember').checked = p.remember !== false;
  $('cRxOnly').checked = !!p.rxOnly;
  $('cPass').value = ''; $('cPass').placeholder = p.hasPassword ? 'Saved' : '';
  paintForm();
  if (why) { $('cPass').placeholder = why; $('cPass').focus(); } else if (cfg.profiles.length) $('cModel').focus();
}
function showList() { editing = cfg.profiles.length ? null : ''; if (editing === '') edit(''); else paintForm(); }
function connectTo(form, model) {
  const m = models.find((x) => x.id === model);
  if (!m.tested && !cfg.understood[m.id]) {
    waiting = () => connectTo(form, model);
    $('uTitle').textContent = m.family === 'plain' ? 'RigDeck has not been tested with your radio' : `The ${m.name} has not been tested with RigDeck`;
    $('uOk').checked = false; $('uGo').disabled = true;
    $('caution').showModal();
    return;
  }
  // The answer arrives before the radio does, so its sound devices are known in time.
  R.call('connect', form).then((c) => { if (c) { cfg = c; showList(); } });
}
$('connect').onsubmit = async (e) => {
  e.preventDefault(); await saveMe();
  if (S.link === 'connecting') return;
  if (editing !== null) return connectTo(formValues(), $('cModel').value);
  const p = chosen();
  if (p.username && !p.hasPassword) return edit(p.id, 'Type it to connect');
  connectTo(p.id, p.model);
};
$('cSave').onclick = async () => { if (!$('connect').reportValidity()) return; cfg = await R.call('saveRadio', formValues()); showList(); };
$('cCancel').onclick = () => { if (S.link === 'connecting') R.call('disconnect'); else showList(); };
$('cAdd').onclick = () => edit('');
$('cEdit').onclick = () => edit(chosen().id);
$('cRemove').onclick = () => { $('fTitle').textContent = `Remove ${chosen().name}?`; $('forget').showModal(); };
$('fGo').onclick = async () => { cfg = await R.call('removeRadio', chosen().id); $('forget').close(); showList(); };
function paintCards(ports = []) {
  const inCard = $('cards').contains(document.activeElement);
  $('cards').replaceChildren(...cfg.profiles.map((p) => {
    const m = models.find((x) => x.id === p.model), usb = m.link === 'usb';
    const where = m.family === 'plain' ? { vox: 'voice keying', rts: 'keyed by RTS', dtr: 'keyed by DTR' }[p.keying] || 'receive only' : !usb ? p.host : !p.path ? 'no USB port chosen' : p.path.replace('/dev/cu.', '') + (ports.some((x) => x.path === p.path) ? '' : ', not plugged in');
    const pick = el('input', { type: 'radio', name: 'card', value: p.id, checked: p.id === chosen().id });
    pick.onchange = async () => { cfg = await R.call('chooseRadio', p.id); paintForm(); };
    const card = el('label', { className: 'card' }, pick, el('b', { textContent: p.name }), el('span', { textContent: `${m.brand} ${m.name}`.trim() }), el('em', { textContent: where + (p.rxOnly ? ', receive only' : '') }));
    card.ondblclick = () => $('connect').requestSubmit();
    return card;
  }));
  const on = $('cards').querySelector('input:checked');
  if (inCard) on?.focus(); on?.parentNode.scrollIntoView({ block: 'nearest' });
}
// First setup asks who you are. It can be skipped: the top bar goes on offering it.
const GRID = /^[A-R]{2}\d\d([A-X]{2})?$/, SIGN = /^(?:[A-Z0-9]+\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](?:\/[A-Z0-9]+)?$/;
let askMe = false;
async function saveMe() {
  if ($('cMe').hidden) return;
  const call = $('cCall').value.trim().toUpperCase(), grid = $('cGrid').value.trim().toUpperCase(), okCall = !call || SIGN.test(call), okGrid = !grid || GRID.test(grid);
  $('cMeSay').classList.toggle('bad', !okCall || !okGrid);
  $('cMeSay').textContent = !okCall ? 'That does not look like a call sign, such as W1AW.' : !okGrid ? 'A grid square looks like EN53 or EN53AB.' : 'Puts you on the map and names you in RADE and your log. Others see you only if you choose to be listed.';
  const to = { ...(call && okCall ? { call } : {}), ...(grid && okGrid ? { grid } : {}) };
  if (Object.keys(to).some((k) => to[k] !== cfg[k])) { cfg = await R.call('save', to); paintCfg(); paintShow(); paintMap(); }
}
$('cCall').onchange = $('cGrid').onchange = saveMe;
$('call').onclick = () => { $('openSettings').click(); $('sCall').focus(); };
$('cSim').onclick = async () => { firstTry = false; await saveMe(); R.call('simulate', picked().id); };
$('uOk').onchange = () => { $('uGo').disabled = !$('uOk').checked; };
$('uGo').onclick = async () => { cfg = await R.call('understand', picked().id); $('caution').close(); firstTry = true; waiting?.(); };
$('wOk').onchange = () => { $('wGo').disabled = !$('wOk').checked; };
$('wGo').onclick = async () => { cfg = await R.call('agree'); $('welcome').close(); askCall('RigDeck uses it for FreeDV digital voice, CW messages and your log.', 'I only listen'); greet(); };
// The welcome comes last, once: after the notice, and after the call sign.
function greet() { if (!cfg.greeted && cfg.accepted && !online() && !document.querySelector('dialog[open]')) $('greet').showModal(); else paintUpdate(); }
$('callAsk').onclose = greet;
$('greet').onclose = async () => { cfg = await R.call('save', { greeted: true }); paintUpdate(); };
// The call sign matters most in FreeDV, where it goes out inside the signal, so ask there again.
function askCall(why, no = 'Not now') {
  if (cfg.call || !cfg.accepted || document.querySelector('dialog[open]')) return;
  $('kWhy').textContent = why; $('kNo').textContent = no; $('kCall').value = $('cCall').value; $('kGrid').value = cfg.grid || $('cGrid').value;
  $('kSay').classList.remove('bad'); $('kSay').textContent = 'The grid square is optional. It places you on the map. Others see you only if you choose to be listed.'; $('callAsk').showModal(); $('kCall').focus();
}
$('kNo').onclick = () => $('callAsk').close();
$('callAsk').querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  const call = $('kCall').value.trim().toUpperCase(), grid = $('kGrid').value.trim().toUpperCase(), okCall = SIGN.test(call), okGrid = !grid || GRID.test(grid);
  if (!okCall || !okGrid) {
    $('kSay').classList.add('bad'); $('kSay').textContent = !okCall ? 'Type a call sign, such as W1AW.' : 'A grid square looks like EN53 or EN53AB. You can leave it empty.';
    return $(okCall ? 'kGrid' : 'kCall').focus();
  }
  cfg = await R.call('save', { call, ...(grid ? { grid } : {}) }); $('cCall').value = cfg.call; $('cGrid').value = cfg.grid; $('callAsk').close();
  paintCfg(); paintShow(); paintMap();
};
$('wQuit').onclick = () => R.call('quit');
// Escape must not be a way around it.
$('welcome').oncancel = (e) => e.preventDefault();
$('welcome').onclose = () => { if (!cfg.accepted) $('welcome').showModal(); };
$('cKey').onchange = () => paintForm();
$('cModel').onchange = () => { blank = true; paintForm(); };
// A FlexRadio announces itself on the network, so nobody has to know its address.
let looking = false, lookedAt = 0;
async function lookForFlex() {
  if (looking || online() || Date.now() - lookedAt < 4000) return;
  looking = true;
  const box = $('cFound'), say = (t) => { if (!box.querySelector('button')) { box.hidden = false; box.replaceChildren(el('p', { textContent: t })); } };
  say('Looking for radios on your network…');
  const list = await R.call('findFlex').catch(() => []);
  looking = false; lookedAt = Date.now();
  if (editing === null || picked().family !== 'flex') return;
  if (!list.length) { box.replaceChildren(); return say('No radio found by itself. Type its address above.'); }
  if (list.length === 1 && !$('cHost').value) $('cHost').value = list[0].host;
  const mark = () => box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.host === $('cHost').value));
  box.hidden = false;
  box.replaceChildren(...list.map((r) => { const b = el('button', { type: 'button', textContent: [r.model, r.name].filter(Boolean).join(', '), title: r.host, onclick: () => { $('cHost').value = r.host; mark(); } }); b.dataset.host = r.host; return b; }));
  mark();
}
async function paintForm() {
  const list = editing === null, m = picked(), usb = m.link === 'usb', first = !cfg.profiles.length, r = cfg.profiles.find((p) => p.id === editing && p.model === m.id) || {};
  $('cList').hidden = !list; $('cForm').hidden = list; $('cSim').hidden = !list && !first; $('cSave').hidden = list || first; $('cCancel').hidden = (list || first) && S.link !== 'connecting';
  $('cTitle').textContent = list ? 'Choose your radio' : first ? 'Connect to your radio' : editing ? 'Edit radio' : 'Add a radio';
  $('cGo').textContent = S.link === 'connecting' ? 'Connecting' : list || first ? 'Connect' : 'Save and connect';
  const plain = m.family === 'plain', key = $('cKey').value; $('cKeyRow').hidden = !plain; $('cPortRow').hidden = plain && key !== 'rts' && key !== 'dtr'; $('cSpeed').hidden = plain; $('cRxRow').hidden = plain;
  $('cName').placeholder = m.name; $('cMe').hidden = !askMe;
  $('cUsb').hidden = !usb; $('cLan').hidden = usb; $('cHost').required = !usb && !list; $('cHint').textContent = m.setup;
  $('cTested').hidden = m.tested === 'all' && !m.testedNote;
  $('cTestedSay').textContent = m.testedNote ? m.testedNote : m.tested === 'receive' ? 'Receiving has been tested on this radio. Transmitting has not: start with a dummy load and low power.'
    : 'Nobody has tested RigDeck on this radio yet. Start with a dummy load and low power.';
  const flex = m.family === 'flex';
  document.querySelectorAll('#cLan [data-login]').forEach((n) => { n.hidden = flex; });
  if (list || !flex) $('cFound').hidden = true; else lookForFlex();
  if (list) { $('cHint').textContent = ''; paintCards(await R.call('ports')); return; }
  if (!usb) return;
  if (blank) { blank = false; $('cBaud').value = r.baud || m.baud; for (const id of ['cPath', 'cFrom', 'cTo']) $(id).replaceChildren(); }
  const [ports, devs] = await Promise.all([R.call('ports'), navigator.mediaDevices.enumerateDevices().catch(() => [])]);
  if (picked() !== m || editing === null) return;
  const was = $('cPath').value || r.path;
  $('cPath').replaceChildren(el('option', { value: '', textContent: ports.length ? 'Choose the radio\'s port' : 'No ports found' }), ...ports.map((p) => el('option', { value: p.path, textContent: p.path.replace('/dev/cu.', '') + (p.name && !p.path.includes(p.name) ? ', ' + p.name : '') })));
  // Headsets and other gadgets are serial ports too, so only guess at a real USB one.
  const cable = ports.filter((p) => p.usb);
  $('cPath').value = ports.some((p) => p.path === was) ? was : cable.length === 1 || /enhanced/i.test(cable[0]?.name) ? cable[0].path : '';
  // Radios show up as a plain USB sound card. Offer the likeliest, never the computer's own.
  const radioLike = /usb audio|codec|icom|yaesu|kenwood|\b(ic|ft|ftdx|ts)-?\d/i;
  for (const [id, kind, saved] of [['cFrom', 'audioinput', r.from], ['cTo', 'audiooutput', r.to]]) {
    const list = devs.filter((d) => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId)), now = $(id).value || saved, like = list.filter((d) => radioLike.test(d.label));
    $(id).replaceChildren(el('option', { value: '', textContent: 'No sound' }), ...list.map((d, i) => el('option', { value: d.deviceId, textContent: d.label || `Device ${i + 1}` })));
    $(id).value = list.some((d) => d.deviceId === now) ? now : like.length === 1 ? like[0].deviceId : '';
  }
}
navigator.mediaDevices.addEventListener('devicechange', () => { if (!online()) setTimeout(paintForm, 600); });
addEventListener('focus', () => { if (M && !online()) paintForm(); });
$('disconnect').onclick = () => R.call('disconnect');
track($('link'), ['link', 'linkText', 'rtt', 'lost', 'simulated', 'radioName', 'linkCode'], () => {
  const on = online();
  document.body.classList.toggle('offline', !on);
  $('radioName').textContent = on ? S.radioName : 'RigDeck';
  $('link').textContent = on ? (S.simulated ? 'Simulated radio, nothing is on the air' : `Connected${S.rtt != null ? ', ' + S.rtt + ' ms' : ''}${S.lost ? `, ${S.lost} packets ${M?.family === 'flex' ? 'lost' : 'resent'}` : ''}`) : S.link === 'connecting' ? S.linkText : 'Not connected';
  const bad = S.link === 'failed';
  $('why').hidden = !bad; $('why').textContent = bad ? S.linkText : '';
  for (const id of ['cGo', 'cSim', 'cSave', 'cAdd', 'cEdit', 'cRemove']) $(id).disabled = S.link === 'connecting';
  $('cards').inert = S.link === 'connecting';
  if (M && !on) paintForm();
});
let wasOn = false;
function linkChanged() { if (online() === wasOn) return; wasOn = online(); if (wasOn) { askHow(); pan = null; openSpeaker().catch(() => notice('Could not open the speaker.')); openRadioSound(); requestAnimationFrame(drawAll); } else { stopListening(); closeSpeaker(); closeRadioSound(); closeMic(); want = false; paintForm(); } }

let noticeTimer;
function notice(t, link, ms = 6000) { $('notice').replaceChildren(t, ...(link ? [' ', link] : [])); $('notice').hidden = false; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { $('notice').hidden = true; }, ms); }
$('notice').onclick = () => { $('notice').hidden = true; };
R.onNotice((t) => notice(t));
// A newer RigDeck: a button at the top, and one short message each time RigDeck runs. Never over what the operator is doing.
let newest = '', toldOf = '';
function paintUpdate() {
  const show = !!newest && cfg.updates && cfg.skipUpdate !== newest;
  $('newVer').hidden = !show; $('newVer').title = show ? `RigDeck ${newest} is out. Click for details.` : '';
  if (!show || toldOf === newest || S.ptt || !cfg.accepted || document.querySelector('dialog[open]')) return;
  toldOf = newest; const b = el('button', { type: 'button', className: 'link', textContent: 'See details' }); b.onclick = askUpdate; notice(`RigDeck ${newest} is out.`, b, 12000);
}
function askUpdate() { $('nHead').textContent = `RigDeck ${newest} is out`; $('nSay').textContent = `You have ${h.version}. The download page shows what is new. Quit RigDeck before you install; your radios and settings are kept.`; $('update').showModal(); }
$('newVer').onclick = askUpdate;
$('nGo').onclick = async () => { $('update').close(); if (!await R.call('openUpdate').catch(() => false)) notice('Your browser could not be opened.'); };
$('nSkip').onclick = async () => { $('update').close(); cfg = await R.call('save', { skipUpdate: newest }); paintUpdate(); };
$('uLook').onclick = async () => {
  $('uLook').disabled = true; $('uSay').textContent = 'Checking';
  const r = await R.call('lookForUpdate').catch(() => 'failed'); $('uLook').disabled = false;
  $('uSay').textContent = r === 'new' ? `RigDeck ${newest} is out.` : r === 'same' ? 'You have the newest version.' : 'GitHub did not answer. Try again later.';
  // Whoever asks wants to know, also about a version skipped before.
  if (r === 'new') { const b = el('button', { type: 'button', className: 'link', textContent: 'See details' }); b.onclick = askUpdate; $('uSay').append(' ', b); }
};
R.onUpdate((v) => { newest = v; paintUpdate(); });
// Discord and Facebook open in the browser, and only from a click.
const meet = async (where) => { if (!await R.call('community', where).catch(() => false)) notice('Your browser could not be opened.'); };
document.querySelectorAll('[data-meet]').forEach((b) => { b.onclick = () => meet(b.dataset.meet); });
// The first time a radio nobody has tried is connected, ask how it goes. Once for each radio.
let firstTry = false;
function askHow() { if (!firstTry || S.model.tested) return; firstTry = false; const b = el('button', { type: 'button', className: 'link', textContent: 'Tell us how it works' }); b.onclick = () => meet('discord'); notice('You may be the first to try RigDeck on this radio.', b, 15000); }
let tciInfo = {};
const copyTci = async (at, b) => {
  const r = await R.call('copyTci', at);
  if (!r) return;
  if (!b) return notice(`Copied ${r}`);
  b.textContent = 'Copied';
  setTimeout(() => { b.textContent = r; }, 1500);
};
function paintTci(t) {
  tciInfo = t;
  const n = t.clients.length, at = t.running ? t.addresses[0] : null, who = n === 0 ? 'no programs' : n === 1 ? '1 program' : n + ' programs';
  // Say plainly that this is a server: many people would not know other programs can use it.
  const up = t.running && !t.error, does = 'RigDeck is a TCI server: logging, digital mode and other TCI programs can tune your radio and share its sound through it.';
  $('tciStat').replaceChildren(el('i'), up ? 'TCI server on' : t.error ? 'TCI server stopped' : 'TCI server off', ...(up ? [el('span', { textContent: n ? who + ' connected' : `${at ? at + ':' : 'port '}${t.port}` })] : []));
  $('tciStat').classList.toggle('up', up); $('tciStat').classList.toggle('used', up && n > 0); $('tciStat').classList.toggle('err', !!t.error);
  $('tciStat').title = t.error || `${does} ${at ? 'This is the address for programs on other computers. Click to copy it.' : up ? 'Click for its settings.' : 'Click to turn it on.'}`;
  $('tciStat').onclick = () => {
    $('tciStat').blur();
    if (at) return copyTci(at);
    $('openSettings').click();
    const go = $(t.error ? 'sTciPort' : t.running ? 'sTciLan' : 'sTciOn');
    go.scrollIntoView({ block: 'center' }); go.focus({ focusVisible: true });
  };
  $('tciReach').hidden = !at;
  $('tciAddrs').replaceChildren(...t.addresses.map((x) => el('button', { type: 'button', className: 'addr', title: 'Click to copy', textContent: `${x}:${t.port}`, onclick: (e) => copyTci(x, e.currentTarget) })));
  $('tciErr').hidden = !t.error; $('tciErr').textContent = t.error || '';
}
R.onTci(paintTci);
const catAt = () => { $('catAt').textContent = `tcp://127.0.0.1:${$('sCatPort').value.trim() || 2001}`; };
function paintCat(c) {
  $('catSay').textContent = c.error || (!c.running ? 'It is off now.' : c.clients ? `${c.clients === 1 ? '1 program is' : c.clients + ' programs are'} connected.` : 'It is on. No program is connected yet.');
  $('catSay').classList.toggle('bad', !!c.error);
}
$('sCatPort').oninput = catAt; R.onCat(paintCat);

async function listDevices() {
  const devs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  for (const [id, kind, cur] of [['sSpeaker', 'audiooutput', cfg.speaker], ['sMic', 'audioinput', cfg.mic]]) {
    const list = devs.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default');
    $(id).replaceChildren(el('option', { value: '', textContent: 'System default' }), ...list.map((d, i) => el('option', { value: d.deviceId, textContent: d.label || `Device ${i + 1}` })));
    $(id).value = list.some((d) => d.deviceId === cur) ? cur : '';
  }
}
let firstProbe = null;
$('probe').onclick = async () => {
  $('probe').disabled = true; $('probeOut').textContent = 'Checking…';
  const r = await R.call('probeMeters').catch(() => ({ error: 'The check failed.' }));
  $('probe').disabled = false;
  const part = r.silent?.length ? ` No reply to ${r.silent.join(', ')}.` : '';
  if (r.error) $('probeOut').textContent = r.error;
  else if (!r.found.length) $('probeOut').textContent = (part ? 'Nothing found so far.' : 'The radio refused them all. No temperature reading among its meters.') + part;
  else {
    const was = firstProbe && Object.fromEntries(firstProbe.map((x) => [x.id, x.data]));
    $('probeOut').textContent = 'The radio answered: ' + r.found.map((x) => `15 ${x.id} = ${x.data || 'empty'}` + (was && was[x.id] !== x.data ? ` (was ${was[x.id] ?? 'absent'})` : '')).join(', ') + '.' + part + (firstProbe ? '' : ' Transmit for a minute, then check again to see which one rises.');
    firstProbe ||= r.found;
  }
};
const CHECKS = [['tune', 'Frequency and mode match the radio'], ['sound', 'You can hear the radio'], ['tx', 'It transmits, then goes back to receive'], ['meters', 'The meters match the radio']];
$('rChecks').replaceChildren(...CHECKS.map(([k, text]) => el('label', {}, el('span', { textContent: text }), el('select', { id: 'rc-' + k }, ...[['', 'Not tried'], ['yes', 'Works'], ['no', 'Problem']].map(([value, textContent]) => el('option', { value, textContent }))))));
// ---------- who is on with FreeDV ----------
let fdv = { state: 'off', list: [], others: 0, updated: 0, retryAt: 0 }, fdvOn = false;
const fdvRows = new Map();
function showStations() {
  const on = online() && (!$('tab-fdv').hidden || mapOn);
  if (on === fdvOn) return;
  fdvOn = on;
  R.call('stations', on).then((i) => { fdv = i; paintStations(); });
}
const ago = (t) => { const m = Math.floor((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.floor(m / 60) + ' h ago' : Math.floor(m / 1440) + (m < 2880 ? ' day ago' : ' days ago'); };
function paintStations() {
  if (!fdvOn) return;
  paintShow();
  const live = fdv.state === 'live', n = fdv.list.length, soon = Math.max(0, Math.round((fdv.retryAt - Date.now()) / 1000)), old = !live && n ? ` This list is from ${ago(fdv.updated)}.` : '';
  const when = soon > 90 ? `in ${Math.round(soon / 60)} minutes` : soon > 2 ? `in ${soon} seconds` : 'now';
  $('fdvSay').textContent = live ? (n ? 'Active frequencies first. Click a frequency to go there, or its stations to see who they are.' : 'Nobody is listed with RADE right now.')
    : fdv.state === 'offline' ? 'This computer is not connected to the internet. The list comes back by itself when it is, and everything else works without it.' + old
    : fdv.state === 'unreachable' ? `The FreeDV site is not answering. Trying again ${when}.` + old : 'Getting the list\u2026';
  paintMe();
  $('fdvRetry').hidden = live || fdv.state === 'connecting' || fdv.state === 'off';
  $('fdvMore').textContent = fdv.others && n ? `${fdv.others} more ${fdv.others === 1 ? 'is' : 'are'} listed without RADE or a frequency.` : '';
  $('fdvList').classList.toggle('old', !live);
  const want = new Set();
  for (const s of fdv.list) {
    want.add(s.id);
    let r = fdvRows.get(s.id);
    if (!r) { const b = el('button', { type: 'button', className: 'stn' }, el('b'), el('span'), el('em'), el('small'), el('q'), el('u'), voiceBars(5)); r = { b, s }; b.onclick = async () => { if (r.does !== 'Show on map') return R.call('tuneTo', r.s.freq, r.s.rade, r.s.side); if (!mapOn) await openMap(true); spot = r.s.id; paintMap(); }; b.onmouseenter = async () => mapOn && (await map)?.point(r.s.id); b.onmouseleave = async () => mapOn && (await map)?.point(null); fdvRows.set(s.id, r); }
    r.s = s;
    const [call, hz, how, last, note, ear] = r.b.children, h = hearsMe(s);
    note.textContent = s.note; note.hidden = !s.note; ear.hidden = !h; ear.textContent = h ? `${h.live ? 'Hears' : 'Heard'} you at ${h.snr} dB` : '';
    // Rebuilt only when it changes, so the light keeps flashing evenly.
    const pal = onRigDeck(s), done = worked.has(baseCall(s.call)), k = [s.call, pal, done && workedOn(s.call)].join();
    if (r.k !== k) { r.k = k; call.replaceChildren(s.call, ...(pal ? [rigMark()] : [])); if (done) call.append(el('i', { className: 'worked', textContent: '✓', title: workedOn(s.call) })); }
    how.textContent = `RADE V${s.rade}${s.soft ? ', ' + s.soft : ''}`;
    last.textContent = s.tx ? 'Transmitting' : s.listens ? 'Listening only' : s.last ? 'Sent ' + ago(s.last) : 'Listening';
    const from = place(cfg.grid), to = from && place(s.grid); r.away = to ? far(way(from, to).km) : ''; r.b.title = [r.away && r.away + ' away', s.grid, s.soft && 'uses ' + s.soft].filter(Boolean).join(', ');
    r.b.classList.toggle('tx', s.tx); r.b.classList.toggle('here', withMe(s));
    // Pointing at a tile says what a click does. Someone already on your frequency is shown on the map instead.
    r.does = !withMe(s) ? 'Tune here' : s.rade !== D.rade ? `Switch to V${s.rade}` : from && to ? 'Show on map' : ''; last.dataset.does = r.does;
    r.b.disabled = r.does !== 'Show on map' && (!!S.ptt || s.freq < M.fmin || s.freq > M.fmax);
  }
  // One heading for each frequency. Its stations stay hidden until their number is clicked.
  const me = baseCall(cfg.call), all = groupStations(fdv.list.filter((s) => !me || baseCall(s.call) !== me)), box = $('fdvList'), yours = all.find((g) => g.list.some(withMe));
  // Nothing may move or vanish under the pointer just before a click.
  const held = (box.matches(':hover') || box.contains(document.activeElement)) && box.children.length;
  const spare = new Set(fdvGroups), use = all.map((g) => { let e = [...spare].find((x) => Math.abs(x.g.freq - g.freq) <= NEAR_HZ); if (e) spare.delete(e); else if (held) return null; else fdvGroups.push(e = makeGroup()); e.g = g; return e; }).filter(Boolean);
  for (const e of use) {
    const g = e.g, talk = g.list.filter((s) => s.tx).map((s) => s.call), rest = g.list.filter((s) => !s.tx), whoKey = g.list.map((s) => [s.call, s.tx, onRigDeck(s)]).join(), [hz, now] = e.go.children, [n, who] = e.more.children;
    hz.textContent = mhz(g.freq); n.textContent = g.count === 1 ? '1 station' : `${g.count} stations`;
    now.textContent = talk.length === 1 ? `${talk[0]} talking` : g.talking ? `${g.talking} talking` : g === yours ? 'You are here' : g.last ? 'Active ' + ago(g.last) : 'Quiet'; now.dataset.does = g === yours ? '' : 'Tune here';
    const names = (list) => list.flatMap((s, i) => [i ? ', ' : '', s.call, ...(onRigDeck(s) ? [rigMark()] : [])]);
    if (e.who !== whoKey) { e.who = whoKey; who.replaceChildren(...(talk.length ? [el('i', {}, ...names(g.list.filter((s) => s.tx))), rest.length ? ', ' : ''] : []), ...names(rest)); }
    e.go.title = g === yours ? 'You are on this frequency' : 'Go to this frequency'; e.go.disabled = !!S.ptt || g.freq < M.fmin || g.freq > M.fmax;
    e.div.classList.toggle('here', g === yours); e.div.classList.toggle('tx', !!g.talking); e.div.classList.toggle('quiet', !g.active && g !== yours);
    // The heading has the frequency, so a row shows how far away the station is, unless it is a little off.
    for (const s of g.list) { const r = fdvRows.get(s.id); r.b.children[1].textContent = Math.abs(s.freq - g.freq) < 50 ? r.away : mhz(s.freq); }
  }
  if (held) { for (const [id, r] of fdvRows) if (!want.has(id)) r.b.disabled = true; for (const e of spare) e.go.disabled = true; return; }
  for (const id of [...fdvRows.keys()]) if (!want.has(id)) fdvRows.delete(id);
  fdvGroups = use;
  const put = (at, rows) => { if (rows.length !== at.children.length || rows.some((x, i) => x !== at.children[i])) at.replaceChildren(...rows); };
  for (const e of use) put(e.body, e.g.list.map((s) => fdvRows.get(s.id).b));
  put(box, use.map((e) => e.div));
}
// Others can see this station on their maps and lists.
const amSeen = () => joined() && !S.simulated && !!fdv.listed;
// Sending a FreeDV signal, and not just transmitting.
const onFdv = () => !!S.ptt && !!S.radeOut;
// The tower from the map, beside your call sign: red while others can see you there, gray while they can't.
function drawTower() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ class: 'tower', viewBox: '0 0 14 28', role: 'img' })) svg.setAttribute(k, v);
  for (const [tag, o] of [['path', { d: 'M1 27 6 9h2l5 18M7 9V4M1.8 24l8.8-6M12.2 24l-8.8-6M3.4 18l5.8-5M10.6 18 4.8 13' }], ['circle', { cx: 7, cy: 3.4, r: 2.3 }]]) { const e = document.createElementNS(svg.namespaceURI, tag); for (const k in o) e.setAttribute(k, o[k]); svg.append(e); }
  return svg;
}
const myTower = drawTower();
// The same tower with a flashing light, beside anyone else who uses RigDeck.
function rigMark() { const m = el('mark', { className: 'rig' }, drawTower()); m.firstChild.setAttribute('aria-label', 'Using RigDeck'); return m; }
// Your own entry, the way others see it.
function paintMe() {
  const b = $('fdvMe'), [call, now, how, hz, note, ear] = b.children, on = joined() && !S.simulated, n = listeners().length;
  const seen = amSeen(), parts = [cfg.call || 'You', ...(cfg.call ? [el('i', { textContent: 'you' })] : []), myTower];
  if (call.dataset.k !== `${cfg.call} ${seen}`) { call.dataset.k = `${cfg.call} ${seen}`; call.replaceChildren(...parts); myTower.classList.toggle('off', !seen); myTower.setAttribute('aria-label', seen ? 'You are on the map' : 'You are not on the map'); }
  now.textContent = onFdv() ? 'Transmitting' : S.simulated ? 'Practice radio' : !joined() ? 'Not shown to others' : !D.rade ? 'Shown when RADE is on' : !fdv.listed ? 'Connecting\u2026' : S.ptt ? 'Not sending FreeDV' : 'Listening';
  how.textContent = `${D.rade ? `RADE V${D.rade}, ` : ''}RigDeck ${h.version}`; hz.textContent = freq() ? mhz(freq()) : '';
  note.textContent = cfg.fdvNote || (on ? 'Add a message' : S.simulated ? '' : 'Let others see you'); note.hidden = !note.textContent; ear.textContent = n ? `Heard by ${n} station${n === 1 ? '' : 's'}` : ''; ear.hidden = !n;
  b.classList.toggle('shown', seen); b.classList.toggle('tx', onFdv()); b.classList.toggle('ask', !cfg.fdvNote); b.title = mineOpen ? 'Close' : 'Your message, who heard you, and whether others see you';
  b.setAttribute('aria-expanded', mineOpen); $('fdvMeMore').hidden = !mineOpen; if (mineOpen) paintEars();
}
let mineOpen = false;
$('fdvMe').onclick = () => { mineOpen = !mineOpen; paintMe(); paintShow(); };
// Who heard you, strongest first. Rebuilt only when it changed.
function paintEars() {
  const from = place(cfg.grid), rows = listeners().map(([s, h]) => { const at = from && place(s.grid); return [s.call, `${h.snr} dB`, at ? far(way(from, at).km) : '', h.live]; }), k = JSON.stringify(rows), box = $('fdvEars');
  box.hidden = !rows.length; if (box.dataset.k === k) return; box.dataset.k = k;
  box.replaceChildren(el('h4', { textContent: 'Heard you in the last 10 minutes' }), ...rows.map(([call, snr, away, live]) => el('div', { className: live ? 'live' : '' }, el('b', { textContent: call }), el('span', { textContent: away }), el('em', { textContent: snr }))));
}
let fdvGroups = [];
// Moving bars behind the name of whoever is talking. Only drawn while they do.
function voiceBars(n) { const w = el('div', { className: 'wave' }, ...Array.from({ length: n }, (_, i) => { const b = el('i'); b.style.cssText = `--h:${(0.35 + 0.65 * Math.abs(Math.sin(i * 2.4) * Math.cos(i * 0.9))).toFixed(2)};animation-duration:${520 + (i * 197) % 460}ms;animation-delay:-${(i * 331) % 900}ms`; return b; })); w.setAttribute('aria-hidden', 'true'); return w; }
const mhz = (f) => (f / 1e6).toFixed(f % 1000 ? 4 : 3);
const showGroup = (e, on) => { e.body.hidden = !on; e.more.children[1].hidden = on; e.more.setAttribute('aria-expanded', on); e.more.title = on ? 'Hide the stations' : 'Show the stations'; };
function makeGroup() {
  const e = { go: el('button', { type: 'button', className: 'grpgo' }, el('b'), el('small'), voiceBars(7)), more: el('button', { type: 'button', className: 'grpmore' }, el('span'), el('em')), body: el('div', { className: 'grprows' }) };
  e.div = el('div', { className: 'grp' }, el('div', { className: 'grphead' }, e.go, e.more), e.body);
  e.go.onclick = () => R.call('tuneTo', e.g.freq, e.g.rade);
  e.more.onclick = () => showGroup(e, e.body.hidden); showGroup(e, false);
  return e;
}
$('fdvList').onmouseleave = () => { if ($('fdvList').contains(document.activeElement)) document.activeElement.blur(); paintStations(); };
// V2 is on upper sideband everywhere, so on 40 and 80 m its dial frequency is 3 kHz below the one V1 uses.
function paintSpots() {
  const v = D.rade || 2; if ($('fdvSpots').dataset.v === String(v)) return; $('fdvSpots').dataset.v = v;
  $('fdvSpots').replaceChildren(...[14.236, v === 1 ? 7.177 : 7.174, v === 1 ? 3.803 : 3.8, 18.118, 21.313, 28.33].map((f) => el('button', { type: 'button', textContent: f.toFixed(3), onclick: () => R.call('tuneTo', Math.round(f * 1e6), v) })));
}
paintSpots();
let psk = { on: false, failed: false, waiting: [], sent: [] };
// Showing this station on the public list is the operator's choice, and off to begin with.
function paintShow() {
  paintMe(); paintPsk();
  $('fdvShow').checked = cfg.fdvShow; if (document.activeElement !== $('fdvGrid')) $('fdvGrid').value = cfg.grid;
  $('fdvGridRow').hidden = $('fdvNoteRow').hidden = !cfg.fdvShow; if (document.activeElement !== $('fdvNote')) $('fdvNote').value = cfg.fdvNote;
  const live = fdv.listed, ok = /^(?:[A-Z0-9]+\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](?:\/[A-Z0-9]+)?$/.test(cfg.call || '');
  $('fdvShowSay').textContent = !cfg.fdvShow ? 'Off: RigDeck only looks at the list. On: anyone can see your call sign, grid square, message, frequency, RigDeck version and system, when you transmit, and how well you hear others.'
    : !ok ? 'Type your call sign in Settings first.' : !cfg.grid ? 'Type your grid square, such as EN53.' : S.simulated ? 'A simulated radio is never shown.' : live ? `Shown as ${cfg.call} in ${cfg.grid}, with RigDeck ${h.version}.` : D.rade ? 'Connecting\u2026' : `You will be shown as ${cfg.call} while RADE is on.`;
}
// PSK Reporter: green while it is on and able to send, with the calls that are waiting or were sent.
function paintPsk() {
  const ok = /^(?:[A-Z0-9]+\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](?:\/[A-Z0-9]+)?$/.test(cfg.call || '') && !!cfg.grid, on = cfg.psk && ok && psk.on;
  $('pskOn').checked = cfg.psk; $('psk').className = !cfg.psk ? '' : on && !psk.failed ? 'live' : 'wait';
  $('pskSay').textContent = !cfg.psk ? 'Off. On: anyone can see your call sign, grid square and the FreeDV stations your radio hears.'
    : !ok ? 'Type your call sign and grid square in Settings first.' : S.simulated ? 'The practice radio is never reported.' : !on ? 'Starts when your radio is connected.'
    : psk.failed ? 'Could not reach PSK Reporter. RigDeck will try again.' : !psk.waiting.length && !psk.sent.length ? 'On. Stations are reported when RADE reads their call sign.' : '';
  const chip = (s, sent) => el('span', { className: sent ? 'sent' : '', textContent: s.call, title: `${(s.freq / 1e6).toFixed(3)} MHz, ${db(s.snr)} dB. ${sent ? `Sent ${new Date(s.sentAt).toISOString().slice(11, 16)} UTC` : 'Waiting. PSK Reporter takes one message every five minutes.'}` });
  $('pskCalls').replaceChildren(...(on ? [...(psk.waiting.length ? [el('small', { textContent: 'Next' }), ...psk.waiting.slice(-6).reverse().map((s) => chip(s, false))] : []), ...(psk.sent.length ? [el('small', { textContent: 'Sent' }), ...psk.sent.slice(0, 6).map((s) => chip(s, true))] : [])] : []));
}
R.onPsk((i) => { psk = i; paintPsk(); }); track($('psk'), ['link', 'simulated'], () => paintPsk());
$('pskOn').onchange = async (e) => { cfg = await R.call('save', { psk: e.target.checked }); paintPsk(); };
$('fdvShow').onchange = async (e) => { cfg = await R.call('save', { fdvShow: e.target.checked }); paintShow(); paintMap(); if (cfg.fdvShow && !cfg.grid) $('fdvGrid').focus(); };
$('fdvGrid').onchange = async (e) => { const v = e.target.value.trim().toUpperCase(); if (v && !/^[A-R]{2}\d\d([A-X]{2})?$/.test(v)) return notice('A grid square looks like EN53 or EN53AB.'); cfg = await R.call('save', { grid: v }); paintShow(); paintMap(); };
$('fdvNote').onchange = $('mapNote').onchange = (e) => saveNote(e.target.value);
$('fdvRetry').onclick = () => R.call('retryStations');
R.onStations((i) => { fdv = i; paintStations(); paintMap(); });
addEventListener('online', () => { if (fdvOn) R.call('retryStations'); });
setInterval(() => { if (D.rade && S.ptt) { keepTheirs(); if (!$('radeMore').hidden) paintMore(); } if (!document.hidden) { if (fdvOn) paintStations(); paintMap(); if (D.rade) paintDsp(); } }, 1000);
// ---------- the RADE map ----------
// Who hears you: a station's report counts as live for a few seconds, and is remembered for a while.
const MILES = /^en-(US|GB)$/.test(navigator.language), LIVE = 6000;
const baseCall = (c) => String(c || '').split('/').sort((a, b) => b.length - a.length)[0], far = (km) => `${Math.round(MILES ? km / 1.609344 : km).toLocaleString()} ${MILES ? 'mi' : 'km'}`;
const HEARD = 10 * 60000;      // who heard you, and whom you heard, is forgotten this long after they last did
// Hearing you now means during this transmission; a report left from the one before does not count.
let overAt = 0, wasOnAir = false;
const hearsMe = (s) => { if (!!S.ptt !== wasOnAir) { wasOnAir = !!S.ptt; if (wasOnAir) overAt = Date.now(); } const me = baseCall(cfg.call), h = me && s.hears.find((x) => baseCall(x.call) === me && x.at >= movedAt && Date.now() - x.at < HEARD); return h ? { ...h, live: !!S.ptt && h.at >= overAt && Date.now() - h.at < LIVE } : null; };
// On another frequency the counts of those who hear you and those you hear start again. A short look at the other VFO, or the
// transmit frequency showing while working split, does not count as moving.
let movedAt = 0, homeHz = 0, moving = null;
function moved() {
  const away = () => online() && !S.ptt && freq() && Math.abs(freq() - homeHz) > 300;
  if (!away()) { clearTimeout(moving); moving = null; return; }
  moving ??= setTimeout(() => { moving = null; if (!away()) return; homeHz = freq(); movedAt = Date.now(); paintStations(); paintMap(); }, 700);
}
const listeners = () => fdv.list.map((s) => [s, hearsMe(s)]).filter(([, h]) => h).sort((a, b) => b[1].live - a[1].live || b[1].snr - a[1].snr);
let mapOn = false, map = null, spot = null;
// Whom you hear: named by their own signal, or, sooner, the one listed station sending on this frequency.
const ears = new Map(), metAt = new Map();      // metAt: when this conversation with them began
// Everyone since RigDeck was opened, kept apart: those who heard you, and those you heard.
const allHeardMe = new Set(), allIHeard = new Set();
const noteHeard = (call, snr) => { const was = ears.get(baseCall(call)), met = metAt.get(baseCall(call)); if (!met || met < movedAt || !was || Date.now() - was.at > 15 * 60000) metAt.set(baseCall(call), Date.now()); allIHeard.add(baseCall(call)); ears.set(baseCall(call), { call, snr: Math.round(snr), at: Date.now() }); };
const iHear = (call) => { const h = ears.get(baseCall(call)); return h && h.at >= movedAt && Date.now() - h.at < HEARD ? { ...h, live: !S.ptt && Date.now() - h.at < LIVE } : null; };
// A line on the map is a contact: a station here with you that you have heard. It stays bright for a minute after
// they last spoke, is gone two minutes later, and waits while you talk.
const PATH = 180000, paths = new Map(); let pathAt = Date.now();
function agePaths() {
  const now = Date.now(), gone = now - pathAt; pathAt = now;
  for (const [call, h] of ears) { const was = paths.get(call) ?? 0; paths.set(call, Math.max(h.at, S.ptt && now - was < PATH ? was + gone : was)); }
}
const pathOf = (s) => (withMe(s) && iHear(s.call) ? clamp((PATH - (Date.now() - (paths.get(baseCall(s.call)) ?? 0))) / 120000, 0, 1) : 0);
// On the frequency you are on, give or take what two radios differ by.
const withMe = (s) => Math.abs(s.freq - S['freq' + S.vfo]) <= 300;
const hearing = () => { const h = [...ears.values()].sort((a, b) => b.at - a.at)[0]; return h && iHear(h.call)?.live ? h : null; };     // iHear forgets with time and on a new frequency
function whoIsOn(s) {
  if (!s.sync || s.sending || !(s.locked > 1.5) || fdv.state !== 'live') return;
  const here = S['freq' + S.vfo], me = baseCall(cfg.call), on = fdv.list.filter((x) => x.tx && x.rade === D.rade && Math.abs(x.freq - here) <= 300 && baseCall(x.call) !== me);
  if (on.length === 1) noteHeard(on[0].call, s.snr);
}
const joined = () => cfg.fdvShow && !!cfg.grid && !!cfg.call;
// The map opens by itself with RADE and the FreeDV page, and gives way to the spectrum after them. Closing it by hand
// is remembered, and so is opening it again.
function mapFor(on) { if (on ? cfg.fdvMap && !mapOn : mapOn) openMap(on); }
async function wantMap(on) { openMap(on); if (online() && cfg.fdvMap !== on) cfg = await R.call('save', { fdvMap: on }); }
async function openMap(on) {
  if (on && !online()) return;
  mapOn = on; $('map').hidden = !on; document.querySelector('.scope').classList.toggle('mapped', on); document.body.classList.toggle('mapping', on); $('fdvMap').textContent = on ? 'Close the map' : 'Open the map'; showStations(); paintHeard();
  if (on) { map ??= makeMap($('mapView'), { fit, onPick: (id) => { spot = id; paintMap(); }, onHand: (on) => { $('mapAuto').hidden = !on; } }); (await map).auto(); paintMap(); } else drawAll();
}
function paintHeard() {
  const all = listeners(), live = all.filter(([, h]) => h.live).length; for (const [s] of all) allHeardMe.add(baseCall(s.call));
  const n = S.ptt ? live : all.length;
  if (!cells?.hb) return;
  const [label, value] = cells.hb.children;
  cells.hb.title = `See them on the map. Since you opened RigDeck, ${allHeardMe.size} heard you and you heard ${allIHeard.size}.`;
  label.textContent = onFdv() && joined() ? 'Hearing you now' : 'Heard by';
  value.textContent = S.simulated ? (mapOn ? 'Practice' : 'See the map') : !joined() ? 'Find out' : n ? `${n} station${n === 1 ? '' : 's'}` : onFdv() ? 'Listening…' : mapOn ? 'No one yet' : 'See the map';
  cells.hb.classList.toggle('lit', live > 0); cells.hb.setAttribute('aria-pressed', mapOn);
}
async function paintMap() {
  paintHeard(); agePaths();
  if (!mapOn || !map || document.hidden) return;
  const home = place(cfg.grid), me = baseCall(cfg.call), list = [];
  for (const s of fdv.list) {
    const at = place(s.grid); if (!at || baseCall(s.call) === me) continue;
    let n = 0; for (const c of s.call) n = (n * 31 + c.charCodeAt(0)) % 997;          // stations in one square stand slightly apart
    if (s.grid.length < 6) { at.lat += (n % 21 - 10) / 40; at.lon += (n % 23 - 11) / 25; }
    const w = home && way(home, at);
    list.push({ ...s, at, rig: onRigDeck(s), mine: hearsMe(s), heard: iHear(s.call), here: withMe(s), path: pathOf(s), tuned: [s.freq > 0 && `${(s.freq / 1e6).toFixed(s.freq % 1000 ? 4 : 3)} MHz`, s.side, s.rade && `RADE V${s.rade}`].filter(Boolean).join(' · '), ...(w ? { ...w, far: far(w.km) } : {}) });
  }
  const byCall = new Map(list.map((s) => [baseCall(s.call), s.id]));
  if (spot && !list.some((s) => s.id === spot)) spot = null;
  $('mapCard').hidden = spot === null;       // the map keeps clear of it
  (await map).show({ stations: list, home, picked: spot, miles: MILES, sending: onFdv(), since: movedAt, me: cfg.call || '', seen: amSeen() });
  const here = list.filter((s) => s.here).length, from = hearing(), near = list.filter((s) => s.mine).sort((a, b) => b.mine.live - a.mine.live || b.mine.snr - a.mine.snr), live = near.filter((s) => s.mine.live), use = live.length ? live : near, top = home && use.length ? use.reduce((a, b) => (a.km > b.km ? a : b)) : null;
  $('mapNum').textContent = live.length ? `${live.length} hearing you now` : from ? `Hearing ${from.call}` : near.length ? `Heard by ${near.length} station${near.length === 1 ? '' : 's'}` : fdv.state === 'live' ? (here ? `${here} here with you` : `${list.length} on with RADE`) : fdv.state === 'offline' ? 'No internet' : fdv.state === 'unreachable' ? 'Trying again soon' : 'Finding stations…';
  $('mapNum').classList.toggle('with', /here with you$/.test($('mapNum').textContent));
  $('mapSay').textContent = from ? [`${from.snr} dB`, home && byCall.has(baseCall(from.call)) && far(list.find((s) => s.id === byCall.get(baseCall(from.call))).km)].filter(Boolean).join(', ') : top ? `Farthest: ${top.call}, ${far(top.km)}` : fdv.state !== 'live' ? '' : !joined() ? 'Click a station to see more.' : !D.rade ? 'Turn on RADE to join them.' : S.ptt ? 'Stations light up as they hear you.' : 'Talk, and see who lights up.';
  // Green for those who hear you, gold for those you hear, the same as on the map.
  const fits = clamp(Math.floor(($('mapView').clientHeight - 200) / 50), 1, innerHeight <= 790 ? 2 : 5);       // as many of each as there is room for; the arrow opens the rest
  $('mapWho').style.maxHeight = Math.max(60, $('mapView').clientHeight - $('mapWho').offsetTop - 28) + 'px';
  const bars = (title, kind, total, rows, tip) => (total || rows.length ? [el('h4', { className: kind, title: tip }, el('b', { textContent: total }), title), ...rows.slice(0, allOpen[kind] ? rows.length : fits).map(({ id, call, snr, live: on, rig: pal }) => {
    const b = el('button', { type: 'button', className: kind + (on ? ' live' : ''), disabled: !id }, el('b', {}, call, ...(pal ? [rigMark()] : [])), el('i'), el('span', { textContent: snr + ' dB' }));
    b.children[1].style.setProperty('--n', clamp((snr + 5) / 30, 0.04, 1)); b.dataset.id = id || ''; b.onclick = () => { spot = id; paintMap(); }; return b;
  }), ...(rows.length > fits ? [moreKey(kind, rows.length - fits)] : [])] : []);
  const gold = [...ears.keys()].map(iHear).filter(Boolean).map((h) => { const id = byCall.get(baseCall(h.call)); return { ...h, id, rig: !!list.find((s) => s.id === id)?.rig }; }).sort((x, y) => y.at - x.at);
  // Rebuilt only when something changed, so a row stays put under the pointer and keeps the keyboard's place.
  const rows = near.map((s) => ({ id: s.id, call: s.call, snr: s.mine.snr, live: s.mine.live, rig: s.rig })), who = JSON.stringify([here, !!from, fits, rows, gold.map((h) => [h.id, h.call, h.snr, h.live, h.rig]), allOpen]), had = document.activeElement?.dataset?.more;
  if ($('mapWho').dataset.k !== who) $('mapWho').replaceChildren(...(here && (from || near.length) ? [el('h4', { className: 'with', title: 'Stations listed on the frequency you are on' }, el('b', { textContent: here }), 'here with you')] : []), ...bars(near.length === 1 ? 'station heard you' : 'stations heard you', 'ear', near.length, rows, 'On this frequency, in the last 10 minutes'), ...bars(gold.length === 1 ? 'station you heard' : 'stations you heard', 'gold', gold.length, gold, 'On this frequency, in the last 10 minutes, the latest first'));
  $('mapWho').dataset.k = who; if (had && !document.activeElement?.dataset?.more) $('mapWho').querySelector(`[data-more=${had}]`)?.focus();
  $('mapWho').parentElement.classList.toggle('open', (allOpen.ear && rows.length > fits) || (allOpen.gold && gold.length > fits)); fadeList();
  const p = list.find((s) => s.id === spot), card = $('mapCard'); card.hidden = !p;
  if (p) {
    const k = JSON.stringify([p.id, p.call, p.freq, p.rade, p.note, p.tx, p.mine?.snr, p.mine?.live, p.heard?.snr, p.heard?.live, p.here, D.rade, home, !!S.ptt, worked.has(baseCall(p.call))]);
    if (card.dataset.k !== k) {
      card.dataset.k = k;
      const go = el('button', { type: 'button', className: 'solid', textContent: p.here ? `Switch to RADE V${p.rade}` : 'Tune here', hidden: p.here && p.rade === D.rade, disabled: !!S.ptt || p.freq < M.fmin || p.freq > M.fmax, onclick: () => R.call('tuneTo', p.freq, p.rade, p.side) }), log = el('button', { type: 'button', className: 'key', textContent: 'Log contact', onclick: () => openLog(p.call) });
      card.replaceChildren(el('b', { textContent: p.call }), ...[p.mine && ['ear', `${p.mine.live ? 'Hearing' : 'Heard'} you at ${p.mine.snr} dB`], p.heard && ['gold', `You ${p.heard.live ? 'hear' : 'heard'} them at ${p.heard.snr} dB`], p.tx && ['air', 'Transmitting'], p.here && ['with', 'On your frequency'], home && ['', `${far(p.km)}, heading ${Math.round(p.deg)}°`], ['', `${(p.freq / 1e6).toFixed(p.freq % 1000 ? 4 : 3)} MHz, RADE V${p.rade}`], p.soft && [p.rig ? 'pal' : '', p.rig ? `Using ${p.soft}!` : p.soft], workedOn(p.call) && ['', workedOn(p.call)], p.note && ['note', p.note]].filter(Boolean).map(([className, textContent]) => el('span', { className, textContent })), go, log);
    }
  }
  const j = joined(), bad = !/^(?:[A-Z0-9]+\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](?:\/[A-Z0-9]+)?$/.test(cfg.call || ''), fill = (id, v) => { if (document.activeElement !== $(id) && $(id).dataset.was !== v) $(id).value = $(id).dataset.was = v; };
  $('mapLeave').hidden = !j; fill('mapCall', cfg.call); fill('mapGrid', cfg.grid); fill('mapNote', cfg.fdvNote);
  $('mapCallRow').hidden = j && !bad; $('mapGridRow').hidden = $('mapJoin').hidden = j && !bad; $('mapNoteRow').hidden = !j || bad;
  $('mapHint').textContent = !j || bad ? 'Everyone can then see your call sign, square, frequency and signal reports.' : S.simulated ? 'A practice radio is never shown to others.' : fdv.listed ? `You are on the map with RigDeck ${h.version}.` : D.rade ? 'Connecting…' : 'You appear when RADE is on.';
  $('mapHint').classList.toggle('ok', !!fdv.listed && j);
}
async function saveNote(v) { cfg = await R.call('save', { fdvNote: v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 120) }); $('mapNote').value = $('mapNote').dataset.was = $('fdvNote').value = cfg.fdvNote; paintMe(); }
$('mapLeave').onclick = async () => { cfg = await R.call('save', { fdvShow: false }); paintShow(); paintMap(); };
$('mapMe').onsubmit = async (e) => {
  e.preventDefault();
  if (joined() && $('mapJoin').hidden) return $('mapNote').blur();
  const call = $('mapCall').value.trim().toUpperCase(), grid = $('mapGrid').value.trim().toUpperCase();
  if (!/^(?:[A-Z0-9]+\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]*[A-Z](?:\/[A-Z0-9]+)?$/.test(call)) { notice('Type your call sign, such as W1AW.'); return $('mapCall').focus(); }
  if (!place(grid) || !/^.{4}([A-X]{2})?$/.test(grid)) { notice('A grid square looks like EN53 or EN53AB.'); return $('mapGrid').focus(); }
  cfg = await R.call('save', { call, grid, fdvShow: true }); paintCfg(); paintShow(); paintMap();
};
$('mapIn').onclick = async () => (await map).zoom(1 / 1.4); $('mapOut').onclick = async () => (await map).zoom(1.4); $('mapAuto').onclick = async () => (await map).auto();
// The arrow under a list shows all of it. A press counts at once, because the list may be redrawn before the button is let go.
const allOpen = { ear: false, gold: false };
// A list with more below fades out at the bottom instead of being cut through.
const fadeList = () => { const w = $('mapWho'); w.classList.toggle('below', w.scrollHeight - w.clientHeight - w.scrollTop > 4); };
$('mapWho').addEventListener('scroll', fadeList);
const moreKey = (kind, n) => { const b = el('button', { type: 'button', className: 'more' + (allOpen[kind] ? ' open' : ''), textContent: allOpen[kind] ? 'Show fewer' : `${n} more` }); b.dataset.more = kind; b.setAttribute('aria-expanded', allOpen[kind]); return b; };
const openAll = (e) => { const kind = e.target.closest('[data-more]')?.dataset.more; if (kind) { allOpen[kind] = !allOpen[kind]; paintMap(); } };
$('mapWho').addEventListener('pointerdown', (e) => { if (!e.button) openAll(e); }); $('mapWho').addEventListener('click', (e) => { if (!e.detail) openAll(e); });
$('mapWho').onmouseover = async (e) => (await map).point(e.target.closest('button')?.dataset.id || null); $('mapWho').onpointerdown = (e) => { const id = e.target.closest('button')?.dataset.id; if (id) { spot = id; paintMap(); } }; $('mapWho').onmouseleave = async () => (await map).point(null); $('mapShut').onclick = () => wantMap(false); $('fdvMap').onclick = () => wantMap(!mapOn);
R.onHeard((h) => { noteHeard(h.call, h.snr); paintDsp(); paintMap(); });
track($('map'), ['link', 'ptt'], () => { if (!online() && mapOn) openMap(false); else paintMap(); });
track($('tab-fdv'), ['link', 'ptt', 'freqA', 'freqB', 'vfo'], () => { moved(); showStations(); paintStations(); paintMap(); });
for (const [id, kind] of [['ghProblem', 'problem'], ['ghFeature', 'feature']]) $(id).onclick = async () => { $('rOut').textContent = await R.call('github', kind) ? 'The form is opening in your browser.' : 'The browser could not be opened.'; };
// ---------- the log ----------
// It only feeds the operator's own logging program, and keeps a copy here.
const setContacts = (l) => { contacts = l; worked = new Map(l.map((c) => [baseCall(c.call), c])); };
setContacts(await R.call('contacts'));
const dayOf = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const workedOn = (call) => { const c = worked.get(baseCall(call)); return c ? `In your log, ${dayOf(c.start)}` : ''; };
const utcText = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' '), db = (v) => (v < 0 ? '-' : '+') + String(Math.abs(Math.round(v))).padStart(2, '0');
$('lMode').append(...['RADE', 'USB', 'LSB', 'CW', 'RTTY', 'AM', 'FM'].map((m) => el('option', { value: m, textContent: m })));
// Fills in what is known: the station asked for, or else the one you last heard here.
function fillLog(call) {
  const last = [...ears.values()].filter((x) => Date.now() - x.at < 15 * 60000 && x.at >= movedAt).sort((a, b) => b.at - a.at)[0];
  call = call || (D.rade && last?.call) || ''; const k = baseCall(call), s = call && fdv.list.find((x) => baseCall(x.call) === k), mine = s && hearsMe(s), ear = ears.get(k);
  const m = D.rade ? 'RADE' : (mode() || 'USB').replace(/-R$/, ''), plainReport = /^(CW|RTTY)/.test(m) ? '599' : '59', at = metAt.get(k);
  logStart = call && at && Date.now() - at < 6 * 36e5 ? at : Date.now();
  const v = { lCall: call, lName: worked.get(k)?.name || '', lGrid: s?.grid?.toUpperCase() || worked.get(k)?.grid || '', lSent: m === 'RADE' ? (ear ? db(ear.snr) : '') : plainReport, lRcvd: m === 'RADE' ? (mine ? db(mine.snr) : '') : plainReport, lFreq: freq() ? (freq() / 1e6).toFixed(freq() % 1000 ? 4 : 3) : '', lMode: m, lTime: utcText(logStart), lNote: '' };
  for (const [id, x] of Object.entries(v)) $(id).value = x;
  sayLog(S.simulated && online() ? 'This is the practice radio, so nothing is logged.' : call && workedOn(call) ? `${call} is already in your log, ${dayOf(worked.get(k).start)}.` : '');
  $('lSave').disabled = !!(S.simulated && online());
}
const sayLog = (t, bad) => { $('lSay').textContent = t; $('lSay').classList.toggle('bad', !!bad); };
function openLog(call) {
  if (document.querySelector('dialog[open]')) return;
  // The first time, ask where contacts should go. Someone whose contacts already arrive is not asked.
  if (!cfg.logReady && !contacts.some((c) => c.state === 'sent')) return setUpLog(call);
  fillLog(typeof call === 'string' ? call : ''); paintLog(); $('logbook').showModal(); $('lCall').focus();
}
// Where the logging program runs is read from its address: this computer, one other, or a multicast address for all of them.
const logWhere = (h) => (/^(127\.|localhost$|::1$)/i.test(h) ? 'here' : /^2(2[4-9]|3\d)(\.\d{1,3}){3}$/.test(h) ? 'all' : 'other');
function paintLogWhere(pick) {
  const w = $('sLogWhere').value, h = $('sLogHost');
  if (pick && logWhere(h.value.trim()) !== w) h.value = w === 'here' ? '127.0.0.1' : w === 'all' ? '224.0.0.1' : '';
  $('sLogAddr').hidden = w === 'here'; h.placeholder = w === 'other' ? 'such as 192.168.1.20' : '';
  $('sLogNote').hidden = w === 'here'; $('sLogNote').textContent = w === 'all' ? 'In the logging program, turn on multicast and give it this same address and port. Everyone on your network can receive these contacts.' : 'Type the address of the computer that runs your logging program.';
}
$('sLogWhere').onchange = () => paintLogWhere(true);
// The first-time setup, also reached from the log. Each program's steps come from its maker's or GridTracker's instructions.
const LOGGERS = {
  qf: ['QSO forwarding', 'For logbooks that can receive contacts by QSO forwarding, which is ADIF text sent by UDP. In your logbook, turn on receiving, with the port below. Send contacts one way only, or they may be logged twice.'],
  other: ['Another program', 'In your program, turn on its WSJT-X or UDP connection, with the port below. N1MM Logger+ expects to start WSJT-X itself, so it may not take contacts from RigDeck.'],
  gt: ['GridTracker', 'In GridTracker, open Settings, General, and tick Receive UDP Messages. GridTracker can then pass contacts on to other logging programs.'],
  l4: ['Log4OM', 'In Log4OM, add a UDP inbound connection for WSJT-X messages, with the port below.'],
  ml: ['MacLoggerDX', 'In MacLoggerDX, open the Station preferences and tick WSJT-X.'],
  n3: ['N3FJP', 'In N3FJP, open Settings, Application Program Interface, WSJT Interface. Tick Listen for WSJT, then press Configure to check the address and port.']
};
$('gProg').append(...['qf', 'gt', 'l4', 'ml', 'n3', 'other'].map((k) => el('option', { value: k, textContent: LOGGERS[k][0] })));
let logAfter = null;
// Each way of sending has its usual port. A port the user chose is left alone.
const LOG_PORT = { wsjtx: 2237, adif: 2333 }, gWay = () => ($('gProg').value === 'qf' ? 'adif' : 'wsjtx');
const usualPort = (id, way) => { if (Object.values(LOG_PORT).includes(+$(id).value)) $(id).value = LOG_PORT[way]; };
$('sLogWay').onchange = () => usualPort('sLogPort', $('sLogWay').value);
const sayG = (t, bad) => { $('gSay').textContent = t; $('gSay').classList.toggle('bad', !!bad); };
function paintLogSetup(pick) {
  const w = $('gWhere').value, h = $('gHost');
  if (pick && logWhere(h.value.trim()) !== w) h.value = w === 'here' ? '127.0.0.1' : w === 'all' ? '224.0.0.1' : '';
  $('gHow').textContent = LOGGERS[$('gProg').value][1]; $('gAddr').hidden = w === 'here'; h.placeholder = w === 'other' ? 'such as 192.168.1.20' : '';
  $('gNote').hidden = w !== 'all'; $('gNote').textContent = 'Turn on multicast in the logging program too, with this same address and port. Everyone on your network can receive these contacts.'; sayG('');
}
function setUpLog(call) {
  logAfter = typeof call === 'string' ? call : '';
  $('gProg').value = cfg.logWay === 'adif' ? 'qf' : 'other'; $('gHost').value = cfg.logHost; $('gWhere').value = logWhere(cfg.logHost); $('gPort').value = cfg.logPort; paintLogSetup(); $('logSetup').showModal(); $('gProg').focus();
}
// What was typed, or null after saying what is wrong with it.
function logPlace() {
  const host = $('gWhere').value === 'here' && logWhere($('gHost').value.trim()) !== 'here' ? '127.0.0.1' : $('gHost').value.trim(), port = +$('gPort').value;
  if (!/^[A-Za-z0-9.:-]{1,200}$/.test(host)) return sayG('Type the address of that computer, such as 192.168.1.20.', true), null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return sayG(`A port is a number up to 65535. Most programs use ${LOG_PORT[gWay()]}.`, true), null;
  return { host, port };
}
$('gProg').onchange = () => { usualPort('gPort', gWay()); paintLogSetup(); }; $('gWhere').onchange = () => paintLogSetup(true); $('gHost').oninput = $('gPort').oninput = () => sayG('');
$('gCheck').onclick = async () => {
  const p = logPlace(); if (!p) return;
  $('gCheck').disabled = true; sayG('Checking…'); const r = await R.call('checkLogger', p.host, p.port, gWay()).catch(() => 'failed'), here = logWhere(p.host) === 'here'; $('gCheck').disabled = false;
  if (r === 'nobody') sayG(`Nothing is listening on port ${p.port}${here ? '' : ' there'}. Start your logging program, turn on its connection, then check again.`, true);
  else if (r === 'sent') sayG(here ? `A program is listening on port ${p.port}. Your first contact will show whether it takes them.` : 'Sent, but nothing can confirm it arrived. Log a contact and look for it there.');
  else sayG('That address could not be reached. Check the address and your network.', true);
};
async function endLogSetup(p) { cfg = await R.call('save', { logReady: true, ...p }); $('logSetup').close(); openLog(logAfter); }
$('gSave').onclick = () => { const p = logPlace(); if (p) endLogSetup({ logSend: true, logHost: p.host, logPort: p.port, logWay: gWay() }); };
$('gOnly').onclick = () => endLogSetup({ logSend: false });
$('logSetup').querySelector('form').onsubmit = (e) => { e.preventDefault(); $('gSave').click(); };
$('lSetup').onclick = () => { const call = $('lCall').value.trim().toUpperCase(); $('logbook').close(); setUpLog(call); };
const STATE = { sent: ['Sent', 'Sent to your logging program. It does not confirm what it receives.'], nobody: ['Not sent', 'No logging program was listening at that address.'], failed: ['Not sent', 'The address in Settings could not be reached.'], off: ['Kept here', 'Sending to a logging program is off in Settings.'] };
const told = (call, state) => (state === 'sent' ? [logWhere(cfg.logHost) === 'all' ? `${call} is logged and sent to your network.` : `${call} is logged and sent to your logging program.`] : state === 'off' ? [`${call} is logged.`] : [`${call} is saved here, but ${state === 'nobody' ? 'no logging program was listening' : logWhere(cfg.logHost) === 'all' ? 'it could not be sent to your network' : 'your logging program could not be reached'}. ${logWhere(cfg.logHost) === 'all' ? `Check the network${onMac ? ', and that RigDeck is on under Privacy & Security, Local Network' : ''}` : 'Start it'}, then press Send.`, true]);
function paintLog() {
  $('lHead').textContent = contacts.length ? `Logged with RigDeck: ${contacts.length}` : 'Logged with RigDeck'; $('lExport').hidden = !contacts.length;
  $('lList').replaceChildren(...(contacts.length ? [...contacts].sort((a, b) => b.start - a.start).slice(0, 200).map((c) => {
    const [t, tip] = STATE[c.state] || STATE.off, again = el('button', { type: 'button', className: 'plain', textContent: c.state === 'sent' ? 'Send again' : 'Send', onclick: async () => { again.disabled = true; const r = await R.call('sendContact', c.id); setContacts(r.list); sayLog(...told(c.call, r.state)); paintLog(); } });
    const drop = el('button', { type: 'button', className: 'plain', textContent: 'Remove', onclick: async () => { if (drop.textContent === 'Remove') { drop.textContent = 'Sure?'; drop.classList.add('bad'); setTimeout(() => { drop.textContent = 'Remove'; drop.classList.remove('bad'); }, 4000); return; } setContacts(await R.call('dropContact', c.id)); paintLog(); paintStations(); paintMap(); } });
    return el('div', {}, el('b', { textContent: c.call }), el('span', { textContent: `${utcText(c.start)}` }), el('span', { textContent: `${(c.freq / 1e6).toFixed(3)} ${c.mode}` }), el('em', { textContent: t, title: tip, className: c.state === 'nobody' || c.state === 'failed' ? 'bad' : '' }), again, drop);
  }) : [el('p', { textContent: 'Nothing yet. Contacts you log are listed here' + (cfg.logSend ? ' and sent to your logging program.' : '.') })]));
}
$('openLog').onclick = () => openLog();
$('lCall').onchange = () => { const v = $('lCall').value.trim().toUpperCase(); if (v) fillLog(v); };
$('lSave').onclick = async () => {
  const f = parseFloat($('lFreq').value.replace(',', '.')), typed = $('lTime').value.trim(), t = /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(typed) ? Date.parse(typed.replace(' ', 'T') + ':00Z') : NaN, start = typed === utcText(logStart) ? logStart : t;
  $('lSave').disabled = true;
  const r = await R.call('logContact', { call: $('lCall').value, name: $('lName').value, grid: $('lGrid').value, sent: $('lSent').value, rcvd: $('lRcvd').value, freq: f * 1e6, mode: $('lMode').value, start, end: Date.now(), note: $('lNote').value });
  $('lSave').disabled = false;
  if (r.error) return sayLog(r.error, true);
  setContacts(r.list); const c = r.list[r.list.length - 1]; for (const id of ['lCall', 'lName', 'lGrid', 'lSent', 'lRcvd', 'lNote']) $(id).value = '';
  sayLog(...told(c.call, r.state)); paintLog(); paintStations(); paintMap();
};
$('lExport').onclick = async () => { if (await R.call('saveContacts').catch(() => { sayLog('The file could not be saved.', true); })) sayLog('Saved. Most logging programs, LoTW and QRZ can import this file.'); };
// Enter in a field logs the contact instead of closing the window.
$('logbook').querySelector('form').onsubmit = (e) => { if (e.submitter?.value !== 'cancel' || document.activeElement?.tagName === 'INPUT') { e.preventDefault(); if (!$('lSave').disabled) $('lSave').click(); } };
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); openLog(); } });
$('openAbout').onclick = () => $('about').showModal(); $('aNotice').onclick = $('wFull').onclick = () => R.call('notices');
$('openReport').onclick = () => { $('rOut').textContent = ''; $('report').showModal(); };
$('rSave').onclick = async () => {
  $('rSave').disabled = true;
  const r = await R.call('report', $('rNote').value, Object.fromEntries(CHECKS.map(([k]) => [k, $('rc-' + k).value]))).catch(() => ({ error: 'The report could not be made.' }));
  $('rSave').disabled = false;
  $('rOut').textContent = !r ? '' : r.error || `Saved as ${r.saved}. Now send that file to whoever gave you RigDeck.`;
};
$('openSettings').onclick = () => {
  document.querySelectorAll('#settings [data-lan]').forEach((n) => { n.hidden = ((m) => m.link !== 'lan' || m.family === 'flex')(online() ? M : picked()); });
  document.querySelectorAll('#settings [data-7700]').forEach((n) => { n.hidden = (online() ? M : picked()).id !== 'ic7700'; });
  for (const [id, cur] of [['sSpeaker', cfg.speaker], ['sMic', cfg.mic]]) if (!$(id).options.length) $(id).replaceChildren(el('option', { value: cur, textContent: cur ? 'Current choice' : 'System default' }));
  listDevices();
  $('sCall').value = cfg.call; $('sGrid').value = cfg.grid; $('sLog').checked = cfg.logSend; $('sLogHost').value = cfg.logHost; $('sLogWhere').value = logWhere(cfg.logHost); paintLogWhere(); $('sLogPort').value = cfg.logPort; $('sLogWay').value = cfg.logWay;
  $('sRx').value = cfg.rxRate; $('sTx').value = cfg.txRate; $('sTciOn').checked = cfg.tciOn; $('sTciPort').value = cfg.tciPort; $('sTciLan').checked = cfg.tciLan; $('sCatOn').checked = cfg.catOn; $('sCatPort').value = cfg.catPort; catAt(); $('sLimit').value = cfg.txLimitMin; $('sSpace').checked = cfg.spaceTalk; $('sUpdates').checked = cfg.updates; $('uSay').textContent = ''; $('sFun').checked = cfg.capFun; $('sVoices').checked = cfg.capVoices; $('sSmart').checked = cfg.capSmart; $('sCard').checked = cfg.capCard; $('sWork').value = cfg.capWork; $('sStrict').value = cfg.capStrict; paintCard(); $('capDrop').hidden = !cap.ready;
  $('sTot').value = S.txTimeout ?? 0; $('sTot').disabled = !online() || S.txTimeout === undefined;
  if (online() && S.maxRxRate !== undefined) { const k = [8, 12, 16, 24, 48]; $('rateNote').textContent = `This radio allows up to ${k[S.maxRxRate]} kHz receive and ${k[S.maxTxRate]} kHz transmit. Applies at the next connection.`; }
  $('settings').returnValue = ''; $('settings').showModal();
};
$('settings').onclose = async () => {
  if ($('settings').returnValue !== 'save') return;
  const old = cfg;
  cfg = await R.call('save', { updates: $('sUpdates').checked, call: $('sCall').value.toUpperCase().replace(/[^A-Z0-9/]/g, ''), grid: $('sGrid').value.trim().toUpperCase(), logSend: $('sLog').checked, logWay: $('sLogWay').value, logHost: $('sLogWhere').value === 'here' && logWhere($('sLogHost').value.trim()) !== 'here' ? '127.0.0.1' : $('sLogHost').value.trim(), logPort: num('sLogPort'), speaker: $('sSpeaker').value, mic: $('sMic').value, rxRate: num('sRx'), txRate: num('sTx'), tciOn: $('sTciOn').checked, tciPort: num('sTciPort'), tciLan: $('sTciLan').checked, catOn: $('sCatOn').checked, catPort: num('sCatPort'), txLimitMin: num('sLimit'), spaceTalk: $('sSpace').checked, capFun: $('sFun').checked, capVoices: $('sVoices').checked, capSmart: $('sSmart').checked, capCard: $('sCard').checked, capWork: num('sWork'), capStrict: num('sStrict') }); capRedo();
  if (!$('sTot').disabled && +$('sTot').value !== S.txTimeout) rig('set', 'txTimeout', +$('sTot').value);
  if (cfg.logHost !== $('sLogHost').value.trim()) notice('That logging program address was not saved. It looks like 192.168.1.20.');
  if ($('sGrid').value.trim() && cfg.grid !== $('sGrid').value.trim().toUpperCase()) notice('A grid square looks like EN53 or EN53AB.');
  paintShow(); paintMap(); paintUpdate();
  if (old.speaker !== cfg.speaker) out?.setSinkId(cfg.speaker).catch(() => notice('Could not switch to that speaker.'));
  paintCfg();
};

// ---------- live captions ----------
let cap = await R.call('captions'), capTall = false;
const capLines = new Map(), capLog = $('capLog'), capLow = () => capLog.scrollHeight - capLog.scrollTop - capLog.clientHeight < 40;
// Everyone heard. Voices of earlier conversations stay known here so that their lines keep name and color.
const voices = new Map(), COLORS = ['#8fd0ff', '#ffd27a', '#b5e88c', '#ffadc9', '#c8b5ff', '#ffb27d', '#7fe0cf', '#efeb90', '#ff9d94', '#aebfff', '#dcc09a', '#e6a6ff',
  '#4fa3e8', '#d99a1e', '#6fbf3f', '#f0619a', '#9474f0', '#e8772e', '#2fb3a0', '#c9c23a', '#e8554a', '#6f8cf5', '#b08a52', '#c45fe6'];
let people = { list: [], you: false };
// How many swear words, and what that has done to the radio.
const RANKS = [[20, '☢️', 'Full meltdown'], [10, '🔥', 'Radio on fire'], [5, '💥', 'Blown fuse'], [2, '⚡', 'Sparks flying'], [1, '💨', 'Slightly singed']];
const rudeTag = (n) => { const [, icon, rank] = RANKS.find(([x]) => n >= x); return el('span', { className: 'caprude', textContent: `${icon}${n}`, title: `${rank}: ${n} swear word${n === 1 ? '' : 's'} so far` }); };
const quietTag = () => el('span', { className: 'capquiet', textContent: 'no call', title: 'No call sign heard for a while. RigDeck may have missed it.' });
const TONGUES = { ar: 'Arabic', de: 'German', el: 'Greek', en: 'English', es: 'Spanish', fr: 'French', it: 'Italian', ja: 'Japanese', ko: 'Korean', nl: 'Dutch', pl: 'Polish', pt: 'Portuguese', vi: 'Vietnamese', zh: 'Chinese' };
const voiceName = (v) => [v.first, v.name].filter(Boolean).join(' ') || 'Voice ' + v.num;
const voiceTag = (id, line, part) => { const b = el('button', { type: 'button', className: 'capname' }); b.dataset.v = id; b.onclick = () => askWho(b.dataset.v, line, part); return b; };
function paintVoices(root = capLog) {
  for (const b of root.querySelectorAll('[data-v]')) { const v = voices.get(b.dataset.v); if (!v) continue; b.textContent = voiceName(v); b.title = v.sent ? 'The signal carried this call sign. Click to change the name.' : 'Click to change the name'; b.parentNode.style.setProperty('--who', COLORS[v.color % COLORS.length]); }
}
function paintPeople() {
  const shown = people.list.filter((v) => v.known || v.name || v.first), n = shown.length + (people.you ? 1 : 0);
  $('capWho').hidden = !n || !cfg.capVoices; $('capCount').textContent = n === 1 ? '1 person' : n + ' people';
  $('capCount').title = 'Counted by voice, so it can be off by one or two';
  $('capNames').replaceChildren(...shown.map((v) => el('span', {}, voiceTag(v.id), ...(v.silent && $('capCast').hidden ? [quietTag()] : []), ...(v.rude && cfg.capFun ? [rudeTag(v.rude)] : []))), ...(people.you ? [el('span', { className: 'you', textContent: cfg.call ? `${cfg.call} (you)` : 'You' })] : []));
  paintVoices($('capNames'));
}
const paintCast = (s) => { $('capCast').hidden = !s; $('capCast').lastChild.textContent = s ? s.name || 'Broadcast station' : ''; paintPeople(); };
R.onStation(paintCast); R.call('station').then(paintCast);
let asking = null;
function askWho(id, line, part) {
  const v = people.list.find((x) => x.id === id);
  if (!v) { const old = voices.get(id); if (old?.name) R.call('qrz', old.name); else notice('That conversation is over, so this voice can no longer be named.'); return; }
  asking = { ...v, line, part }; $('whoSplit').hidden = !line; const others = people.list.filter((x) => x.id !== id), calls = new Set();
  for (const n of capLines.values()) for (const s of n.line?.segs || []) for (const p of s.parts) if (p.call) calls.add(p.call.split('/')[0]);
  $('whoSay').textContent = v.mine ? 'You gave this voice its name.' : v.sent ? `${v.name} came with the signal itself, so it is certain.${v.first ? ` RigDeck heard the name ${v.first}.` : ''}` : v.name || v.first ? `RigDeck heard this voice say it is ${voiceName(v)}.` : 'RigDeck fills this in when the voice gives its name or call sign. You can type it yourself.';
  $('whoFirst').value = v.first; $('whoName').value = v.name; $('whoCalls').replaceChildren(...[...calls].map((c) => el('option', { value: c })));
  $('whoJoinRow').hidden = !others.length; $('whoJoin').replaceChildren(el('option', { value: '', textContent: 'Nobody else' }), ...others.map((x) => el('option', { value: x.id, textContent: voiceName(x) })));
  $('whoQrz').hidden = !v.name; $('whoIs').returnValue = ''; $('whoIs').showModal(); $('whoFirst').select();
}
$('whoIs').onclose = () => {
  if ($('whoIs').returnValue === 'split' && asking) return void R.call('splitVoice', asking.line, asking.part);
  if ($('whoIs').returnValue !== 'save' || !asking) return;
  const name = $('whoName').value.trim().toUpperCase(), first = $('whoFirst').value.trim();
  if ($('whoJoin').value) R.call('joinVoices', $('whoJoin').value, asking.id); else if (name !== asking.name || first !== asking.first) R.call('nameVoice', asking.id, name, first);
};
$('whoQrz').onclick = () => R.call('qrz', $('whoName').value.trim().toUpperCase());
R.onPeople((p) => {
  people = p; for (const v of p.list) voices.set(v.id, v);
  if (p.over && capLog.lastChild && !capLog.lastChild.matches('.capover')) { const low = capLow(); capLog.append(el('p', { className: 'capover', textContent: 'New conversation' + (freq() ? `, ${(freq() / 1e6).toFixed(3)} MHz` : '') })); if (low) capShow(); }
  paintPeople(); paintVoices();
});
// An earlier line turned out to be someone else.
R.onAgain((a) => { const n = capLines.get(a.id); if (!n) return; const low = capLow(); a.voices.forEach((v, i) => { if (n.line.segs[i]) n.line.segs[i].voice = v; }); capLine(n.line, true); if (low) capShow(); });
// A translated line carries a small tag; clicking it shows the words as they were spoken.
function tongueTag(s) {
  const b = el('button', { type: 'button', className: 'capfrom' }), paint = () => { b.textContent = s.open ? `${s.from} →` : s.lang.toUpperCase(); b.title = s.open ? 'Click to hide the original' : `Translated from ${TONGUES[s.lang]}. Click to see the original.`; };
  b.onclick = () => { s.open = !s.open; paint(); }; paint(); return b;
}
function paintCard() {
  for (const n of document.querySelectorAll('[data-smart]')) n.hidden = cap.better === null;
  const c = cap.card; $('cardSay').hidden = cap.better === null;
  $('cardSay').textContent = !c ? 'RigDeck times both on this computer and keeps the faster one.' : c.failed || c.error ? 'This graphics card did not work for captions. The processor is used.' : c.used ? `In use: ${(c.cpu / c.card).toFixed(1)} times as fast as the processor here.` : 'The processor is as fast or faster on this computer, so it is used.';
}
const capShow = () => { capLog.scrollTop = capLog.scrollHeight; $('capNew').hidden = true; };
function capLine(l, again) {
  const low = capLow();
  let n = capLines.get(l.id);
  if (!n) {
    n = el('p', {}, el('time', { textContent: new Date().toISOString().slice(11, 16) }), el('span')); capLines.set(l.id, n); capLog.append(n);
    if (capLines.size > 400) { const [k, old] = capLines.entries().next().value; old.remove(); capLines.delete(k); }
  }
  n.line = l; n.className = l.done ? '' : 'now';
  // Parts that follow each other and are the same person's read as one.
  let row = null; const rows = [];
  l.segs.forEach((s, i) => {
    if (!s.parts.length) return;
    const on = row && s.voice && row.voice === s.voice && cfg.capVoices; if (!on) rows.push(row = { voice: s.voice, div: el('div', {}, ...(s.voice && cfg.capVoices ? [voiceTag(s.voice, l.id, i), ' '] : [])) }); else row.div.append(' ');
    row.div.append(...(s.from ? [tongueTag(s)] : []), ...s.parts.map((p) => {
    if (p.call) { const b = el('button', { type: 'button', className: 'capcall', textContent: p.t, title: `Look up ${p.call} on QRZ.com` + (p.said ? `. Heard as "${p.said}"` : '') }); b.onclick = () => R.call('qrz', p.call); return b; }
    if (!p.fun) return p.t;
    if (!cfg.capFun) return p.said;
    const b = el('button', { type: 'button' }), paint = () => { b.className = p.open ? 'capfun open' : 'capfun'; b.title = p.open ? 'Click to cover it again' : 'Click to see the word that was heard'; if (p.open) { b.textContent = p.said; b.removeAttribute('aria-label'); } else { b.innerHTML = MISHAPS[p.t]; b.setAttribute('aria-label', `swear word, covered by a cartoon: ${p.t}`); } };
    b.onclick = () => { p.open = !p.open; paint(); }; paint();
    return b;
  }));
  });
  n.lastChild.replaceChildren(...rows.map((x) => x.div));
  paintVoices(n);
  if (low) capShow(); else if (!again) $('capNew').hidden = false;
}
const capRedo = () => { for (const n of capLines.values()) capLine(n.line); paintPeople(); };
function paintCap() {
  const on = cap.on && cap.ready, mb = (n) => Math.round(n / 1e6);
  $('capOn').classList.toggle('on', on); $('capOn').setAttribute('aria-pressed', on);
  $('capOn').textContent = cap.getting ? `Getting ${Math.floor(100 * cap.getting.done / cap.getting.total)}%` : 'Smart captioning';
  const was = $('caps').hidden; $('caps').hidden = !on; document.querySelector('main').classList.toggle('captall', on && capTall); document.body.classList.toggle('capped', on); if (was && on) requestAnimationFrame(capShow);
  $('capSay').textContent = cap.why === 'cw' ? 'Captions are for voice. For Morse, open the CW page.' : cap.why === 'data' ? 'Waiting for a voice mode' : cap.state === 'loading' ? 'Starting…' : cap.state !== 'on' ? '' : cap.sending ? 'Paused while you transmit' : 'Listening';
  $('capSay').classList.toggle('live', cap.state === 'on' && !cap.why && !cap.sending);
  const t = cap.state === 'on' && !cap.why && cap.smart === 'on' ? cap.tongue : null, name = t && (TONGUES[t.lang] || 'Unrecognized language');
  $('capTongue').hidden = !t; $('capTongue').classList.toggle('busy', !!t && !!t.doing && cap.translate);
  $('capTongue').lastChild.textContent = !t ? '' : t.doing === 'getting' ? `Getting ${name}…` : t.doing === 'on' && cap.translate ? `${name} → English` : name;
  $('capTongue').title = t?.lang === '?' ? 'RigDeck hears speech in a language it cannot read yet' : t?.doing && cap.translate ? 'Translating into English on this computer' : 'The language being spoken';
  $('capTrans').hidden = $('capBoost').hidden = true; if (cap.better) $('capTrans').hidden = false; if (cap.better === false || (cap.better && cap.missing)) $('capBoost').hidden = false;
  $('capBoost').title = cap.missing ? 'Windows lacks a free file from Microsoft that the second reader needs. Click to get it.' : 'Get the second reader, which makes far fewer mistakes';
  $('capTrans').setAttribute('aria-pressed', !!cap.translate); $('capTrans').classList.toggle('lit', !!cap.translate); $('capTrans').textContent = cap.translate ? 'Translate: on' : 'Translate: off';
  if (cap.better !== null && cap.state === 'on' && !cap.why && !cap.sending && cap.smart === 'loading') $('capSay').textContent = 'Listening, second reader starting…';
  $('capMany').hidden = cap.better === null; if ($('settings').open) paintCard();
  if (cap.state !== 'on') capLog.querySelectorAll('.now').forEach((n) => { n.className = ''; });
  capLog.style.fontSize = cfg.capSize + 'px';
  $('capSize').textContent = `about ${mb(cap.size)} MB`;
  $('capBar').hidden = !cap.getting; $('capGo').textContent = cap.getting ? 'Hide' : 'Download'; $('capNo').textContent = cap.getting ? 'Stop' : 'Not now';
  if (cap.getting) { const p = 100 * cap.getting.done / cap.getting.total; $('capBar').querySelector('i').style.cssText = `--red:100%;clip-path:inset(0 ${100 - p}% 0 0)`; $('capDone').textContent = cap.getting.unpack != null ? `Unpacking, ${Math.floor(100 * cap.getting.unpack)}%. Press Hide to keep using the radio.` : `${mb(cap.getting.done)} of ${mb(cap.getting.total)} MB. Press Hide to keep using the radio. Captions start by themselves when it is done.`; }
}
R.onCaptions((c) => { const got = cap.getting && !c.getting; cap = c; paintCap(); if (got && $('capGet').open) $('capGet').close(); });
R.onCaption(capLine);
// How hard the speech engine works: 28 seconds, the newest on the right.
const capUsed = [];
R.onLoad((m) => {
  const box = $('capLoad'); box.hidden = !m; if (!m) return void (capUsed.length = 0);
  const now = Math.min(100, m.first + (m.second || 0)); capUsed.push(now); if (capUsed.length > 28) capUsed.shift();
  const c = box.firstChild, g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  capUsed.forEach((v, i) => { const h = Math.max(2, c.height * v / 100); g.fillStyle = v > 85 ? '#ff9d94' : v > 60 ? '#ffd27a' : '#7fe0cf'; g.fillRect(c.width - 4 * (capUsed.length - i), c.height - h, 3, h); });
  box.lastChild.textContent = Math.round(now) + '%';
  box.title = `Speech engine: ${Math.round(now)}% of this computer's processor and ${(m.mem / 1e9).toFixed(1)} GB of memory.\nFirst reader and voices ${Math.round(m.first)}%` + (m.second === null ? '' : `, second reader and translation ${Math.round(m.second)}%`) + (m.card ? '\nThe graphics card is helping. Its own load is not counted here.' : '');
  box.setAttribute('aria-label', `Speech engine uses ${Math.round(now)}% of the processor`);
});
async function capTurn() {
  if (!cap.ready) { paintCap(); return void $('capGet').showModal(); }
  const r = await R.call('setCaptions', !cap.on); if (r) cfg = r; paintCap();
}
async function capSize(by) { cfg = await R.call('save', { capSize: clamp(cfg.capSize + by, 14, 56) }); const low = capLow(); paintCap(); if (low) capShow(); }
$('capOn').onclick = capTurn; $('capBoost').onclick = () => { if (!cap.missing) return $('capGet').showModal(); R.call('getRuntime'); notice('Your browser is getting a free file from Microsoft. Run it, then turn Smart captioning off and on.'); };
$('capTrans').onclick = async () => { const r = await R.call('translate', !cap.translate); if (r) cfg = r; };
$('capGo').onclick = () => { if (cap.getting) $('capGet').close(); else R.call('getCaptions'); };
$('capNo').onclick = () => { if (cap.getting) R.call('stopCaptions'); else $('capGet').close(); };
$('capLess').onclick = () => capSize(-4); $('capMore').onclick = () => capSize(4);
$('capTall').onclick = () => { capTall = !capTall; $('capTall').textContent = capTall ? 'Shrink' : 'Expand'; $('capTall').setAttribute('aria-pressed', capTall); paintCap(); requestAnimationFrame(capShow); };
$('capClear').onclick = () => { capLines.clear(); voices.clear(); capLog.replaceChildren(); $('capNew').hidden = true; R.call('forgetVoices'); };
const capText = () => [...capLines.values()].map((n) => n.firstChild.textContent + ' UTC  ' + n.line.segs.map((s) => (voices.has(s.voice) ? voiceName(voices.get(s.voice)) + ': ' : '') + s.parts.map((p) => (p.fun && cfg.capFun && !p.open ? `[${p.t}]` : p.fun ? p.said : p.t)).join('')).join(' / ')).join('\n');
$('capCopy').onclick = () => navigator.clipboard.writeText(capText()).then(() => notice('Captions copied.'), () => notice('Could not copy the captions.'));
$('capSave').onclick = async () => { if (!capLines.size) return notice('There are no captions to save yet.'); const r = await R.call('saveCaptions', `RigDeck captions, ${new Date().toISOString().slice(0, 10)}${freq() ? `, ${(freq() / 1e6).toFixed(3)} MHz` : ''}\n\n${capText()}\n`); if (r) notice(r.error || `Saved as ${r.saved}.`); };
$('capNew').onclick = capShow; capLog.onscroll = () => { if (capLow()) $('capNew').hidden = true; };
$('capDrop').onclick = async () => { const r = await R.call('removeCaptions'); if (r) cfg = r; $('capDrop').hidden = true; };

// ---------- drawing ----------
const dirty = new Set(); let queued = false;
function queueDraw() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; if (!M) return; const d = new Set(dirty); dirty.clear(); for (const c of controls) if (c.keys.some((k) => d.has(k))) c.draw(); if (d.has('unsupported')) paintNa(); }); }
function paintNa() { const no = new Set(S.unsupported); for (const c of controls) if (c.node.classList.contains('ctl')) c.node.classList.toggle('na', c.keys.length === 1 && no.has(c.keys[0])); }
function drawAll() { controls.forEach((c) => c.draw()); paintNa(); }
// Build everything that depends on which radio it is.
function build() {
  M = S.model;
  controls = controls.filter((c) => !c.per);
  building = true;
  buildPages(); drawMain = digits($('digA'), 'main'); drawSub = digits($('digB'), 'sub'); buildKeys(); buildGauges(); buildScope();
  building = false;
  scale();
}
R.onState((c) => {
  // A fresh connection: nothing known about the last radio applies any more.
  if (c.epoch !== undefined && c.epoch !== S.epoch) { endTuning(); for (const k in S) { delete S[k]; dirty.add(k); } Object.assign(S, c); if (M?.id !== S.model.id) build(); dirty.add('unsupported'); }
  if ('vfo' in c) endTuning();
  for (const k in tuning) if (k in c) { tuning[k].late = c[k]; delete c[k]; }
  Object.assign(S, c); for (const k in c) dirty.add(k); if ('link' in c) linkChanged(); queueDraw(); });
new ResizeObserver(() => { if (!M) return; scale(); drawAxis(); controls.find((c) => c.node.id === 'pass')?.draw(); }).observe(document.querySelector('main'));
const clock = () => { $('utc').textContent = new Date().toISOString().slice(11, 19) + ' UTC'; }; clock(); setInterval(clock, 1000);

const h = await R.call('hello');
Object.assign(S, h.state); cfg = h.settings;
askMe = !cfg.call || !cfg.grid; $('cCall').value = cfg.call; $('cGrid').value = cfg.grid;
const models = h.models;
for (const brand of ['Icom', 'Yaesu', 'Kenwood', 'FlexRadio']) { const g = el('optgroup', { label: brand }, ...models.filter((m) => m.brand === brand).map((m) => el('option', { value: m.id, textContent: `${brand === 'FlexRadio' ? '' : brand + ' '}${m.name}${{ all: '', receive: ' (receive tested)' }[m.tested] ?? ' (untested)'}` }))); $('cModel').append(g); }
$('cModel').append(el('optgroup', { label: 'Any other' }, ...models.filter((m) => m.family === 'plain').map((m) => el('option', { value: m.id, textContent: 'Other (sound interface)' }))));
$('ver').textContent = $('aVer').textContent = h.version;
build();
setTimeout(listDevices, 1500);
document.body.classList.add(h.platform === 'darwin' ? 'mac' : 'win');
if (h.problem) notice(h.problem);
newest = h.update;
showList(); paintCfg(); paintCap(); paintTci(h.tci); paintCat(h.cat); D = h.dsp; linkChanged(); drawAll(); paintDsp(); paintTape(h.tape); loadRecs();
if (online()) finish('now');
await splashDone;
if (!cfg.accepted) { $('wAgain').hidden = !cfg.agreed; $('welcome').showModal(); } else greet();
