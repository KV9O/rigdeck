'use strict';
// One profile per radio: how to talk to it, what it has, and how its meters
// read. Commands and scales come from Hamlib's back ends and wfview's rig files
// (both open source), and for the IC-7700 from Icom's manual.
const C = require('./civ');

// ---------- bands ----------
const HF = C.BANDS.filter((b) => b.id <= 10);
const VHF = {
  2: { name: '2 m', lo: 144e6, hi: 148e6, home: 144200000, mode: 'USB' },
  70: { name: '70 cm', lo: 420e6, hi: 450e6, home: 432100000, mode: 'USB' },
  23: { name: '23 cm', lo: 1240e6, hi: 1300e6, home: 1296100000, mode: 'USB' }
};
const up = (map) => Object.entries(map).map(([k, id]) => ({ id, ...VHF[k] })).sort((a, b) => a.lo - b.lo);

// ---------- meter scales: [raw reading, value] ----------
const S = {
  icom: [[0, -54], [120, 0], [241, 60]],
  icom7610: [[0, -54], [11, -48], [21, -42], [34, -36], [50, -30], [59, -24], [75, -18], [93, -12], [103, -6], [124, 0], [145, 10], [160, 20], [183, 30], [204, 40], [222, 50], [246, 60]],
  yaesu: [[0, -54], [12, -48], [27, -42], [40, -36], [55, -30], [65, -24], [80, -18], [95, -12], [112, -6], [130, 0], [150, 10], [172, 20], [190, 30], [220, 40], [240, 50], [255, 60]],
  yaesuDefault: [[0, -54], [26, -42], [51, -30], [81, -18], [105, -9], [130, 0], [157, 12], [186, 25], [203, 35], [237, 50], [255, 60]],
  dx101: [[0, -60], [17, -54], [25, -48], [34, -42], [51, -36], [68, -30], [85, -24], [102, -18], [119, -12], [136, -6], [160, 0], [255, 60]],
  ts590: [[0, -60], [3, -48], [6, -36], [9, -24], [12, -12], [15, 0], [20, 20], [25, 40], [30, 60]],
  ts890: [[0, -54], [3, -48], [11, -36], [19, -24], [27, -12], [35, 0], [48, 20], [59, 40], [70, 60]]
};
const PO = {
  icom100: [[0, 0], [21, 5], [43, 10], [65, 15], [83, 20], [95, 25], [105, 30], [114, 35], [124, 40], [143, 50], [183, 75], [213, 100], [255, 120]],
  icom200: [[0, 0], [21, 10], [43, 20], [65, 30], [83, 40], [95, 50], [105, 60], [114, 70], [124, 80], [143, 100], [213, 200], [255, 220]],
  ft991: [[0, 0], [10, 0.8], [50, 8], [100, 26], [150, 54], [200, 92], [250, 140]],
  ft710: [[0, 0], [27, 5], [94, 25], [147, 50], [176, 75], [205, 100], [255, 110]],
  dx101: [[0, 0], [38, 5], [94, 25], [147, 50], [176, 75], [205, 100], [255, 110]],
  dx101mp: [[0, 0], [30, 5], [69, 20], [98, 40], [119, 60], [139, 80], [160, 100], [173, 120], [185, 140], [198, 160], [210, 180], [225, 200], [255, 210]],
  ts590: [[0, 0], [3, 5], [6, 10], [8, 15], [12, 25], [17, 50], [30, 100]],
  ts890: [[0, 0], [5, 5], [10, 10], [19, 25], [35, 50], [59, 100], [70, 150]]
};
const tenth = (t) => t.map(([r, v]) => [r, v / 10]);
const SWR = {
  icom: [[0, 1], [48, 1.5], [80, 2], [120, 3], [240, 6]],
  yaesu: [[0, 1], [26, 1.2], [52, 1.5], [89, 2], [126, 3], [173, 4], [236, 5], [255, 25]],
  yaesuDefault: [[0, 1], [12, 1], [39, 1.35], [65, 1.5], [89, 2], [242, 5]],
  ts590: [[0, 1], [6, 1.5], [12, 2], [18, 3], [30, 10]],
  ts890: [[0, 1], [11, 1.5], [23, 2], [35, 3], [70, 15]],
  ts990: [[0, 1], [7, 1.5], [36, 3], [43, 6], [70, 10]]
};
const YCOMP = [[0, 0], [40, 2.5], [60, 5], [85, 7.5], [135, 10], [150, 12.5], [175, 15], [195, 17.5], [220, 20]];

