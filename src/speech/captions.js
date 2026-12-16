'use strict';
// The main program's side of live captions.
const { EventEmitter } = require('node:events');
const path = require('node:path');
class Captions extends EventEmitter {
  constructor(fork) { super(); this.fork = fork; this.state = 'off'; this.buf = []; this.n = 0; }
  get running() { return this.state !== 'off'; }
  start(dir, voices = '') {
    if (this.running) return;
    const p = this.child = this.fork(path.join(__dirname, 'process.js')); this.up = false; this.session = (this.session || 0) + 1;
    this.say('loading');
    p.on('message', (m) => {
      if (p !== this.child) return;
      if (m.t === 'ready') { this.up = true; this.say('on'); }
      else if (m.late) this.emit('late', m.late);
      else if (m.people) this.emit('people', { list: m.people.map((v) => ({ ...v, id: this.tag(v.id) })), you: m.you });
      else if (m.again) this.emit('again', { id: this.tag(m.again), voices: m.voices.map((v) => v && this.tag(v)) });
      else this.emit('line', { id: this.tag(m.id), segs: m.segs.map((s) => ({ parts: s.parts, voice: s.voice && this.tag(s.voice) })), done: m.done });
    });
    p.on('exit', (code) => { if (p !== this.child) return; this.child = null; this.say('off'); this.emit('failed', new Error('The speech reader stopped, code ' + code)); });
    p.postMessage({ t: 'open', dir, voices });
  }
  // Numbers start again with every new reader, so lines and voices carry its number too.
  tag(id) { return `${this.session}-${id}`; }
  own(id) { const [s, n] = String(id).split('-'); return +s === this.session ? +n : 0; }
  tell(m) { if (this.up) this.child.postMessage(m); }
  forget() { this.buf = []; this.n = 0; this.tell({ t: 'forget' }); this.emit('people', { list: [], you: false, over: true }); }
  rename(id, name, first) { this.tell({ t: 'name', id: this.own(id), name, first }); }
  join(id, other) { this.tell({ t: 'join', id: this.own(id), other: this.own(other) }); }
  say(state) { this.state = state; this.emit('state', state); }
  // Sound is passed on in tenths of a second.
  audio(f, rate, clean = false) {
    if (!this.up) return;
    this.buf.push(f); this.n += f.length; if (this.n < rate / 10) return;
    const all = new Float32Array(this.n); let at = 0; for (const b of this.buf) { all.set(b, at); at += b.length; }
    this.buf = []; this.n = 0; this.child.postMessage({ t: 'audio', f: all, rate, clean });
  }
  break(sent = false) { this.buf = []; this.n = 0; this.tell({ t: 'break', sent }); }
  stop() { const p = this.child; this.child = null; this.up = false; this.buf = []; this.n = 0; if (this.running) this.say('off'); p?.kill(); }
}
module.exports = { Captions };
