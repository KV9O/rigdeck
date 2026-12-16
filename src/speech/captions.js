'use strict';
// The main program's side of live captions.
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { marks } = require('./calls');
class Captions extends EventEmitter {
  constructor(fork) { super(); this.fork = fork; this.state = 'off'; this.buf = []; this.n = 0; }
  get running() { return this.state !== 'off'; }
  start(dir) {
    if (this.running) return;
    const p = this.child = this.fork(path.join(__dirname, 'process.js')); this.up = false; this.session = (this.session || 0) + 1;
    this.say('loading');
    p.on('message', (m) => {
      if (p !== this.child) return;
      if (m.t === 'ready') { this.up = true; this.say('on'); }
      else if (m.late) this.emit('late', m.late);
      else this.emit('line', { id: `${this.session}-${m.id}`, parts: marks(m.text, m.id), done: m.done });
    });
    p.on('exit', (code) => { if (p !== this.child) return; this.child = null; this.say('off'); this.emit('failed', new Error('The speech reader stopped, code ' + code)); });
    p.postMessage({ t: 'open', dir });
  }
  say(state) { this.state = state; this.emit('state', state); }
  // Sound is passed on in tenths of a second.
  audio(f, rate, clean = false) {
    if (!this.up) return;
    this.buf.push(f); this.n += f.length; if (this.n < rate / 10) return;
    const all = new Float32Array(this.n); let at = 0; for (const b of this.buf) { all.set(b, at); at += b.length; }
    this.buf = []; this.n = 0; this.child.postMessage({ t: 'audio', f: all, rate, clean });
  }
  break() { this.buf = []; this.n = 0; if (this.up) this.child.postMessage({ t: 'break' }); }
  stop() { const p = this.child; this.child = null; this.up = false; this.buf = []; this.n = 0; if (this.running) this.say('off'); p?.kill(); }
}
module.exports = { Captions };