// ---------- gauges ----------
// `lin` spaces the marks evenly by value; without it the bar follows the raw
// reading, as the radio's own meter does. `rx` marks readings valid on receive.
const G = {
  alc: (to = 150) => ({ name: 'ALC', key: 'alcMeter', cal: 'alc', unit: '%', from: 0, to, ticks: [0, 50, 100], red: 100, hold: true }),
  amps: (to, ticks) => ({ name: 'Current', key: 'idMeter', cal: 'id', unit: ' A', dp: 1, from: 0, to, ticks, lin: true, hold: true }),
  volts: (from, to, ticks) => ({ name: 'Voltage', key: 'vdMeter', cal: 'vd', unit: ' V', dp: 1, from, to, ticks, lin: true, needle: true }),
  swr: () => ({ name: 'SWR', key: 'swrMeter', cal: 'swr', unit: '', dp: 1, from: 1, to: 3, ticks: [1, 1.5, 2, 3], red: 2 }),
  comp: (to, ticks) => ({ name: 'Comp', key: 'compMeter', cal: 'comp', unit: ' dB', from: 0, to, ticks, hold: true }),
  temp: () => ({ name: 'Temp', key: 'tempMeter', cal: 'temp', unit: ' °F', from: 32, to: 212, ticks: [32, 77, 122, 167, 212], lin: true, rx: true })
};
const car = [G.alc(), G.amps(25, [0, 5, 10, 15, 20, 25]), G.volts(10, 16, [10, 12, 14, 16]), G.swr(), G.comp(30, [0, 15, 30])];
const WATTS = { 10: [0, 1, 2, 5, 7.5, 10], 100: [0, 5, 10, 25, 50, 75, 100], 200: [0, 10, 20, 50, 100, 150, 200] };

// ---------- Icom ----------
const ICOM_MODES = ['LSB', 'USB', 'CW', 'CW-R', 'RTTY', 'RTTY-R', 'AM', 'FM'];
const FAST1 = { opts: [['Fast', 1], ['Mid', 2], ['Slow', 3]], fast: 1, normal: 2 };
const PRE = [['Off', 0], ['1', 1], ['2', 2]], steps = (...a) => a.map((v) => [v ? String(v) : 'Off', v]);
const MODERN = ['split', 'att', 'afGain', 'rfGain', 'squelch', 'nrLevel', 'pbtIn', 'pbtOut', 'cwPitch', 'rfPower', 'micGain', 'keySpeed', 'notchPos', 'compLevel', 'breakDelay', 'nbLevel', 'moniGain', 'voxGain', 'antiVox',
  'sMeter', 'poMeter', 'swrMeter', 'alcMeter', 'compMeter', 'vdMeter', 'idMeter', 'preamp', 'agc', 'nb', 'nr', 'autoNotch', 'comp', 'monitor', 'vox', 'breakIn', 'manualNotch', 'twinPeak', 'dialLock', 'filterShape', 'txWidth', 'filterWidth', 'ptt', 'tuner', 'ritOffset', 'rit', 'xit'];
const without = (...no) => MODERN.filter((k) => !no.includes(k));

// Where transmit audio comes from is a menu item whose address and codes differ by model.
function icom(id, name, civ, o) {
  const keys = o.params || MODERN, w = o.watts || 100;
  const params = Object.fromEntries(keys.map((k) => [k, C.PARAMS[k]]));
  const item = (bytes, codec) => [bytes, C.CODEC[codec]];
  if (o.src) { params.modOff = item(o.src.off, 'byte'); params.modData1 = item(o.src.data, 'byte'); params.usbModLevel = item(o.src.level, 'level'); }
  const agc = o.agc || FAST1;
  const controls = Object.fromEntries(keys.map((k) => [k, true]));
  Object.assign(controls, { agc: agc.opts, att: o.att || steps(0, 20), preamp: o.preamp || PRE, filter: true });
  if (o.ants) controls.ant = Array.from({ length: o.ants }, (_, i) => [String(i + 1), i]);
  if (o.src) Object.assign(controls, { modOff: o.src.opts, modData1: o.src.opts, usbModLevel: true });
  return {
    id, name, brand: 'Icom', family: 'civ', link: 'usb', civ, baud: o.baud || 115200, stopBits: 1, rts: false,
    x25: o.x25, noCw: !!o.noCw, cwNote: o.noCw && 'This radio has no command for typed CW.', dual: !!o.dual, dataCmd: o.dataCmd || [0x1a, 0x06], modes: o.modes || ICOM_MODES, bands: o.bands || HF, fmin: o.fmin || 30000, fmax: o.fmax || 6e7, watts: w, poTicks: WATTS[w], params, controls, agc,
    netSrc: o.src?.usb, scope: o.scope || null, gauges: o.gauges || car,
    cal: { s: S.icom, po: w === 10 ? tenth(PO.icom100) : w === 200 ? PO.icom200 : PO.icom100, swr: SWR.icom, alc: [[0, 0], [120, 100]], comp: [[0, 0], [130, 15], [241, 30]], vd: [[0, 0], [13, 10], [185, 13.8], [241, 16]], id: [[0, 0], [97, 10], [146, 15], [241, 25]], ...o.cal },
    setup: o.setup || (o.scope ? 'On the radio, in Set, Connectors, CI-V: set "CI-V USB Port" to Unlink from [REMOTE] and "CI-V USB Baud Rate" to 115200, or the band scope stays blank.' : 'Set the radio\'s CI-V baud rate to match the speed here.')
  };
}
const x05 = (a, b) => [0x1a, 0x05, a, b];
const MIC4 = [['Mic', 0], ['ACC', 1], ['Both', 2], ['USB', 3]];
const s160 = { max: 160 }, s200 = { max: 200 };
const FIFTY = [G.alc(), G.volts(40, 56, [40, 44, 48, 52, 56]), G.amps(15, [0, 5, 10, 15]), G.swr(), G.comp(30, [0, 15, 30])];

