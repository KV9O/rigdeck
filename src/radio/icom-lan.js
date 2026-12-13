'use strict';
// Icom network remote protocol (the one RS-BA1 speaks): three UDP streams,
// control / CI-V / audio, each with its own sequence numbers and retransmits.
// Packet layouts and the login encoding follow wfview, which is licensed under the
// GNU GPL version 3: copyright 2017-2026 Elliott H. Liggett (W6EL) and Phil Taylor
// (M0VSE), https://gitlab.com/eliggett/wfview. Rewritten in JavaScript in 2026.
const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');

const PING_MS = 500;
const IDLE_MS = 100;
const HELLO_MS = 500;
const RETRANSMIT_MS = 100;
const TOKEN_MS = 60000;
const TX_HISTORY = 500;
const MAX_GAP = 50;

const CODEC_PCM16 = 0x04;

const SEQ = Buffer.from(
  '475d4c42662023464e57453d677660416239592d687e' +
  '7c657d4929727378216e5a5e4a3e712c2a543c3a634f' +
  '437527795b3570486b566f34326c30616d7b2f4b6438' +
  '2b2e50403f553337257724 26746a28534d69225c4431'.replace(/ /g, '') +
  '36583b7a515f52', 'hex');

function encodeCredential(text) {
  const out = Buffer.alloc(16);
  const src = Buffer.from(String(text), 'latin1');
  for (let i = 0; i < src.length && i < 16; i++) {
    let p = src[i] + i;
    if (p > 126) p = 32 + (p % 127);
    out[i] = SEQ[p - 32] || 0;
  }
  return out;
}

function cstr(buf, start, len) {
  const part = buf.subarray(start, start + len);
  const end = part.indexOf(0);
  return part.subarray(0, end < 0 ? len : end).toString('latin1');
}

// One UDP stream with the handshake, pings, idles and retransmission.
class Stream extends EventEmitter {
  constructor(name, host, port, localIp) {
    super();
    this.name = name;
    this.host = host;
    this.port = port;
    this.localIp = localIp;
    this.remoteId = 0;
    this.seq = 1;
    this.sent = new Map();
    this.lastRx = null;
    this.missing = new Map();
    this.pingSeq = 0;
    this.rtt = null;
    this.lastHeard = 0;
    this.sentCount = 0;
    this.lostCount = 0;
    this.timers = [];
    this.closed = false;
  }

  async bind(localPort = 0) {
    this.sock = dgram.createSocket('udp4');
    this.sock.on('message', (m, from) => {
      if (from.address === this.host) this._receive(m);
    });
    this.sock.on('error', (e) => this.emit('error', e));
    await new Promise((res, rej) => {
      this.sock.once('error', rej);
      this.sock.bind(localPort, () => { this.sock.off('error', rej); res(); });
    });
    try { this.sock.setRecvBufferSize(1 << 20); } catch { /* keep the default */ }
    this.localPort = this.sock.address().port;
    const ip = this.localIp.split('.').map(Number);
    this.myId = ((ip[2] << 24) | (ip[3] << 16) | this.localPort) >>> 0;
  }

  start() {
    this.hello = setInterval(() => this.control(0x03, 0), HELLO_MS);
    this.control(0x03, 0);
    this.timers.push(setInterval(() => this._requestMissing(), RETRANSMIT_MS));
  }

  _established() {
    if (!this.hello) return;
    clearInterval(this.hello);
    this.hello = null;
    this.timers.push(setInterval(() => this._ping(), PING_MS));
    this.idle = setInterval(() => this.tracked(this._header(16, 0)), IDLE_MS);
  }

  _header(len, type, seq = 0) {
    const b = Buffer.alloc(len);
    b.writeUInt32LE(len, 0);
    b.writeUInt16LE(type, 4);
    b.writeUInt16LE(seq & 0xffff, 6);
    b.writeUInt32LE(this.myId, 8);
    b.writeUInt32LE(this.remoteId, 12);
    return b;
  }

  raw(b) {
    if (!this.closed) this.sock.send(b, this.port, this.host, (e) => { if (e) this.emit('send-failed', e); });
  }

  control(type, seq) { this.raw(this._header(16, type, seq)); }

