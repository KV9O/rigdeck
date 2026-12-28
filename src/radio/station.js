'use strict';
// The one radio the rest of the app talks to, whichever model is behind it.
const { EventEmitter } = require('node:events');
const { Rig } = require('./rig');
const { CatRig } = require('./cat');
const { FlexRig } = require('./flex');
const { PlainRig } = require('./plain');
const { MODELS } = require('./models');

const EVENTS = ['change', 'audio', 'tx-audio', 'scope', 'notice', 'online', 'offline', 'wire', 'answer', 'raw'];
const DO = ['disconnect', 'set', 'setFreq', 'setMode', 'setData', 'setAntenna', 'selectVfo', 'swapVfos', 'equalVfos', 'selectBand', 'sendCw', 'stopCw', 'power', 'syncVfos', 'setPtt', 'sendAudio', 'hush', 'patch'];

class Station extends EventEmitter {
  constructor(id = 'ic7700') { super(); this.limit = 180000; this._use(id); }

  _use(id) {
    const model = MODELS[id] || MODELS.ic7700;
    const rig = model.family === 'civ' ? new Rig(model) : model.family === 'flex' ? new FlexRig(model) : model.family === 'plain' ? new PlainRig(model) : new CatRig(model);
    rig.txLimitMs = this.limit;
    this.rig?.disconnect();
    this.rig = rig;
    // A radio we have moved on from may still be saying goodbye.
    for (const e of EVENTS) rig.on(e, (...a) => { if (this.rig === rig) this.emit(e, ...a); });
    this.emit('change', rig.state);
  }
  select(id) { if (!this.rig.lan && MODELS[id]) this._use(id); }
  connect(id, opts) { if (id !== this.rig.model.id || this.rig.lan) this._use(id); this.rig.connect(opts); }

  get state() { return this.rig.state; }
  get online() { return this.rig.online; }
  get model() { return this.rig.model; }
  get lan() { return this.rig.lan; }
  get pttOwner() { return this.rig.pttOwner; }
  set txLimitMs(v) { this.limit = this.rig.txLimitMs = v; }
  probeMeters() { return this.rig.model.family === 'civ' ? this.rig.probeMeters() : { error: 'Only Icom radios can be checked this way.' }; }
  setScopeSpan(hz) { return this.rig.model.scope ? this.rig.setScopeSpan(hz) : undefined; }
}
for (const n of DO) Station.prototype[n] = function (...a) { return this.rig[n](...a); };

// A radio its operator set to receive only. Everything that could make it transmit comes through here,
// whichever radio it is and whoever asks: the window, a recording, typed Morse, or a TCI program.
const NO_TX = 'This radio is set to receive only. To transmit, disconnect, choose Edit, and uncheck "Receive only".';
const sends = { setPtt: (on) => on, sendCw: () => true, set: (k, v) => ((k === 'ptt' || k === 'vox') && !!v) || (k === 'tuner' && ![0, 1].includes(+v)) };
for (const [n, is] of Object.entries(sends)) {
  const go = Station.prototype[n];
  Station.prototype[n] = function (...a) {
    if (!this.state.rxOnly || !is(...a)) return go.apply(this, a);
    if (this.online) this.emit('notice', NO_TX);
    return n === 'setPtt' || a[0] === 'ptt' ? Promise.resolve(false) : undefined;
  };
}
const sound = Station.prototype.sendAudio;
Station.prototype.sendAudio = function (pcm) { if (!this.state.rxOnly) sound.call(this, pcm); };

module.exports = { Station };