// `tested` says what someone has confirmed on a real radio: 'receive', or 'all' once
// tuning, modes, sound, transmitting, returning to receive and the meters have been.
// A model without it is shown as untested and asks for an acknowledgement first.
const IC7700 = {
  tested: 'all', id: 'ic7700', name: 'IC-7700', brand: 'Icom', family: 'civ', link: 'lan', civ: 0x74, x25: false, dual: false, dataCmd: [0x1a, 0x06],
  modes: ['LSB', 'USB', 'CW', 'CW-R', 'RTTY', 'RTTY-R', 'PSK', 'PSK-R', 'AM', 'FM'], bands: HF, fmin: 30000, fmax: 6e7, watts: 200, poTicks: [0, 25, 50, 100, 150, 200, 250],
  params: C.PARAMS, agc: { opts: [['Off', 0], ['Fast', 3], ['Mid', 2], ['Slow', 1]], off: 0, fast: 3, normal: 2 },
  controls: {
    ...Object.fromEntries(Object.keys(C.PARAMS).map((k) => [k, true])), filter: true,
    agc: [['Off', 0], ['Fast', 3], ['Mid', 2], ['Slow', 1]], att: [['Off', 0], ['6', 6], ['12', 12], ['18 dB', 18]], preamp: PRE,
    ant: [['1', 0], ['2', 1], ['3', 2], ['4', 3]], roofing: [['3 kHz', 2], ['6 kHz', 1], ['15 kHz', 0]],
    modOff: [['Mic', 0], ['ACC', 1], ['Both', 2], ['S/P', 3], ['Net', 4]], modData1: [['Mic', 0], ['ACC', 1], ['Both', 2], ['S/P', 3], ['Net', 4]]
  },
  netSrc: 4, scope: null, cal: C.CAL_7700,
  gauges: [G.alc(), G.amps(15, [0, 5, 10, 15]), G.volts(40, 56, [40, 44, 48, 52, 56]), G.swr(), G.comp(30, [0, 15, 30])],
  setup: 'On the radio, open Set, then Others: turn Network Control on, register a user under Network User1, then switch the radio off and on.'
};

// ---------- Yaesu and Kenwood: text commands ending in ";" ----------
// [command, digits, full scale] where the app keeps every slider as 0..255.
const num = (cmd, len, max = 255, min = 0) => ({ cmd, len, dec: (d) => Math.min(255, Math.round(+d / max * 255)), enc: (v) => Math.max(min, Math.round(v / 255 * max)) });
const code = (cmd, len = 1, dec = Number, enc = Number) => ({ cmd, len, dec, enc });
const on = (cmd, yes = '1', no = '0') => ({ cmd, len: 1, dec: (d) => d !== '0', enc: (v) => (v ? yes : no) });
const meter = (cmd, len) => ({ cmd, len, ro: 1, dec: Number });
const speed = (cmd) => ({ cmd, len: 3, dec: (d) => (+d - 6) / 42 * 255, enc: (v) => Math.max(4, Math.min(60, Math.round(6 + v / 255 * 42))) });