  tracked(b) {
    b.writeUInt16LE(this.seq, 6);
    this.sent.set(this.seq, b);
    if (this.sent.size > TX_HISTORY) this.sent.delete(this.sent.keys().next().value);
    this.seq = (this.seq + 1) & 0xffff;
    this.sentCount++;
    this.raw(b);
    if (this.idle) this.idle.refresh();
  }

  _ping() {
    const p = this._header(0x15, 0x07, this.pingSeq);
    p.writeUInt32LE(Date.now() % 86400000, 0x11);
    this.pingAt = performance.now();
    this.raw(p);
  }

  _receive(m) {
    if (m.length < 16) return;
    this.lastHeard = Date.now();
    const type = m.readUInt16LE(4);
    const seq = m.readUInt16LE(6);

    if (type === 0x07 && m.length === 0x15) {
      if (m[0x10] === 0) {
        const r = Buffer.from(m);
        r[0x10] = 1;
        r.writeUInt32LE(this.myId, 8);
        r.writeUInt32LE(this.remoteId, 12);
        this.raw(r);
      } else if (seq === this.pingSeq) {
        const ms = performance.now() - this.pingAt;
        this.rtt = this.rtt === null ? ms : this.rtt * 0.8 + ms * 0.2;
        this.pingSeq = (this.pingSeq + 1) & 0xffff;
      }
      return;
    }
    if (type === 0x01) return this._resend(m, seq);
    if (type === 0x04 && m.length === 16) {
      this.remoteId = m.readUInt32LE(8);
      this._established();
      this.control(0x06, 1);
      this.readyTimer ||= setInterval(() => this.control(0x06, 1), HELLO_MS);
      return;
    }
    if (type === 0x06 && m.length === 16) {
      clearInterval(this.readyTimer);
      if (this.isReady) return;
      this.isReady = true;
      this.remoteId = m.readUInt32LE(8);
      this.emit('ready');
      return;
    }
    if (type === 0x05 && m.length === 16) { this.emit('remote-closed'); return; }
    if (type !== 0x00) return;
    if (this._track(seq) && m.length > 16) this.emit('packet', m, seq);
  }

  // Returns false for a duplicate.
  _track(seq) {
    if (seq === 0) return true;   // the radio sends untracked packets as number 0
    if (this.lastRx === null) { this.lastRx = seq; return true; }
    const ahead = (seq - this.lastRx) & 0xffff;
    if (ahead === 0) return false;
    if (ahead < 0x8000) {
      if (ahead > MAX_GAP) this.missing.clear();
      else for (let i = 1; i < ahead; i++) {
        const gap = (this.lastRx + i) & 0xffff;
        if (!gap) continue;
        this.missing.set(gap, 0);
        this.lostCount++;
      }
      this.lastRx = seq;
      return true;
    }
    return this.missing.delete(seq);
  }

  _requestMissing() {
    const want = [];
    for (const [seq, tries] of this.missing) {
      if (tries >= 4) this.missing.delete(seq);
      else { this.missing.set(seq, tries + 1); want.push(seq); }
    }
    if (want.length === 1) this.control(0x01, want[0]);
    else if (want.length > 1) {
      const b = this._header(16 + want.length * 4, 0x01);
      want.forEach((s, i) => { b.writeUInt16LE(s, 16 + i * 4); b.writeUInt16LE(s, 18 + i * 4); });
      this.raw(b);
    }
  }

  _resend(m, seq) {
    const list = new Set();
    if (m.length === 16) list.add(seq);
    else for (let i = 16; i + 1 < m.length; i += 2) list.add(m.readUInt16LE(i));
    for (const s of list) {
      const old = this.sent.get(s);
      if (old) this.raw(old); else this.control(0x00, s);
    }
  }

  close() {
    if (this.closed) return;
    if (this.hello) clearInterval(this.hello);
    clearInterval(this.readyTimer);
    if (this.idle) clearInterval(this.idle);
    this.timers.forEach(clearInterval);
    // Stay around briefly: a radio that misses the goodbye can report itself
    // busy for minutes. Repeat it, and keep answering resend requests.
    this.closed = true;
    const bye = this._header(16, 0x05);
    const post = (b) => this.sock.send(b, this.port, this.host, () => {});
    this.raw = post;
    post(bye);
    let n = 1;
    const t = setInterval(() => {
      if (n++ < 3) return post(bye);
      clearInterval(t);
      this.raw = () => {};
      try { this.sock.close(); } catch { /* already closed */ }
    }, 250);
  }
}

