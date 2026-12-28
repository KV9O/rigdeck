'use strict';
// CI-V commands. The table is the IC-7700's; other Icoms use parts of it
// (see models.js). From Icom's instruction manual (A-6612H, section 14)
// and the V1.10 and V2.00 firmware notes.
const MODES = { LSB: 0x00, USB: 0x01, AM: 0x02, CW: 0x03, RTTY: 0x04, FM: 0x05, 'CW-R': 0x07, 'RTTY-R': 0x08, PSK: 0x12, 'PSK-R': 0x13 };
const MODE_NAMES = Object.fromEntries(Object.entries(MODES).map(([k, v]) => [v, k]));

const toBcd = (n) => ((Math.floor(n / 10) % 10) << 4) | (n % 10);
const fromBcd = (b) => (b >> 4) * 10 + (b & 15);

const level = {
  enc: (v) => { const n = Math.max(0, Math.min(255, Math.round(v))); return [toBcd(Math.floor(n / 100)), toBcd(n % 100)]; },
  dec: (d) => fromBcd(d[0]) * 100 + fromBcd(d[1]),
  len: 2
};
const byte = { enc: (v) => [toBcd(Math.round(Number(v)))], dec: (d) => fromBcd(d[0]), len: 1 };
const flag = { enc: (v) => [v ? 1 : 0], dec: (d) => d[0] !== 0, len: 1 };
const offset = {   // RIT/∂TX: 10/1 Hz, 1k/100 Hz, sign
  enc: (v) => { const n = Math.min(9999, Math.abs(Math.round(v))); return [toBcd(n % 100), toBcd(Math.floor(n / 100)), v < 0 ? 1 : 0]; },
  dec: (d) => (fromBcd(d[0]) + fromBcd(d[1]) * 100) * (d[2] ? -1 : 1),
  len: 3
};

// key: [command bytes, codec, options]. ro = read only, meter = polled fast.
const PARAMS = {
  split:       [[0x0f], flag],
  att:         [[0x11], byte],
  afGain:      [[0x14, 0x01], level],
  rfGain:      [[0x14, 0x02], level],
  squelch:     [[0x14, 0x03], level],
  apfPos:      [[0x14, 0x05], level],
  nrLevel:     [[0x14, 0x06], level],
  pbtIn:       [[0x14, 0x07], level],
  pbtOut:      [[0x14, 0x08], level],
  cwPitch:     [[0x14, 0x09], level],
  rfPower:     [[0x14, 0x0a], level],
  micGain:     [[0x14, 0x0b], level],
  keySpeed:    [[0x14, 0x0c], level],
  notchPos:    [[0x14, 0x0d], level],
  compLevel:   [[0x14, 0x0e], level],
  breakDelay:  [[0x14, 0x0f], level],
  nbLevel:     [[0x14, 0x12], level],
  digiSelPos:  [[0x14, 0x13], level],
  drive:       [[0x14, 0x14], level],
  moniGain:    [[0x14, 0x15], level],
  voxGain:     [[0x14, 0x16], level],
  antiVox:     [[0x14, 0x17], level],
  sqlOpen:     [[0x15, 0x01], flag, { ro: 1, meter: 'rx' }],
  sMeter:      [[0x15, 0x02], level, { ro: 1, meter: 'rx' }],
  poMeter:     [[0x15, 0x11], level, { ro: 1, meter: 'tx' }],
  swrMeter:    [[0x15, 0x12], level, { ro: 1, meter: 'tx' }],
  alcMeter:    [[0x15, 0x13], level, { ro: 1, meter: 'tx' }],
  compMeter:   [[0x15, 0x14], level, { ro: 1, meter: 'tx' }],
  vdMeter:     [[0x15, 0x15], level, { ro: 1, meter: 'tx' }],
  idMeter:     [[0x15, 0x16], level, { ro: 1, meter: 'tx' }],
  preamp:      [[0x16, 0x02], byte],
  agc:         [[0x16, 0x12], byte],          // manual p.14-4: 0 off, 1 slow, 2 mid, 3 fast
  nb:          [[0x16, 0x22], flag],
  apf:         [[0x16, 0x32], byte],
  nr:          [[0x16, 0x40], flag],
  autoNotch:   [[0x16, 0x41], flag],
  comp:        [[0x16, 0x44], flag],
  monitor:     [[0x16, 0x45], flag],
  vox:         [[0x16, 0x46], flag],
  breakIn:     [[0x16, 0x47], byte],
  manualNotch: [[0x16, 0x48], flag],
  digiSel:     [[0x16, 0x4e], flag],
  twinPeak:    [[0x16, 0x4f], flag],
  dialLock:    [[0x16, 0x50], flag],
  roofing:     [[0x16, 0x55], byte],          // 0 15k, 1 6k, 2 3k (V1.10)
  filterShape: [[0x16, 0x56], byte],
  notchWidth:  [[0x16, 0x57], byte],
  txWidth:     [[0x16, 0x58], byte],
  filterWidth: [[0x1a, 0x03], byte],
  lanModLevel: [[0x1a, 0x05, 0x01, 0x92], level],
  modOff:      [[0x1a, 0x05, 0x00, 0x32], byte],   // 4 = LAN (V2.00)
  modData1:    [[0x1a, 0x05, 0x00, 0x33], byte],
  cwSide:      [[0x1a, 0x05, 0x00, 0x91], byte],   // CW normal side: 0 LSB, 1 USB
  txTimeout:   [[0x1a, 0x05, 0x01, 0x90], byte],
  maxRxRate:   [[0x1a, 0x05, 0x02, 0x04], byte, { ro: 1 }],
  netTxAudio:  [[0x1a, 0x05, 0x02, 0x06], flag, { ro: 1 }],
  maxTxRate:   [[0x1a, 0x05, 0x02, 0x07], byte, { ro: 1 }],
  ptt:         [[0x1c, 0x00], flag],
  tuner:       [[0x1c, 0x01], byte],
  ritOffset:   [[0x21, 0x00], offset],
  rit:         [[0x21, 0x01], flag],
  xit:         [[0x21, 0x02], flag]
};