const YMODE = { 1: ['LSB', 0], 2: ['USB', 0], 3: ['CW', 0], 4: ['FM', 0], 5: ['AM', 0], 6: ['RTTY', 0], 7: ['CW-R', 0], 8: ['LSB', 1], 9: ['RTTY-R', 0], A: ['FM', 1], B: ['FM', 0], C: ['USB', 1], D: ['AM', 0], E: ['FM', 0], F: ['FM', 1] };
// FT-710 filter widths in Hz: SH01 and up. SH00 is the radio's own normal width, which the manual gives no number for.
// The manual lists none for RTTY, and AM and FM are fixed.
const FT710_WIDTHS = {
  voice: [300, 400, 600, 850, 1100, 1200, 1500, 1650, 1800, 1950, 2100, 2250, 2400, 2450, 2500, 2600, 2700, 2800, 2900, 3000, 3200, 3500, 4000],
  narrow: [50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 800, 1200, 1400, 1700, 2000, 2400, 3000, 3200, 3500, 4000]
};
// `status` radios say in RI0 whether the antenna tuner is still at work.
// `tune` is the AC digit that starts the antenna tuner: 3 on the FT-710, 2 on the others.
function yaesu(id, name, o) {
  const w = o.watts || 100;
  const cat = {
    afGain: num('AG0', 3), rfGain: num('RG0', 3), squelch: num('SQ0', 3, 100), micGain: num('MG', 3, 100), rfPower: num('PC', 3, w, 5), keySpeed: speed('KS'),
    cwPitch: { cmd: 'KP', len: 2, dec: (d) => Math.min(255, +d * 10 / 600 * 255), enc: (v) => Math.round(v / 255 * 60) },
    preamp: code('PA0'), att: code('RA0'), agc: code('GT0', 1, (d) => Math.min(4, +d)), nb: on('NB0'), nr: on('NR0'), autoNotch: on('BC0'), breakIn: code('BI'), vox: on('VX'), dialLock: on('LK'), moniGain: num('ML1', 3, 100),
    tuner: { cmd: 'AC', len: 3, dec: (d) => (d[2] === '0' ? 0 : d[2] === '1' ? 1 : 2), enc: (v) => '00' + (v === 2 ? (o.tune || 2) : v ? 1 : 0) },
    sMeter: meter('SM0', 3), compMeter: meter('RM3', 3), alcMeter: meter('RM4', 3), poMeter: meter('RM5', 3), swrMeter: meter('RM6', 3), idMeter: meter('RM7', 3), vdMeter: meter('RM8', 3)
  };
  if (o.temp) cat.tempMeter = meter('RM9', 3);
  if (o.widths) cat.filterWidth = { cmd: 'SH0', len: 3, dec: Number, enc: Number };
  return {
    id, name, brand: 'Yaesu', family: 'yaesu', link: 'usb', widths: o.widths, status: o.status, ids: o.ids, baud: 38400, stopBits: o.stopBits || 2, rts: true,
    modes: o.psk ? [...ICOM_MODES.slice(0, 6), 'PSK', 'AM', 'FM'] : ICOM_MODES, modeCodes: o.psk ? { ...YMODE, E: ['PSK', 0] } : YMODE, modeB: !o.old, vs: !o.old, st: !o.old,
    bands: o.bands || HF, fmin: 30000, fmax: o.fmax || 6e7, fdigits: 9, watts: w, poTicks: WATTS[w], cat, agc: { opts: [['Off', 0], ['Fast', 1], ['Mid', 2], ['Slow', 3], ['Auto', 4]], off: 0, fast: 1, normal: 4 },
    controls: {
      ...Object.fromEntries(Object.keys(cat).map((k) => [k, true])), split: true, agc: [['Off', 0], ['Fast', 1], ['Mid', 2], ['Slow', 3], ['Auto', 4]],
      preamp: [['IPO', 0], ['Amp 1', 1], ['Amp 2', 2]], att: o.old ? [['Off', 0], ['12 dB', 1]] : [['Off', 0], ['6', 1], ['12', 2], ['18 dB', 3]], breakIn: [['Off', 0], ['On', 1]]
    },
    scope: null, gauges: [G.alc(), G.amps(25, [0, 5, 10, 15, 20, 25]), G.volts(10, 16, [10, 12, 14, 16]), G.swr(), G.temp(), G.comp(20, [0, 10, 20])].filter((g) => !(o.temp ? g.key === 'vdMeter' : g.key === 'tempMeter')),
    cal: { s: S.yaesu, po: PO.ft710, swr: SWR.yaesu, alc: [[0, 0], [o.alc || 64, 100]], comp: YCOMP, vd: [[0, 0], [192, 13.8], [255, 18.3]], id: [[0, 0], [100, 10], [255, 25.5]], temp: [[0, 32], [255, 212]], ...o.cal },
    cwNote: 'Yaesu radios send typed CW from their own message memory 1, so this replaces whatever is stored there.',
    setup: 'Choose the "Enhanced" COM port and match the radio\'s CAT RATE menu. For computer audio, use a data mode with its source menu set to USB (REAR on some models).'
  };
}

