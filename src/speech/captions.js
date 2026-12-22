'use strict';
// The main program's side of live captions.
const { EventEmitter } = require('node:events');
const path = require('node:path');
class Captions extends EventEmitter {
  constructor(fork) { super(); this.fork = fork; this.state = 'off'; this.smart = 'off'; this.translate = false; this.buf = []; this.n = 0; }
  get running() { return this.state !== 'off'; }
  start(dir, voices = '') {
    if (this.running) return;
    const p = this.child = this.fork(path.join(__dirname, 'process.js')); this.up = false; this.session = (this.session || 0) + 1;
    this.say('loading');
    p.on('message', (m) => {
      if (p !== this.child) return;
      if (m.t === 'ready') { this.up = true; this.say('on'); this.tune(); }
      else if (m.ask) { if (this.smart === 'on') this.helper.postMessage({ t: 'read', ...m.ask }); }
      else if (m.oops) this.emit('oops');
      else if (m.late) this.emit('late', m.late);
      else if (m.people) this.emit('people', { list: m.people.map((v) => ({ ...v, id: this.tag(v.id) })), you: m.you });
      else if (m.again) this.emit('again', { id: this.tag(m.again), voices: m.voices.map((v) => v && this.tag(v)) });
      else this.emit('line', { id: this.tag(m.id), segs: m.segs.map((s) => ({ ...s, voice: s.voice && this.tag(s.voice) })), done: m.done, wait: m.wait });
    });
    p.on('exit', (code) => { if (p !== this.child) return; this.child = null; this.say('off'); this.emit('failed', new Error('The speech reader stopped, code ' + code)); });
    p.postMessage({ t: 'open', dir, voices });
  }
  // The second reader: slower to start, so the first one does not wait for it.
  startSecond(o) {
    if (this.smart !== 'off') return;
    const p = this.helper = this.fork(path.join(__dirname, 'second.js')); this.smart = 'loading'; this.emit('state');
    p.on('message', (m) => {
      if (p !== this.helper) return;
      if (m.t === 'ready') { this.smart = 'on'; this.tune(); this.emit('second', m.gpu); this.emit('state'); }
      else if (m.t === 'read') { this.tell({ t: 'answer', m }); this.emit('read', m); }
      else if (m.t === 'need') this.emit('need', m.lang);
      else if (m.t === 'trouble' || m.t === 'failed') this.emit('trouble', new Error(m.text), !!m.missing);
    });
    p.on('exit', (code) => { if (p !== this.helper) return; this.helper = null; this.smart = 'off'; this.tune(); this.emit('state'); this.emit('lost', new Error('The second reader stopped, code ' + code)); });
    p.postMessage({ t: 'open', ...o });
  }
  stopSecond() { const p = this.helper; this.helper = null; if (this.smart !== 'off') { this.smart = 'off'; this.tune(); this.emit('state'); } p?.kill(); }
  files(lang, files) { this.helper?.postMessage({ t: 'files', lang, files }); }
  tune(translate = this.translate, work = this.work ?? 2, strict = this.strict ?? 0) { this.translate = translate; this.work = work; this.strict = strict; this.tell({ t: 'set', smart: this.smart === 'on', translate: !!translate, work, strict }); }
  // Numbers start again with every new reader, so lines and voices carry its number too.
  tag(id) { return `${this.session}-${id}`; }
  own(id) { const [s, n] = String(id).split('-'); return +s === this.session ? +n : 0; }
  tell(m) { if (this.up && this.child) this.child.postMessage(m); }
  forget() { this.buf = []; this.n = 0; this.tell({ t: 'forget' }); this.emit('people', { list: [], you: false, over: true }); }
  rename(id, name, first) { this.tell({ t: 'name', id: this.own(id), name, first }); }
  split(line, part) { this.tell({ t: 'split', line: this.own(line), part }); }
  join(id, other) { this.tell({ t: 'join', id: this.own(id), other: this.own(other) }); }
  say(state) { this.state = state; this.emit('state', state); }
  // Sound is passed on in tenths of a second.
  audio(f, rate, clean = false) {
    if (!this.up) return;
    this.buf.push(f); this.n += f.length; this.rate = rate; this.clean = clean; if (this.n < rate / 10) return;
    this.pass(rate, clean);
  }
  pass(rate, clean) {
    const all = new Float32Array(this.n); let at = 0; for (const b of this.buf) { all.set(b, at); at += b.length; }
    this.buf = []; this.n = 0; this.child.postMessage({ t: 'audio', f: all, rate, clean });
  }
  // What the digital signal itself says: an over began or ended, or whose it is. The sound before it goes first.
  signal(m) { if (!this.up) return; if (this.n) this.pass(this.rate, this.clean); this.tell({ t: 'signal', ...m }); }
  break(sent = false) { this.buf = []; this.n = 0; this.tell({ t: 'break', sent }); }
  stop() { const p = this.child; this.child = null; this.up = false; this.buf = []; this.n = 0; if (this.running) this.say('off'); p?.kill(); }
}
module.exports = { Captions };
