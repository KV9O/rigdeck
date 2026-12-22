'use strict';
// The network side of a FlexRadio: text commands over TCP, and VITA-49 packets over
// UDP for sound, meters and the band picture. The protocol is documented by FlexRadio
// (github.com/flexradio/smartsdr-api-docs); packet layouts were checked against Hamlib.
const net = require('node:net'), dgram = require('node:dgram');
const { EventEmitter } = require('node:events');

const RATE = 24000, PAIRS = 128;          // sound: 128 left and right pairs a packet
const TCP = 4992, VITA = 4991, FIND = 4992;
const OUI = 0x001c2d, INFO = 0x534c, KIND = { AUDIO: 0x03e3, AUDIO16: 0x0123, METER: 0x8002, IQ: 0x02e3, FOUND: 0xffff };
const LEAD_MS = 40;                       // sound kept ahead at the radio, so a late timer is not heard

// ---- packets -----------------------------------------------------------------
function unpack(b) {
  if (b.length < 16) return null;
  const h = b.readUInt32BE(0), type = h >>> 28;
  let at = 4, stream = 0, kind = 0;
  if (type === 1 || type === 3) { stream = b.readUInt32BE(at); at += 4; }
  if (h & 0x08000000) { if (b.length < at + 8 || (b.readUInt32BE(at) & 0xffffff) !== OUI) return null; kind = b.readUInt16BE(at + 6); at += 8; }
  if ((h >>> 22) & 3) at += 4;
  if ((h >>> 20) & 3) at += 8;
  // The header gives the size in words; anything after that is not ours to read.
  const end = Math.min(b.length, (h & 0xffff) * 4 || b.length) - (h & 0x04000000 ? 4 : 0);
  return end < at ? null : { stream, kind, count: (h >>> 16) & 15, data: b.subarray(at, end) };
}
function pack(kind, stream, count, data, type = 1) {
  const stamped = type === 1, head = stamped ? 28 : 16, size = Math.ceil((head + data.length) / 4) * 4, b = Buffer.alloc(size);
  b.writeUInt32BE(((type << 28) | 0x08000000 | (stamped ? 0x00d00000 : 0) | ((count & 15) << 16) | (size / 4)) >>> 0, 0);
  b.writeUInt32BE(stream >>> 0, 4); b.writeUInt32BE(OUI, 8); b.writeUInt16BE(INFO, 12); b.writeUInt16BE(kind, 14);
  data.copy(b, head);
  return b;
}
// "a=1 b=two" to { a: '1', b: 'two' }. The radio writes spaces inside a value as 0x7f or an underscore.
const fields = (text) => Object.fromEntries(text.split(' ').map((p) => [p, p.indexOf('=')]).filter(([, i]) => i > 0).map(([p, i]) => [p.slice(0, i), p.slice(i + 1).replace(/\x7f/g, ' ')]));

// ---- finding radios -------------------------------------------------------------
// Every Flex announces itself about once a second. This only listens.
function findFlex(ms = 2500, port = FIND) {
  return new Promise((done) => {
    const found = new Map(), s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const end = () => { clearTimeout(timer); try { s.close(); } catch { /* closed */ } done([...found.values()]); };
    const timer = setTimeout(end, ms);
    s.on('error', end);
    s.on('message', (b, from) => {
      const p = unpack(b);
      if (p?.kind !== KIND.FOUND) return;
      const f = fields(p.data.toString('latin1').replace(/\0/g, ''));
      const host = net.isIPv4(f.ip) ? f.ip : from.address, clean = (t) => String(t || '').replace(/_/g, ' ').replace(/[^\x20-\x7e]/g, '').slice(0, 40);
      found.set(host, { host, model: clean(f.model) || 'FlexRadio', name: clean(f.nickname || f.name) });
    });
    s.bind(port);
  });
}