const KMODE = { 1: ['LSB', 0], 2: ['USB', 0], 3: ['CW', 0], 4: ['FM', 0], 5: ['AM', 0], 6: ['RTTY', 0], 7: ['CW-R', 0], 9: ['RTTY-R', 0] };
const KDATA = { ...KMODE, A: ['PSK', 0], B: ['PSK-R', 0], C: ['LSB', 1], D: ['USB', 1], E: ['FM', 1], F: ['AM', 1] };
function kenwood(id, name, o) {
  const big = o.om, w = o.watts || 100, z = o.main0 ? '0' : '';
  const cat = {
    afGain: num('AG' + z, 3), rfGain: num('RG', 3), squelch: num('SQ' + z, 3), micGain: num('MG', 3, 100), rfPower: num('PC', 3, w, 5), keySpeed: speed('KS'), vox: on('VX'),
    tuner: { cmd: 'AC', len: 3, dec: (d) => (d[2] === '1' ? 2 : d[1] === '1' ? 1 : 0), enc: (v) => ['000', '110', '111'][v] },
    rit: on('RT'), xit: on('XT'), sMeter: meter('SM' + z, 4), ...o.cat
  };
  const rm = big ? { 1: 'alcMeter', 2: 'swrMeter', 3: 'compMeter', 4: 'idMeter', 5: 'vdMeter' } : { 1: 'swrMeter', 2: 'compMeter', 3: 'alcMeter' };
  const controls = { ...Object.fromEntries(Object.keys(cat).map((k) => [k, true])), split: true, ...o.controls };
  return {
    id, name, brand: 'Kenwood', family: 'kenwood', link: 'usb', ids: o.ids, baud: 115200, stopBits: 1, rts: true,
    modes: big && !o.noPsk ? [...ICOM_MODES.slice(0, 6), 'PSK', 'PSK-R', 'AM', 'FM'] : ICOM_MODES, modeCodes: big ? (o.noPsk ? Object.fromEntries(Object.entries(KDATA).filter(([k]) => !'AB'.includes(k))) : KDATA) : KMODE, modeB: big, om: big, fr: o.fr !== false, tb: !!o.tb,
    bands: HF, fmin: 30000, fmax: 6e7, fdigits: 11, watts: w, poTicks: WATTS[w], cat, rm, agc: { opts: controls.agc || [], off: 0, fast: 3, normal: 2 }, controls, scope: null, kyPrefix: big ? 'KY2' : 'KY ',
    gauges: big ? [G.alc(), G.amps(20, [0, 5, 10, 15, 20]), G.volts(10, 16, [10, 12, 14, 16]), G.swr(), G.comp(20, [0, 10, 20])].filter((g) => o.supply !== 50 || g.key !== 'vdMeter') : [G.alc(), G.swr(), G.comp(30, [0, 10, 20, 30])],
    cal: big ? { s: S.ts890, po: PO.ts890, swr: SWR.ts890, alc: [[0, 0], [35, 100], [70, 200]], comp: [[0, 0], [20, 10], [50, 20], [70, 25]], vd: [[0, 0], [60, 13.8], [65, 15], [70, 16.2]], id: [[0, 0], [70, 20]], ...o.cal }
      : { s: S.ts590, po: PO.ts590, swr: SWR.ts590, alc: [[0, 0], [15, 100], [30, 200]], comp: [[0, 0], [30, 30]], ...o.cal },
    setup: 'Match the speed here to the radio\'s USB baud rate menu. Computer audio goes out when a program or this app\'s microphone button starts the transmission.'
  };
}
// ---------- FlexRadio: named settings the radio reports by itself ----------
// Where each lives in the radio's reports, and the command that changes it.
const part = (on, field, dec, enc, cmd) => ({ on, field, dec, enc, cmd });
const pct = [(t) => Math.min(255, Math.round(+t * 2.55)), (v) => String(Math.round(Math.max(0, Math.min(255, v)) / 2.55))], flag = [(t) => t === '1', (v) => (v ? '1' : '0')];
const ofSlice = (field, [dec, enc], name = field) => part('slice', field, dec, enc, (t, n) => `slice set ${n} ${name}=${t}`);
const ofTx = (field, [dec, enc], name = field) => part('transmit', field, dec, enc, (t) => `transmit set ${name}=${t}`);
const ofCw = (field, dec, enc, name = field) => part('transmit', field, dec, enc, (t) => `cw ${name} ${t}`);
const FLEX_AGC = ['off', 'slow', 'med', 'fast'], ro = { ro: 1 };
const FLEX = {
  afGain: ofSlice('audio_level', pct), sdrSound: ofSlice('audio_mute', [(t) => (t === '1' ? 0 : 1), (v) => (v ? '0' : '1')]), agcT: ofSlice('agc_threshold', pct), squelch: ofSlice('squelch_level', pct), nbLevel: ofSlice('nb_level', pct), nrLevel: ofSlice('nr_level', pct),
  sql: ofSlice('squelch', flag), nb: ofSlice('nb', flag), nr: ofSlice('nr', flag), autoNotch: ofSlice('anf', flag), agc: ofSlice('agc_mode', [(t) => Math.max(0, FLEX_AGC.indexOf(t)), (v) => FLEX_AGC[v] || 'med']),
  rit: ofSlice('rit_on', flag), xit: ofSlice('xit_on', flag), ritOffset: part('slice', 'rit_freq', Number, (v) => String(Math.max(-9999, Math.min(9999, Math.round(v)))), (t, n) => `slice set ${n} rit_freq=${t} xit_freq=${t}`),
  dialLock: part('slice', 'lock', ...flag, (t, n) => `slice ${t === '1' ? 'lock' : 'unlock'} ${n}`),
  rfPower: ofTx('rfpower', pct), micGain: ofTx('mic_level', pct, 'miclevel'), comp: ofTx('speech_processor_enable', flag), vox: ofTx('vox_enable', flag), voxGain: ofTx('vox_level', pct), monitor: ofTx('sb_monitor', flag, 'mon'), moniGain: ofTx('mon_gain_sb', pct),
  keySpeed: ofCw('speed', (t) => Math.max(0, Math.min(255, (+t - 6) / 42 * 255)), (v) => String(Math.round(6 + v / 255 * 42)), 'wpm'), cwPitch: ofCw('pitch', (t) => Math.max(0, Math.min(255, (+t - 300) / 600 * 255)), (v) => String(Math.round((300 + v / 255 * 600) / 10) * 10)), breakIn: ofCw('break_in', (t) => +t, (v) => (v ? '1' : '0')),
  tuner: ro, split: ro, sMeter: ro, poMeter: ro, swrMeter: ro, vdMeter: ro, tempMeter: ro, lvlMeter: ro
};
const flex = (id, name, w) => ({
  id, name, brand: 'FlexRadio', family: 'flex', link: 'lan', modes: ['LSB', 'USB', 'CW', 'RTTY', 'AM', 'FM'], bands: HF, fmin: 30000, fmax: 5.4e7, watts: w, poTicks: w > 100 ? [0, 50, 100, 200, 300, 400, 500] : WATTS[100],
  params: FLEX, agc: { opts: FLEX_AGC, off: 0, fast: 3, normal: 2 }, scope: { max: 200 },
  controls: { ...Object.fromEntries(Object.keys(FLEX).filter((k) => !/Meter$/.test(k)).map((k) => [k, true])), agc: [['Off', 0], ['Slow', 1], ['Mid', 2], ['Fast', 3]], filter: [['Wide', 1], ['Normal', 2], ['Narrow', 3]], ant: [['ANT1', 0], ['ANT2', 1]], sdrSound: [['On', 1], ['Muted', 0]], breakIn: [['Off', 0], ['On', 1]] },
  // These readings already come in real units, so the scales only move them to a range from zero.
  gauges: [{ name: 'Level', key: 'lvlMeter', cal: 'lvl', unit: ' dB', from: -40, to: 10, ticks: [-40, -20, 0], red: 0, hold: true }, G.swr(), { ...G.volts(10, 16, [10, 12, 14, 16]), rx: true }, G.temp()],
  cal: { s: [[0, -54], [54, 0], [114, 60]], po: [[0, 0], [w * 1.2, w * 1.2]], swr: [[0, 1], [200, 3], [900, 10]], lvl: [[0, -40], [60, 20]], vd: [[0, 0], [200, 20]], temp: [[0, 32], [100, 212]] },
  setup: 'RigDeck works alongside SmartSDR or AetherSDR. Open yours first and connect it to the radio. RigDeck then follows the slice you select there.'
});

