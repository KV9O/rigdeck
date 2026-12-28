'use strict';
// Any other transceiver, on a sound interface. Nothing can be read from the radio, so the operator
// types the frequency here and sets it on the radio by hand. Transmitting is keyed by a serial line
// (RTS or DTR), or by the radio or interface itself when it hears sound (VOX).
const { Rig } = require('./rig');
const { UsbLink } = require('./usb-link');

const RATE = 24000;
const wired = (key) => key === 'rts' || key === 'dtr';

class PlainLink extends UsbLink {
  constructor(o) { super(o); this.key = o.key; this.last = Promise.resolve(); }
  async connect() {
    if (wired(this.key)) {
      if (!this.path) throw new Error('Choose the port that keys your radio, or another way to transmit.');
      const Port = this.Port || require('serialport').SerialPort;
      // On Windows this keeps the lines down while the port opens. Elsewhere it would leave them up after closing.
      this.Port = process.platform === 'win32' ? class extends Port { constructor(p) { super({ ...p, hupcl: false }); } } : Port;
      return super.connect();
    }
    setImmediate(() => { if (!this.done) this.emit('connected', { canTx: true, rxRate: RATE, txRate: RATE }); });
  }
  // One at a time and in order, so that a quick press and release can't arrive the wrong way round.
  line(on) {
    if (!wired(this.key)) return Promise.resolve({ ok: true });
    return this.last = this.last.then(() => new Promise((done) => {
      if (!this.port?.isOpen) return done({ ok: false });
      const late = setTimeout(() => done({ ok: false }), 500);
      this.port.set({ rts: on && this.key === 'rts', dtr: on && this.key === 'dtr' }, (e) => { clearTimeout(late); done({ ok: !e }); });
    }));
  }
  sendCiv() {}
  disconnect() { this.line(false).then(() => super.disconnect()); }
}

class PlainRig extends Rig {
  _link(o) {
    this.key = ['vox', 'rts', 'dtr'].includes(o.key) ? o.key : 'none'; this.start = o.start || {}; this.mem = {};
    this.ready = this.key !== 'none' && !!o.to;
    return new PlainLink({ path: o.path, baud: 9600, Port: o.Port, key: this.key });
  }
  async _hello() { return null; }
  _begin() {
    const f = this.start.freq >= this.model.fmin && this.start.freq <= this.model.fmax ? this.start.freq : 14236000, m = this.model.modes.includes(this.start.mode) ? this.start.mode : 'USB';
    this.patch({ vfo: 'A', freqA: f, modeA: m, freqB: f, modeB: m, data: 0, split: false, canTx: this.ready && !this.state.rxOnly });
    this.emit('online');
  }
  _goodbye() { return null; }
  _ask() { return Promise.resolve(null); }
  read() { return Promise.resolve(null); }
  async syncVfos() {}

  setFreq(hz, vfo = this.state.vfo) { if (this.online && Number.isFinite(hz)) this.patch({ ['freq' + vfo]: Math.max(this.model.fmin, Math.min(this.model.fmax, Math.round(hz))) }); }
  async setMode(mode, _filter, vfo = this.state.vfo) { if (this.online && this.model.modes.includes(mode)) this.patch({ ['mode' + vfo]: mode }); }
  async setData() {}
  set(key, value) { if (this.online && key === 'ptt') return this.setPtt(value, 'app'); }
  setAntenna() {}
  async selectVfo(v) { if (this.online && !this.state.ptt && (v === 'A' || v === 'B')) this.patch({ vfo: v }); }
  async swapVfos() { const s = this.state; if (this.online && !s.ptt) this.patch({ freqA: s.freqB, freqB: s.freqA, modeA: s.modeB, modeB: s.modeA }); }
  async equalVfos() { const s = this.state, to = s.vfo === 'A' ? 'B' : 'A'; if (this.online && !s.ptt) this.patch({ ['freq' + to]: s['freq' + s.vfo], ['mode' + to]: s['mode' + s.vfo] }); }
  async selectBand(id) {
    const s = this.state, bands = this.model.bands, band = bands.find((b) => b.id === id); if (!this.online || !band || s.ptt) return;
    const f = s['freq' + s.vfo], now = bands.find((b) => f >= b.lo && f <= b.hi); if (now) this.mem[now.id] = [f, s['mode' + s.vfo]];
    const [hz, mode] = this.mem[id] || [band.home, band.mode]; this.setFreq(hz); await this.setMode(mode);
  }
  sendCw() { if (this.online) this.emit('notice', 'RigDeck cannot send Morse through this kind of connection.'); }
  stopCw() {}
  power() {}

  async setPtt(on, owner = 'app', audio = false) {
    if (on && this.online) {
      const no = !this.ready ? 'This radio is set to receive only. To transmit, choose how to key it and the sound to the radio on the connection page.'
        : this.key === 'vox' && owner === 'app' && !audio ? 'With voice keying the radio transmits when it hears sound from RigDeck. Turn on Microphone first.' : '';
      if (no) { this.emit('notice', no); return false; }
    }
    return super.setPtt(on, owner, audio);
  }
  async _key(on) {
    const lan = this.lan; if (!lan) return null;
    const r = await lan.line(on);
    if (on && !r.ok) await lan.line(false);
    return r;
  }
  // With voice keying, sound alone would transmit, so none leaves except during an over.
  sendAudio(pcm) { if (this.state.ptt) super.sendAudio(pcm); }
}
module.exports = { PlainRig };
