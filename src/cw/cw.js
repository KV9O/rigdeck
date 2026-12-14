'use strict';
// The main program's side of the Morse reader.
const { EventEmitter } = require('node:events');
const { Worker } = require('node:worker_threads');
const path = require('node:path');
class Cw extends EventEmitter {
  constructor() { super(); this.on_ = false; this.state = 'off'; }
  turn(on) {
    if (on === this.on_) return;
    this.on_ = on;
    if (on && !this.worker) this.start_(); else if (on) { this.reset(); this.say('on'); } else this.say('off');
  }
  say(state) { this.state = state; this.emit('state', state); }
  start_() {
    const w = this.worker = new Worker(path.join(__dirname, 'worker.js'));
    w.unref(); this.say('loading');
    w.on('message', (m) => { if (w !== this.worker) return; if (m.t === 'ready') { this.up = true; w.postMessage({ t: 'pitch', f: this.hz || 600 }); if (this.on_) this.say('on'); } else if (m.t === 'heard' && this.on_) this.emit('heard', m.list); });
    const gone = (e) => { if (w !== this.worker) return; this.worker = null; this.up = false; this.on_ = false; this.say('off'); this.emit('failed', e); };
    w.on('error', gone); w.on('exit', () => gone(new Error('The CW reader stopped')));
  }
  audio(f, rate) { if (this.on_ && this.up) this.worker.postMessage({ t: 'audio', f, rate }); }
  choose(f) { this.worker?.postMessage({ t: 'choose', f }); }
  pitch(f) { if (f === this.hz) return; this.hz = f; this.worker?.postMessage({ t: 'pitch', f }); }
  reset() { this.worker?.postMessage({ t: 'reset' }); }
  stop() { const w = this.worker; this.worker = null; return w?.terminate(); }
}
module.exports = { Cw };