function encodeFreq(hz) {
  let n = Math.round(hz);
  const out = [];
  for (let i = 0; i < 5; i++) { out.push(toBcd(n % 100)); n = Math.floor(n / 100); }
  return out;
}
function decodeFreq(d) {
  let hz = 0;
  for (let i = 4; i >= 0; i--) hz = hz * 100 + fromBcd(d[i]);
  return hz;
}

const frame = (to, from, body) => Buffer.from([0xfe, 0xfe, to, from, ...body, 0xfd]);

// Splits a byte run into frames; tolerates partial frames across packets.
class FrameReader {
  constructor() { this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    for (;;) {
      const end = this.buf.indexOf(0xfd);
      if (end < 0) break;
      let start = this.buf.lastIndexOf(0xfe, end);
      const f = this.buf.subarray(start + 1, end);
      if (start >= 1 && this.buf[start - 1] === 0xfe && f.length >= 3) {
        out.push({ to: f[0], from: f[1], body: Buffer.from(f.subarray(2)) });
      }
      this.buf = this.buf.subarray(end + 1);
    }
    if (this.buf.length > 2048) this.buf = Buffer.alloc(0);
    return out;
  }
}

function parseParam(body, params = PARAMS) {
  for (const [key, [cmd, codec]] of Object.entries(params)) {
    if (body.length === cmd.length + codec.len && cmd.every((c, i) => body[i] === c)) {
      return [key, codec.dec(body.subarray(cmd.length))];
    }
  }
  return null;
}

// Radios with a list of widths: the one for this mode, or null where the width is fixed or unknown.
const widthsFor = (widths, mode, data) => (['LSB', 'USB'].includes(mode) ? (data ? widths.narrow : widths.voice) : ['CW', 'CW-R', 'PSK'].includes(mode) ? widths.narrow : null);
const nearest = (list, hz) => list.reduce((best, w, i) => (Math.abs(w - hz) < Math.abs(list[best] - hz) ? i : best), 0) + 1;
function widthHz(mode, index) {
  if (mode === 'FM') return null;
  if (mode === 'AM') return 200 * (index + 1);
  return index < 10 ? 50 * (index + 1) : 600 + (index - 10) * 100;
}
function widthIndex(mode, hz) {
  if (mode === 'AM') return Math.max(0, Math.min(49, Math.round(hz / 200) - 1));
  const i = hz <= 550 ? Math.round(hz / 50) - 1 : Math.round(hz / 100) + 4;
  return Math.max(0, Math.min(mode.startsWith('RTTY') ? 31 : 40, i));
}

// Piecewise meter calibration (Hamlib ic7700.c, taken from the manual).
const CAL = {
  s:    [[0, -54], [120, 0], [241, 60]],
  po:   [[0, 0], [143, 100], [212, 200], [255, 250]],
  swr:  [[0, 1], [48, 1.5], [80, 2], [120, 3], [240, 6]],
  alc:  [[0, 0], [120, 100]],
  comp: [[0, 0], [130, 15], [241, 30]],
  vd:   [[0, 0], [151, 44], [180, 48], [211, 52]],
  id:   [[0, 0], [165, 10], [241, 15]]
};
function calibrate(which, raw, cal = CAL) {
  const t = cal[which];
  for (let i = 1; i < t.length; i++) {
    if (raw <= t[i][0] || i === t.length - 1) {
      const [x0, y0] = t[i - 1], [x1, y1] = t[i];
      return y0 + (raw - x0) * (y1 - y0) / (x1 - x0);
    }
  }
}

const BANDS = [
  { id: 1, name: '160', lo: 1800000, hi: 1999999, home: 1840000, mode: 'LSB' },
  { id: 2, name: '80', lo: 3400000, hi: 4099999, home: 3750000, mode: 'LSB' },
  { id: 3, name: '40', lo: 6900000, hi: 7499999, home: 7150000, mode: 'LSB' },
  { id: 4, name: '30', lo: 9900000, hi: 10499999, home: 10120000, mode: 'CW' },
  { id: 5, name: '20', lo: 13900000, hi: 14499999, home: 14200000, mode: 'USB' },
  { id: 6, name: '17', lo: 17900000, hi: 18499999, home: 18130000, mode: 'USB' },
  { id: 7, name: '15', lo: 20900000, hi: 21499999, home: 21250000, mode: 'USB' },
  { id: 8, name: '12', lo: 24400000, hi: 25099999, home: 24950000, mode: 'USB' },
  { id: 9, name: '10', lo: 28000000, hi: 29999999, home: 28400000, mode: 'USB' },
  { id: 10, name: '6', lo: 50000000, hi: 54000000, home: 50125000, mode: 'USB' },
  { id: 12, name: 'GEN', lo: 0, hi: 60000000, home: 15000000, mode: 'AM' }
];

module.exports = { CODEC: { byte, level, flag, offset }, CAL_7700: CAL, MODES, MODE_NAMES, PARAMS, BANDS, toBcd, fromBcd, encodeFreq, decodeFreq, frame, FrameReader, parseParam, widthsFor, nearest, widthHz, widthIndex, calibrate };