function localAddressFor(host, port) {
  return new Promise((res, rej) => {
    const s = dgram.createSocket('udp4');
    s.once('error', (e) => { try { s.close(); } catch { /* not open */ } rej(e); });
    s.connect(port, host, () => {
      const out = { local: s.address().address, remote: s.remoteAddress().address };
      s.close();
      res(out);
    });
  });
}

/**
 * Events: state(text), connected(info), civ(Buffer), audio(Buffer pcm16le),
 *         stats({rtt,lost,sent}), closed({reason, error})
 */
class IcomLan extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = { port: 50001, rxRate: 16000, txRate: 8000, computer: 'RIGDECK', ...opts };
    this.authSeq = 0x30;
    this.civSeq = 0;
    this.audioSeq = 0;
    this.streamsOpen = false;
    this.done = false;
    this.txEnabled = false;
  }

  async connect() {
    const o = this.opts;
    this.emit('state', `Looking for the radio at ${o.host}`);
    let addr;
    try { addr = await localAddressFor(o.host, o.port); }
    catch (e) {
      this._fail(e.code === 'ENOTFOUND' ? `Can't find "${o.host}" on the network` : `Can't reach ${o.host} (${e.code || e.message})`);
      return;
    }
    if (this.done) return;
    this.ctl = new Stream('control', addr.remote, o.port, addr.local);
    this.ctl.on('packet', (m) => this._control(m));
    this.ctl.on('ready', () => this._login());
    this.ctl.on('remote-closed', () => this._fail('The radio closed the connection'));
    this.ctl.on('error', (e) => this._fail(e.message));
    this.ctl.on('send-failed', (e) => this._cannotSend(e));
    await this.ctl.bind();
    if (this.done) { this.ctl.close(); return; }
    this._deadline(this.opts.timeout || 12000);
    this.ctl.start();
    this.watch = setInterval(() => this._watchdog(), 500);
  }

  // macOS refuses to send until the person allows local network access. Keep
  // trying while they answer its prompt.
  _cannotSend(e) {
    if (this.blocked || this.ctl.lastHeard || this.done) return;
    this.blocked = e.code || e.message;
    if (process.platform !== 'darwin') return;
    this.emit('state', 'Waiting for macOS to allow local network access');
    this._deadline(this.opts.blockedTimeout || 45000);
  }

  _deadline(ms) {
    clearTimeout(this.helloTimer);
    this.helloTimer = setTimeout(() => {
      if (!this.ctl.lastHeard && this.blocked) this._fail(process.platform === 'darwin'
        ? `This Mac would not send anything to ${this.opts.host}. Open System Settings, Privacy & Security, Local Network and turn on RigDeck, then connect again. If it is already on, turn it off and on, and check the address.`
        : `This computer could not send to ${this.opts.host} (${this.blocked}). Check the address and your firewall.`);
      else if (!this.ctl.lastHeard) this._fail('No answer from the radio. Check its address, that it is switched on, and that Network Control is ON in the Others set mode.');
      else if (this.refused) this._fail(this.refused);
      else if (!this.connected) this._fail(this.token ? 'The radio accepted the sign-in but never opened the CI-V and audio streams.' : 'The radio answered but did not reply to the sign-in. Close other programs using the radio, wait a minute and try again.');
    }, ms);
  }

  _watchdog() {
    if (!this.ctl.lastHeard) return;
    if (Date.now() - this.ctl.lastHeard > 5000) return this._fail('Lost contact with the radio');
    if (this.connected) this.emit('stats', {
      rtt: this.ctl.rtt,
      lost: this.ctl.lostCount + this.civ.lostCount + this.audio.lostCount,
      lastCiv: this.civ.lastHeard
    });
  }

  _auth(len, requestType) {
    const b = this.ctl._header(len, 0);
    b.writeUInt32BE(len - 0x10, 0x10);
    b[0x14] = 0x01;
    b[0x15] = requestType;
    b.writeUInt16BE(this.authSeq++ & 0xffff, 0x16);
    b.writeUInt16LE(this.tokRequest, 0x1a);
    b.writeUInt32LE(this.token || 0, 0x1c);
    return b;
  }

  // Repeats a sign-in step that has gone unanswered. The very first packets on a
  // stream can be lost without the radio knowing there was anything to ask for.
  _step(fn) {
    clearInterval(this.stepTimer);
    fn();
    this.stepTimer = setInterval(fn, 3000);
  }

  _login() {
    this.emit('state', 'Signing in');
    this._deadline(this.opts.timeout || 12000);
    this.tokRequest = Math.floor(Math.random() * 0xffff);
    this._step(() => this._sendLogin());
  }

  _sendLogin() {
    const b = this._auth(0x80, 0x00);
    encodeCredential(this.opts.username).copy(b, 0x40);
    encodeCredential(this.opts.password).copy(b, 0x50);
    b.write(this.opts.computer.slice(0, 15), 0x60, 'latin1');
    this.ctl.tracked(b);
  }

  _token(kind) {
    const b = this._auth(0x40, kind);
    b.writeUInt16BE(0x0798, 0x24);
    this.ctl.tracked(b);
  }

  _control(m) {
    switch (m.length) {
      case 0x60: return this._loginReply(m);
      case 0x40: return this._tokenReply(m);
      case 0x50: return this._status(m);
      case 0x90: return this._connInfo(m);
      default:
        if (m.length >= 0x42 + 0x66 && (m.length - 0x42) % 0x66 === 0) this._capabilities(m);
    }
  }

  _loginReply(m) {
    if (m.readUInt32LE(0x30) === 0xfeffffff) return this._fail('The radio rejected the user ID or password', 'auth');
    if (this.token || m.readUInt16LE(0x1a) !== this.tokRequest) return;
    this.token = m.readUInt32LE(0x1c);
    this._step(() => this._token(0x02));
    this.tokenTimer = setInterval(() => this._token(0x05), TOKEN_MS);
    this.emit('state', 'Signed in, opening streams');
  }

  _tokenReply(m) {
    if (m[0x15] !== 0x05 || m[0x14] !== 0x02) return;
    const r = m.readUInt32LE(0x30);
    if (r === 0xffffffff) this._fail('The radio ended the session');
    else if (r === 0 && !this.streamsOpen && this.radio) this._requestStreams();
  }

  _capabilities(m) {
    const r = m.subarray(0x42, 0x42 + 0x66);
    this.radio = {
      id: Buffer.from(r.subarray(0, 16)),
      mac: r.readUInt16LE(7) === 0x8010,
      name: cstr(r, 0x10, 32),
      civ: r[0x52],
      canTx: r.readUInt16LE(0x55) > 1
    };
  }

  _connInfo(m) {
    if (this.streamsOpen || !this.radio) return;
    const busy = m.readUInt32LE(0x60) !== 0;
    const who = cstr(m, 0x64, 16);
    const ip = [...m.subarray(0x84, 0x88)].join('.');
    if (busy && ip !== '0.0.0.0' && who !== this.opts.computer.slice(0, 15)) {
      return this._fail(`The radio is in use by ${who || 'another station'} (${ip})`);
    }
    this._step(() => this._requestStreams());
  }

  async _requestStreams() {
    if (this.requesting) return;
    this.requesting = true;
    const ip = this.ctl.localIp;
    if (!this.civ) {
      this.civ = new Stream('civ', this.ctl.host, 0, ip);
      this.audio = new Stream('audio', this.ctl.host, 0, ip);
      for (const s of [this.civ, this.audio]) s.on('error', (e) => this._fail(e.message));
      await this.civ.bind();
      await this.audio.bind();
    }
    if (this.done) return;
    const o = this.opts;
    this.txEnabled = this.radio.canTx;
    const b = this._auth(0x90, 0x03);
    if (this.radio.mac) {
      b.writeUInt16LE(0x8010, 0x27);
      this.radio.id.copy(b, 0x2a, 0x0a, 0x10);
    } else this.radio.id.copy(b, 0x20);
    b.write(this.radio.name, 0x40, 32, 'latin1');
    encodeCredential(o.username).copy(b, 0x60);
    b[0x70] = 1;
    b[0x71] = this.txEnabled ? 1 : 0;
    b[0x72] = CODEC_PCM16;
    b[0x73] = this.txEnabled ? CODEC_PCM16 : 0;
    b.writeUInt32BE(o.rxRate, 0x74);
    b.writeUInt32BE(o.txRate, 0x78);
    b.writeUInt32BE(this.civ.localPort, 0x7c);
    b.writeUInt32BE(this.audio.localPort, 0x80);
    b.writeUInt32BE(150, 0x84);
    b[0x88] = 1;
    this.ctl.tracked(b);
    this.requesting = false;
  }

  _status(m) {
    const error = m.readUInt32LE(0x30);
    const civPort = m.readUInt16BE(0x42);
    const audioPort = m.readUInt16BE(0x46);
    if (m[0x40] === 1) return this._fail('The radio disconnected this session');
    if (this.streamsOpen) return;
    if (error || !civPort || !audioPort) {
      this.refused = 'The radio refused the audio and CI-V streams. If the sample rates are above what it allows, lower them; otherwise wait a minute or restart the radio.';
      if (error === 0xffffffff) this._fail(this.refused);
      return;   // the request repeats until the deadline, as an old session may be ending
    }
    this.streamsOpen = true;
    clearInterval(this.stepTimer);
    this._openCiv(civPort);
    this._openAudio(audioPort);
  }

  _openCiv(port) {
    const s = this.civ;
    s.port = port;
    s.on('ready', () => {
      this._civOpenClose(true);
      if (!this.connected) {
        this.connected = true;
        clearTimeout(this.helloTimer);
        this.emit('connected', { name: this.radio.name, civ: this.radio.civ, canTx: this.txEnabled, rxRate: this.opts.rxRate, txRate: this.opts.txRate });
      }
    });
    // Ask again until CI-V actually flows.
    this.civKick = setInterval(() => {
      if (this.connected && Date.now() - (this.lastCiv || 0) > 2000) this._civOpenClose(true);
    }, 1000);
    s.on('packet', (m) => {
      if (m.length <= 0x15 || m.readUInt16LE(0x11) + 0x15 !== m.length) return;
      this.lastCiv = Date.now();
      this.emit('civ', m.subarray(0x15));
    });
    s.start();
  }

  _openAudio(port) {
    this.audio.port = port;
    this.audio.on('packet', (m, seq) => {
      if (m.length > 0x18) this.emit('audio', m.subarray(0x18), seq);
    });
    this.audio.start();
  }

  _civOpenClose(open) {
    const b = this.civ._header(0x16, 0);
    b.writeUInt16LE(0x01c0, 0x10);
    b.writeUInt16BE(this.civSeq++ & 0xffff, 0x13);
    b[0x15] = open ? 0x04 : 0x00;
    this.civ.tracked(b);
  }

  sendCiv(frame) {
    if (!this.connected || this.done) return false;
    const b = this.civ._header(0x15 + frame.length, 0);
    b[0x10] = 0xc1;
    b.writeUInt16LE(frame.length, 0x11);
    b.writeUInt16BE(this.civSeq++ & 0xffff, 0x13);
    frame.copy(b, 0x15);
    this.civ.tracked(b);
    return true;
  }

  // pcm: one 20 ms frame of 16-bit little-endian mono at txRate.
  sendAudio(pcm) {
    if (!this.connected || this.done || !this.txEnabled) return;
    for (let i = 0; i < pcm.length; i += 1364) {
      const part = pcm.subarray(i, i + 1364);
      const b = this.audio._header(0x18 + part.length, 0);
      b.writeUInt16LE(part.length === 0xa0 ? 0x9781 : 0x0080, 0x10);
      b.writeUInt16BE(this.audioSeq++ & 0xffff, 0x12);
      b.writeUInt16BE(part.length, 0x16);
      part.copy(b, 0x18);
      this.audio.tracked(b);
    }
  }

  _fail(message, code) { this._shutdown({ error: true, reason: message, code }); }
  disconnect() { this._shutdown({ error: false, reason: 'Disconnected' }); }

  _shutdown(info) {
    if (this.done) return;
    this.done = true;
    clearTimeout(this.helloTimer);
    clearInterval(this.watch);
    clearInterval(this.stepTimer);
    clearInterval(this.tokenTimer);
    clearInterval(this.civKick);
    if (this.streamsOpen) this._civOpenClose(false);
    for (const s of [this.civ, this.audio]) {
      if (!s) continue;
      if (this.streamsOpen) s.close();
      else { s.closed = true; try { s.sock?.close(); } catch { /* never opened */ } }
    }
    if (this.ctl?.sock) {
      if (this.token) this._token(0x01);
      this.ctl.close();
    }
    this.connected = false;
    this.emit('closed', info);
  }
}

module.exports = { IcomLan, encodeCredential };