const K59 = { main0: true, cat: { preamp: code('PA'), att: code('RA', 2), nb: code('NB'), nr: code('NR') }, controls: { preamp: [['Off', 0], ['On', 1]], att: [['Off', 0], ['12 dB', 1]], nb: [['Off', 0], ['1', 1], ['2', 2]], nr: [['Off', 0], ['1', 1], ['2', 2]] } };
const KAGC = [['Off', 0], ['Slow', 1], ['Mid', 2], ['Fast', 3]];

// The same radio over its network connection, with the protocol the IC-7700 uses. `level` is the menu item
// for the strength of sound from the network, where the published lists agree on it.
const byNet = (m, way, level) => {
  const opt = m.controls.modOff.find(([n]) => n === 'LAN' || n === 'WLAN'), { usbModLevel, ...params } = m.params, { usbModLevel: _, ...controls } = m.controls;
  if (level) { params.lanModLevel = [level, C.CODEC.level]; controls.lanModLevel = true; }
  return { ...m, id: m.id + 'net', name: `${m.name} by ${way}`, link: 'lan', params, controls, netSrc: opt[1], ...(m.id === 'ic705' ? { tested: 'receive' } : {}),
    setup: way === 'Wi-Fi' ? 'On the radio, open Menu, Set, WLAN Set: turn WLAN on and join your network. Then in Remote Settings turn Network Control on and set a user ID and password under Network User1. The address is in WLAN Set too. Switch the radio off and on afterwards.'
      : 'On the radio, open Menu, Set, Network: turn Network Control on and set a user ID and password under Network User1. The IP address is there too. Switch the radio off and on afterwards.' };
};
const NET = { ic705: ['Wi-Fi', x05(0x01, 0x17)], ic7300mk2: ['network'], ic7610: ['network', x05(0x00, 0x90)], ic7760: ['network'], ic785x: ['network', x05(0x00, 0x62)], ic9700: ['network', x05(0x01, 0x14)] };
const LIST = [
  IC7700,
  icom('ic705', 'IC-705', 0xa4, { watts: 10, bands: [...HF, ...up({ 2: 13, 70: 14 })], fmax: 47e7, scope: s160, cal: { vd: [[0, 0], [13, 10], [185, 13.8], [210, 16]] }, gauges: [G.alc(), G.amps(4, [0, 1, 2, 3, 4]), G.volts(5, 16, [5, 8, 11, 14]), G.swr(), G.comp(30, [0, 15, 30])], src: { off: x05(0x01, 0x18), data: x05(0x01, 0x19), level: x05(0x01, 0x16), usb: 1, opts: [['Mic', 0], ['USB', 1], ['Both', 2], ['WLAN', 3]] } }),
  icom('ic7100', 'IC-7100', 0x88, { baud: 19200, bands: [...HF, ...up({ 2: 11, 70: 12 })], fmax: 47e7, att: steps(0, 12), params: without('ritOffset', 'rit', 'xit', 'twinPeak', 'filterShape'), src: { off: x05(0x00, 0x90), data: x05(0x00, 0x91), level: x05(0x00, 0x89), usb: 3, opts: MIC4 } }),
  icom('ic7200', 'IC-7200', 0x76, { noCw: true, baud: 19200, x25: false, dataCmd: [0x1a, 0x04], modes: ICOM_MODES.filter((m) => m !== 'FM'), preamp: [['Off', 0], ['On', 1]], params: without('compMeter', 'vdMeter', 'idMeter', 'ritOffset', 'rit', 'xit', 'twinPeak', 'filterShape', 'filterWidth', 'txWidth', 'monitor', 'moniGain'), gauges: [G.alc(), G.swr()], src: { off: [0x1a, 0x03, 0x23], data: [0x1a, 0x03, 0x24], level: [0x1a, 0x03, 0x25], usb: 3, opts: MIC4 } }),
  icom('ic7300', 'IC-7300', 0x94, { fmax: 74.8e6, scope: s160, src: { off: x05(0x00, 0x66), data: x05(0x00, 0x67), level: x05(0x00, 0x65), usb: 3, opts: [['Mic', 0], ['ACC', 1], ['M+A', 2], ['USB', 3], ['M+U', 4]] } }),
  icom('ic7300mk2', 'IC-7300MK2', 0xb6, { fmax: 74.8e6, scope: s160, src: { off: x05(0x00, 0x84), data: x05(0x00, 0x85), level: x05(0x00, 0x81), usb: 1, opts: [['Mic', 0], ['USB', 1], ['ACC', 2], ['M+U', 3], ['LAN', 5]] } }),
  icom('ic7600', 'IC-7600', 0x7a, { baud: 19200, x25: false, ants: 2, att: steps(0, 6, 12, 18), params: without('compMeter', 'vdMeter', 'idMeter'), gauges: [G.alc(), G.swr()], src: { off: [0x1a, 0x05, 0x00, 0x30], data: [0x1a, 0x05, 0x00, 0x31], level: [0x1a, 0x05, 0x00, 0x29], usb: 3, opts: MIC4 } }),
  icom('ic7610', 'IC-7610', 0x98, { dual: true, ants: 2, scope: s200, att: steps(0, 6, 12, 18, 30), modes: [...ICOM_MODES.slice(0, 6), 'PSK', 'PSK-R', 'AM', 'FM'], cal: { s: S.icom7610, vd: [[0, 0], [151, 10], [185, 13.8], [211, 16]], id: [[0, 0], [77, 10], [165, 20], [241, 30]] }, src: { off: x05(0x00, 0x91), data: x05(0x00, 0x92), level: x05(0x00, 0x89), usb: 3, opts: [['Mic', 0], ['ACC', 1], ['M+A', 2], ['USB', 3], ['M+U', 4], ['LAN', 5]] } }),
  icom('ic7760', 'IC-7760', 0xb2, { dual: true, ants: 4, watts: 200, scope: s200, att: steps(0, 6, 12, 18, 30), modes: [...ICOM_MODES.slice(0, 6), 'PSK', 'PSK-R', 'AM', 'FM'], gauges: FIFTY, cal: { s: S.icom7610, vd: [[0, 0], [151, 44], [180, 48], [211, 52]], id: [[0, 0], [77, 5], [165, 10], [241, 15]] }, src: { off: x05(0x01, 0x29), data: x05(0x01, 0x30), level: x05(0x01, 0x25), usb: 1, opts: [['Mic', 0], ['USB', 1], ['ACC', 3], ['M+U', 4], ['LAN', 9]] } }),
  icom('ic785x', 'IC-7850 / 7851', 0x8e, { dual: true, ants: 4, watts: 200, scope: s200, att: steps(0, 6, 12, 18, 21), modes: [...ICOM_MODES.slice(0, 6), 'PSK', 'PSK-R', 'AM', 'FM'], gauges: FIFTY, cal: { vd: [[0, 0], [151, 44], [180, 48], [211, 52]], id: [[0, 0], [165, 10], [241, 15]] }, src: { off: x05(0x00, 0x63), data: x05(0x00, 0x64), level: x05(0x00, 0x61), usb: 8, opts: [['Mic', 0], ['ACC A', 1], ['ACC B', 2], ['USB', 8], ['LAN', 9]] } }),
  icom('ic9100', 'IC-9100', 0x7c, { baud: 19200, x25: false, ants: 2, bands: [...HF, ...up({ 2: 11, 70: 12, 23: 13 })], fmax: 1.32e9, params: without('vdMeter', 'idMeter', 'ritOffset', 'rit', 'xit', 'filterShape', 'twinPeak'), gauges: [G.alc(), G.swr(), G.comp(30, [0, 15, 30])], src: { off: x05(0x00, 0x56), data: x05(0x00, 0x57), level: x05(0x00, 0x54), usb: 3, opts: MIC4 } }),
  icom('ic9700', 'IC-9700', 0xa2, { dual: true, bands: up({ 2: 1, 70: 2, 23: 3 }), fmin: 144e6, fmax: 1.3e9, scope: s160, att: steps(0, 10), preamp: [['Off', 0], ['Int', 1], ['Ext', 2], ['Both', 3]], params: without('tuner', 'xit'), cal: { id: [[0, 0], [121, 10], [241, 20]] }, src: { off: x05(0x01, 0x15), data: x05(0x01, 0x16), level: x05(0x01, 0x13), usb: 3, opts: [['Mic', 0], ['ACC', 1], ['M+A', 2], ['USB', 3], ['M+U', 4], ['LAN', 5]] } }),
  yaesu('ft991', 'FT-991 / 991A', { ids: ['0570', '0670'], old: true, bands: [...HF, ...up({ 2: 15, 70: 16 })], fmax: 47e7, cal: { po: PO.ft991, swr: SWR.yaesuDefault } }),
  { ...yaesu('ft710', 'FT-710', { ids: ['0800'], stopBits: 1, psk: true, tune: 3, status: true, widths: FT710_WIDTHS, cal: { id: [[0, 0], [53, 5], [65, 6], [78, 7], [86, 8], [98, 9], [107, 10], [255, 26]] } }), tested: 'all' },
  yaesu('ftdx10', 'FTDX10', { ids: ['0761'], psk: true, cal: { s: S.yaesuDefault } }),
  yaesu('ftdx101d', 'FTDX101D', { ids: ['0681'], psk: true, temp: true, alc: 121, cal: { s: S.dx101, po: PO.dx101 } }),
  yaesu('ftdx101mp', 'FTDX101MP', { ids: ['0682'], psk: true, temp: true, alc: 121, watts: 200, cal: { s: S.dx101, po: PO.dx101mp } }),
  kenwood('ts590s', 'TS-590S', { ...K59, ids: ['021'] }),
  kenwood('ts590sg', 'TS-590SG', { ...K59, ids: ['023'], cat: { ...K59.cat, agc: code('GC') }, controls: { ...K59.controls, agc: KAGC } }),
  kenwood('ts890s', 'TS-890S', { ids: ['024'], om: true, tb: true, cat: { preamp: code('PA'), att: code('RA'), agc: code('GC'), nr: code('NR') }, controls: { agc: KAGC, preamp: PRE, att: [['Off', 0], ['6', 1], ['12', 2], ['18 dB', 3]], nr: [['Off', 0], ['1', 1], ['2', 2]] } }),
  kenwood('ts990s', 'TS-990S', { ids: ['022'], om: true, noPsk: true, tb: true, fr: false, main0: true, watts: 200, supply: 50, cat: {}, cal: { swr: SWR.ts990, po: [[0, 0], [70, 200]] } }),
  { ...flex('flex6000', 'FLEX-6000 / 8000', 100), tested: 'all', testedNote: 'Tested on the 6000 series. Nobody has tried an 8000 yet: start with a dummy load and low power.' },
  flex('flexaurora', 'Aurora', 500),
  // Any other transceiver through a sound interface. Nothing can be read from it, so it has no meters and no controls.
  { id: 'other', name: 'Other radio', brand: '', family: 'plain', link: 'usb', baud: 9600, modes: ['LSB', 'USB', 'CW', 'RTTY', 'AM', 'FM'], bands: [...HF, ...up({ 2: 13, 70: 14 })], fmin: 100000, fmax: 47e7, watts: 100, poTicks: WATTS[100], params: {}, controls: {}, scope: null, gauges: [], noCw: true,
    cal: { s: [[0, -54], [255, 60]], po: [[0, 0], [255, 100]] },
    setup: 'For any radio on a sound interface, such as a SignaLink or Digirig. Voice keying suits interfaces that transmit when they hear sound. RTS or DTR suits those with a keying port. You tune the radio by hand.' }
].flatMap((m) => {
  if (!NET[m.id]) return [m];
  return [{ ...m, setup: `${m.setup} To connect without a cable, choose ${m.name} by ${NET[m.id][0]} in the list above.` }, byNet(m, ...NET[m.id])];
});
const MODELS = Object.fromEntries(LIST.map((m) => [m.id, m]));

// What the window needs: plain data, no functions.
const PLAIN = ['id', 'name', 'brand', 'family', 'link', 'baud', 'modes', 'bands', 'fmin', 'fmax', 'watts', 'poTicks', 'controls', 'netSrc', 'scope', 'gauges', 'cal', 'widths', 'setup', 'cwNote', 'modeB', 'tested', 'testedNote'];
const profile = (m) => JSON.parse(JSON.stringify(Object.fromEntries(PLAIN.map((k) => [k, m[k]]))));

module.exports = { MODELS, LIST, profile };