class FlexLink extends EventEmitter {
  constructor({ host, port = TCP, vita = VITA }) {
    super();
    Object.assign(this, { host: String(host || '').trim(), port, vita, seq: 0, waiting: new Map(), text: '', txCount: 0, lost: 0, left: [], rx: 0, tx: 0, iq: 0, seen: null, gotAudio: 0, gotBand: 0, packets: 0 });
    this.info = { canTx: true, rxRate: RATE, txRate: RATE };
  }

  async connect() {
    if (!this.host) throw new Error("Type your radio's address, or choose it from the list.");
    const udp = this.udp = dgram.createSocket('udp4');
    udp.on('error', () => {});
    udp.on('message', (b) => { const p = unpack(b); if (p) this._packet(p); });
    await new Promise((res, rej) => { udp.once('error', rej); udp.bind(0, res); });
    if (this.done) return this._shut();
    const c = this.tcp = net.connect({ host: this.host, port: this.port, family: 4 });
    c.setNoDelay(true); c.setEncoding('latin1');
    c.on('data', (t) => this._text(t));
    c.on('error', (e) => this._fail(this.handle ? 'The connection to the radio was lost. Check the network and that the radio is on.'
      : e.code === 'ECONNREFUSED' ? 'Something is at that address, but it does not answer like a FlexRadio. Check the address.' : 'No radio answered at that address. Check the address, the network, and that the radio is on.'));
    c.on('close', () => this._fail('The radio closed the connection.'));
    this.slow = setTimeout(() => { if (!this.handle) this._fail('No radio answered at that address. Check the address, the network, and that the radio is on.'); }, 7000);
  }

  // ---- text ----------------------------------------------------------------------
  _text(t) {
    this.text += t;
    for (let i; (i = this.text.search(/[\r\n]/)) >= 0;) { const l = this.text.slice(0, i); this.text = this.text.slice(i + 1); if (l) this._line(l); }
    if (this.text.length > 1e6) this.text = '';
  }
  _line(l) {
    const bar = l.indexOf('|');
    if (l[0] === 'H' && !this.handle) {
      this.handle = parseInt(l.slice(1), 16);
      if (!this.handle) return this._fail('That address does not answer like a FlexRadio. Check it.');
      clearTimeout(this.slow);
      this.heard = Date.now();
      this.beat = setInterval(() => this._beat(), 1000);
      this.emit('connected', this.info);
    } else if (l[0] === 'R' && bar > 0) {
      const [, code, ...body] = l.split('|'), job = this.waiting.get(+l.slice(1, bar));
      this.waiting.delete(+l.slice(1, bar)); this.heard = Date.now();
      job?.({ ok: parseInt(code, 16) === 0, code: code.toUpperCase(), body: body.join('|') });
    } else if (l[0] === 'S' && bar > 0) this.emit('status', l.slice(bar + 1));
    else if (l[0] === 'M' && bar > 0) this.emit('message', (parseInt(l.slice(1, bar), 16) >>> 24) & 3, l.slice(bar + 1));
  }
  // Answers { ok, code, body }, or null when nothing came back.
  command(text, wait = 3000) {
    if (!this.handle || this.done) return Promise.resolve(null);
    const n = ++this.seq;
    return new Promise((res) => {
      const t = setTimeout(() => { this.waiting.delete(n); res(null); }, wait);
      this.waiting.set(n, (r) => { clearTimeout(t); res(r); });
      this.tcp.write(`C${n}|${text}\n`, 'latin1');
    });
  }
  // The radio hangs up on anyone silent for 15 seconds, and so stops transmitting for them.
  _beat() {
    if (Date.now() - this.heard > 9000) return this._fail('The radio stopped answering. Check the network and that the radio is on.');
    const t0 = performance.now();
    this.command('ping').then((r) => { if (r) this.emit('stats', { rtt: performance.now() - t0, lost: this.lost }); });
    this.nudge();
  }
  get udpPort() { return this.udp.address().port; }
  // A packet out to the radio lets most firewalls allow its answers back in.
  // `both` also reaches the command port, where some radio software learns where to send its packets.
  nudge(both) { this._udp(Buffer.alloc(1)); if (both && !this.done) this.udp.send(Buffer.alloc(1), this.port, this.host, () => {}); }
  listen(id) { this.rx = id; this.seen = null; this.left = []; }
  _udp(b) { if (!this.done) this.udp.send(b, this.vita, this.host, () => {}); }

