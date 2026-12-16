'use strict';
// Turns the stream of sound into lines of text, and says whose voice each part is. A line ends when
// nothing new has been said for a while, when the radio is retuned, or when the operator transmits.
const { Voices } = require('./voices');
const { marks } = require('./calls');
const { ownCall, ownName } = require('./ident');
const RATE = 16000, PAUSE = 1.5 * RATE, LONG = 45 * RATE, BEHIND = 8 * RATE, GAP = 0.55, SHORT = 1.5, FORGET = 15 * 60 * RATE, TURN = 0.9;
class Captioner {
  // `voiceOf(sound)` describes a voice in numbers; without it captions work, only without colors.
  constructor(engine, say, voiceOf = null) {
    this.engine = engine; this.say = say; this.voiceOf = voiceOf; this.voices = new Voices();
    this.id = 0; this.late = 0; this.still = 0; this.you = false; this.told = ''; this.said = []; this.fresh();
  }
  fresh() { this.stream?.close?.(); this.stream = this.engine.open(); this.text = ''; this.n = 0; this.last = 0; this.queue = []; this.waiting = 0; this.sound = []; this.guess = null; this.guessed = 0; }
  push(x) {
    this.queue.push(x); this.waiting += x.length;
    // A computer that cannot keep up must skip ahead: captions long after the words help nobody.
    if (this.waiting > BEHIND) { this.finish(); this.late++; this.say({ late: this.late }); }
  }
  // Does one small piece of work. Returns false when there is nothing left to do.
  step() {
    const x = this.queue.shift();
    if (!x) return false;
    this.waiting -= x.length; this.n += x.length; this.still += x.length;
    if (this.voiceOf) this.sound.push(x);
    const r = this.stream.hear(x);
    if (r.text !== this.text) {
      this.text = r.text; this.last = this.n; this.still = 0;
      if (r.text) {
        this.early(r);
        this.say({ id: this.line ??= ++this.id, segs: [{ parts: marks(r.text, this.line), voice: this.guess }], done: false });
      }
    }
    const quiet = this.n - this.last;
    if (this.text ? quiet > PAUSE || (this.n > LONG && quiet > 0.4 * RATE) : this.n > LONG) this.finish(false);
    if (this.still > FORGET && this.voices.list.length) this.forget();      // a quarter of an hour of silence: that conversation is over
    return true;
  }
  // Ends the line. `drop` throws away sound that is still waiting, which belongs to the old station.
  finish(drop = true) {
    const rest = drop ? [] : this.queue, waiting = drop ? 0 : this.waiting;
    let r = null;
    if (!drop || this.text) { r = this.stream.end(); if (!r.text) r = this.text ? { text: this.text } : null; }
    if (r) {
      const id = this.line ??= ++this.id, segs = this.who(r).map(({ text, ticket }) => ({ parts: marks(text, id), ticket }));
      this.said.push({ id, segs, was: null }); if (this.said.length > 400) this.said.shift();
      this.say({ id, segs: segs.map((s) => ({ parts: s.parts, voice: s.ticket?.voice ?? null })), done: true });
      this.said.at(-1).was = segs.map((s) => s.ticket?.voice ?? null).join();
      this.review(); this.people();
    }
    this.line = undefined; this.fresh(); this.queue = rest; this.waiting = waiting;
  }
  // More speech can change who said an earlier line. The window is told about every line that changed.
  review() {
    for (const l of this.said) {
      const now = l.segs.map((s) => s.ticket?.voice ?? null);
      if (now.join() !== l.was) { l.was = now.join(); this.say({ again: l.id, voices: now }); }
    }
  }
  // Everything the sound between two moments holds, in seconds from the start of this line.
  cut(a, b) {
    const from = Math.max(0, Math.round(a * RATE)), to = Math.round(b * RATE), out = new Float32Array(Math.max(0, Math.min(to, this.n) - from));
    let at = 0;
    for (const x of this.sound) { const s = Math.max(from, at), e = Math.min(to, at + x.length); if (e > s) out.set(x.subarray(s - at, e - at), s - from); at += x.length; }
    return out;
  }
  // While someone is still talking: after a few seconds, color the line if the voice is already known.
  early(r) {
    if (!this.voiceOf || this.guess || !r.times?.length || !this.voices.list.length) return;
    const long = r.times.at(-1) - r.times[0];
    if (long < 2.5 + this.guessed * 2 || this.guessed > 3) return;
    this.guessed++; this.guess = this.voices.peek(this.voiceOf(this.cut(Math.max(r.times[0], r.times.at(-1) - 8) - 0.2, r.times.at(-1) + 0.2)))?.id ?? null;
  }
  // Splits a line where the voice changes. Operators pause for a moment between turns, so only those places are tried.
  who(r) {
    if (!this.voiceOf || !r.times?.length) return [{ text: r.text, ticket: null }];
    const runs = []; let run = null;
    r.tokens.forEach((t, i) => {
      const at = r.times[i];
      if (!run || (/^\s/.test(t) && at - run.to > GAP)) { run = { text: '', from: at, to: at, gap: run ? at - run.to : 0 }; runs.push(run); }
      run.text += t;
      if (/[\p{L}\p{N}]/u.test(t)) run.to = at;      // the engine writes a period only when the next person starts, so it says nothing about time
    });
    const span = (x) => x.to - x.from + 0.4;
    // A few words alone do not tell whose voice it is, so they join the side they are closest to.
    // After a longer pause they may be someone else's: better unmarked than under the wrong name.
    for (let i; (i = runs.findIndex((x, n) => span(x) < SHORT && Math.min(n ? x.gap : 9, runs[n + 1]?.gap ?? 9) <= TURN)) >= 0;) {
      const left = i > 0 && (i === runs.length - 1 || runs[i].gap <= runs[i + 1].gap), a = left ? i - 1 : i;
      runs.splice(a, 2, { text: runs[a].text + runs[a + 1].text, from: runs[a].from, to: runs[a + 1].to, gap: runs[a].gap });
    }
    const got = runs.map((x) => {
      const s = span(x); if (s < SHORT) return { ...x, ticket: null };
      const parts = marks(x.text);
      return { ...x, ticket: this.voices.hear(this.voiceOf(this.cut(x.from - 0.2, Math.min(x.to, x.from + 10) + 0.3)), s, ownCall(parts), ownName(parts)) };
    }), out = [];
    // Neighbors with the same voice read better as one piece, but only where they were not a separate turn.
    for (const x of got) {
      const prev = out.at(-1);
      if (prev && x.gap <= TURN && (!x.ticket || !prev.ticket || prev.ticket.voice === x.ticket.voice)) { prev.text += x.text; prev.ticket ??= x.ticket; } else out.push({ text: x.text, ticket: x.ticket });
    }
    return out.map((o) => ({ text: o.text.trim(), ticket: o.ticket })).filter((o) => o.text);
  }
  // Tells the window who is in the conversation, when that has changed.
  people() {
    const list = this.voices.list.map((v) => ({ id: v.id, num: v.num, color: v.color, name: v.name, first: v.first, mine: !!(v.mine || v.mineFirst), known: v.lines > 1 || v.seconds > 5 })), t = JSON.stringify([list, this.you]);
    if (t !== this.told) { this.told = t; this.say({ people: list, you: this.you }); }
  }
  sent() { if (!this.you) { this.you = true; this.people(); } }
  // The operator's own correction wins over anything heard.
  rename(id, name, first) {
    const v = this.voices.list.find((x) => x.id === id); if (!v) return;
    if (name !== v.name) { v.name = name; v.mine = !!name; }
    if (first !== v.first) { v.first = first; v.mineFirst = !!first; }
    this.people();
  }
  // The operator says two voices are one person.
  join(id, other) { const a = this.voices.list.find((x) => x.id === id), b = this.voices.list.find((x) => x.id === other); if (!a || !b || a === b) return; this.voices.join(a, b); this.review(); this.people(); }
  forget() { this.voices.clear(); this.said = []; this.you = false; this.guess = null; this.still = 0; this.people(); }
}
module.exports = { Captioner, RATE };
