'use strict';
// Records what you hear (and say), and reads recordings back for playing.
const fs = require('node:fs');
const path = require('node:path');
const { Resampler, floatToPcm } = require('./audio/resample');

const RATE = 16000, MAX_S = 30 * 60;
function header(bytes, rate = RATE) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + bytes, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(bytes, 40);
  return b;
}
function levels(f) {
  let peak = 0, sum = 0;
  for (const v of f) { const a = Math.abs(v); if (a > peak) peak = a; sum += v * v; }
  return { peak, rms: f.length ? Math.sqrt(sum / f.length) : 0 };
}
function format(b) {
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let f = null;
  for (let p = 12; p + 8 <= b.length;) {
    const id = b.toString('latin1', p, p + 4), n = b.readUInt32LE(p + 4);
    if (id === 'fmt ' && p + 24 <= b.length) f = { kind: b.readUInt16LE(p + 8), ch: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') return f && f.kind === 1 && f.bits === 16 && f.ch > 0 && f.ch < 9 && f.rate >= 4000 && f.rate <= 192000 ? { ...f, at: p + 8, n } : null;
    p += 8 + n + (n & 1);
  }
  return null;
}

class Tape {
  constructor(dir) { this.dir = dir; }
  get on() { return this.fd !== undefined; }
  get seconds() { return this.on ? this.bytes / 2 / RATE : 0; }

  start(source, label) {
    if (this.on) return;
    fs.mkdirSync(this.dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/(\d+-\d+-\d+)T(\d\d):(\d\d):(\d\d).*/, '$1 $2$3$4Z');
    let name = `${stamp} ${label}.wav`;
    for (let i = 2; fs.existsSync(path.join(this.dir, name)); i++) name = `${stamp} ${label} ${i}.wav`;
    this.fd = fs.openSync(path.join(this.dir, name), 'wx', 0o600);
    fs.writeSync(this.fd, header(0));
    Object.assign(this, { name, source, bytes: 0, marked: 0, conv: new Map() });
    return name;
  }
  // Returns the true level of what was written, for the meter.
  write(f, rate) {
    if (!this.on) return null;
    if (!this.conv.has(rate)) this.conv.set(rate, new Resampler(rate, RATE));
    const b = floatToPcm(this.conv.get(rate).process(f));
    fs.writeSync(this.fd, b, 0, b.length, 44 + this.bytes);
    this.bytes += b.length;
    // Keep the header true as we go, so a crash cannot spoil the recording.
    if (this.bytes - this.marked > RATE * 4) this._mark();
    return { ...levels(f), seconds: this.seconds, full: this.seconds >= MAX_S };
  }
  _mark() { fs.writeSync(this.fd, header(this.bytes), 0, 44, 0); this.marked = this.bytes; }
  stop() {
    if (!this.on) return null;
    const fd = this.fd, name = this.name;
    try { this._mark(); } finally { this.fd = undefined; fs.closeSync(fd); }
    if (!this.bytes) { fs.unlinkSync(path.join(this.dir, name)); return null; }
    return name;
  }

  list() {
    let names; try { names = fs.readdirSync(this.dir); } catch { return []; }
    return names.filter((n) => /\.wav$/i.test(n) && !n.startsWith('.') && !(this.on && n === this.name)).map((name) => {
      try {
        const file = path.join(this.dir, name), size = fs.statSync(file).size, b = Buffer.alloc(Math.min(size, 4096)), fd = fs.openSync(file, 'r');
        try { fs.readSync(fd, b, 0, b.length, 0); } finally { fs.closeSync(fd); }
        const f = format(b);
        return f && { name, seconds: Math.min(f.n, size - f.at) / 2 / f.ch / f.rate };
      } catch { return null; }
    }).filter(Boolean).sort((a, b) => (a.name < b.name ? 1 : -1));
  }
  // Only a plain name from our own folder, whatever the window sends.
  file(name) { return typeof name === 'string' && this.list().some((x) => x.name === name) ? path.join(this.dir, name) : null; }
  read(name, rate) { const r = this.load(name); return r && new Resampler(r.rate, rate).process(r.x); }
  // The sound just as it was saved, with its rate.
  load(name) {
    const file = this.file(name);
    if (!file) return null;
    const b = fs.readFileSync(file), f = format(b);
    if (!f) return null;
    const n = Math.floor(Math.min(f.n, b.length - f.at) / 2 / f.ch), x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = b.readInt16LE(f.at + i * 2 * f.ch) / 32768;
    return { rate: f.rate, x };
  }
}
module.exports = { Tape, levels, RATE };