  // ---- packets --------------------------------------------------------------------
  _packet({ stream, kind, count, data }) {
    this.packets++;
    if (kind === KIND.METER) {
      const m = []; for (let i = 0; i + 4 <= data.length; i += 4) m.push([data.readUInt16BE(i), data.readInt16BE(i + 2)]);
      this.emit('meters', m);
    } else if (kind >= KIND.IQ && kind < KIND.IQ + 4) { if (this.iq && stream === this.iq) { this.gotBand = Date.now(); this.emit('iq', data, 24000 << (kind - KIND.IQ)); } }
    else if ((kind === KIND.AUDIO || kind === KIND.AUDIO16) && this.rx && stream === this.rx) {
      const wide = kind === KIND.AUDIO, n = data.length / (wide ? 8 : 2) | 0;
      // Lost sound becomes silence, so digital voice keeps its time.
      const gap = this.seen === null ? 0 : (count - this.seen - 1) & 15;
      if (gap === 15) return;                         // the same packet twice
      this.seen = count; this.gotAudio = Date.now();
      if (gap) { this.lost += gap; for (let i = 0; i < gap * n; i++) this.left.push(0); }
      for (let i = 0; i < n; i++) this.left.push(wide ? Math.max(-32768, Math.min(32767, Math.round(data.readFloatBE(i * 8) * 32767))) || 0 : data.readInt16BE(i * 2));
      const size = RATE / 50;
      while (this.left.length >= size) { const b = Buffer.alloc(size * 2); this.left.splice(0, size).forEach((v, i) => b.writeInt16LE(v, i * 2)); this.emit('audio', b); }
    }
  }
  startTx() { this.out = new Array(RATE * LEAD_MS / 1000).fill(0); this.txEnd = 0; this.sending = true; }
  sendAudio(pcm) {
    if (!this.sending || !this.tx || this.done) return;
    for (let i = 0; i + 2 <= pcm.length; i += 2) this.out.push(pcm.readInt16LE(i) / 32768);
    this._flush(PAIRS);
  }
  _flush(least) {
    while (this.out.length >= least && this.out.length) {
      const f = this.out.splice(0, PAIRS), d = Buffer.alloc(PAIRS * 8);
      f.forEach((v, i) => { d.writeFloatBE(v, i * 8); d.writeFloatBE(v, i * 8 + 4); });
      this._udp(pack(KIND.AUDIO, this.tx, this.txCount++, d));
      this.txEnd = Math.max(this.txEnd, performance.now()) + PAIRS / RATE * 1000;
    }
  }
  // Sends what is left and says how long the radio still needs to play it, in ms.
  stopTx() {
    if (!this.sending) return 0;
    this.sending = false;
    if (this.tx && this.txEnd) this._flush(1);
    return Math.max(0, Math.min(250, this.txEnd - performance.now() + (this.txEnd ? 15 : 0)));
  }

  // ---- the end ----------------------------------------------------------------------
  _shut() {
    clearInterval(this.beat); clearTimeout(this.slow);
    for (const f of this.waiting.values()) f(null);
    this.waiting.clear();
    try { this.udp?.close(); } catch { /* closed */ }
    const c = this.tcp; c?.end(); setTimeout(() => c?.destroy(), 400).unref();
  }
  _fail(reason) { if (this.done) return; this.done = true; this._shut(); this.emit('closed', { reason, error: true }); }
  disconnect() { if (this.done) return; this.done = true; this._shut(); this.emit('closed', { reason: 'Disconnected', error: false }); }
}

module.exports = { FlexLink, findFlex, unpack, pack, fields, KIND, RATE, PAIRS };
