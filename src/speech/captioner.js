'use strict';
// Turns the stream of sound into lines of text, and says whose voice each part is. A line ends when
// nothing new has been said for a while, when the radio is retuned, or when the operator transmits.
// The first reader writes along with the speaker. The second one, in another program, keeps reading the
// same sound again and corrects the line, while it is being spoken and once more when it is complete.
const { Voices } = require('./voices');
const { marks, mend } = require('./calls');
const { ownCall, ownName, clues } = require('./ident');
const RATE = 16000, PAUSE = 1.5 * RATE, LONG = 45 * RATE, BEHIND = 8 * RATE, HUSH = 1.2 * RATE, LIMIT = 18 * RATE, TOP = 26 * RATE, LOOK = 0.6, SURE = 0.6, GAP = 0.55, SHORT = 1.5, FORGET = 15 * 60 * RATE, TURN = 0.9, STEP = 6, STEPS = 12;
class Captioner {
  // `voiceOf(sound)` describes a voice in numbers; without it captions work, only without colors.
  constructor(engine, say, voiceOf = null, now = () => Date.now() / 1000) {
    this.now = now; this.smart = false; this.work = 2; this.translate = false; this.pace = 0.3; this.tongue = 'en'; this.calls = new Set(); this.turn = 0;
    this.engine = engine; this.say = say; this.voiceOf = voiceOf; this.voices = new Voices();
    this.id = 0; this.late = 0; this.still = 0; this.you = false; this.told = ''; this.said = []; this.pushed = this.at0 = 0; this.over = { from: 0, to: Infinity, call: null }; this.overs = [this.over]; this.fresh();
  }
  fresh() { this.stream?.close?.(); this.stream = this.engine.open(); this.text = ''; this.n = 0; this.last = 0; this.queue = []; this.waiting = 0; this.sound = []; this.guess = null; this.guessed = 0; this.better = null; this.asked = 0; this.looked = 0; this.heard = null; this.voiced = []; this.from = null; this.spoke = 0; this.miss = 0; this.base = null; this.tries = 0; this.turn++; }
  // Digital voice tells when an over starts and ends, and carries the sender's call sign: V2 while they talk,
  // V1 with the very last frame. So it may name words that are on the screen already.
  signal(m) {
    const at = this.pushed / RATE;
    if ('on' in m) {
      if (this.over) this.over.to = Math.min(this.over.to, at); this.over = null;
      if (m.on) { this.overs.push(this.over = { from: at, to: Infinity, call: null }); if (this.overs.length > 60) this.overs.shift(); }
    }
    if (!m.call) return;
    this.calls.add(m.call); let o = this.overs.at(-1); if (!o || at - o.to > 1.5) return;
    if (o.call && o.call !== m.call) { const n = { from: o.told, to: o.to, call: null }; o.to = o.told; if (this.over === o) this.over = n; this.overs.push(o = n); }      // somebody else came straight after
    o.told = at; if (o.call) return; o.call = m.call;
    for (const l of this.said) for (const s of l.segs) if (s.all?.length && this.sender(s.at) === m.call) this.voices.tell(s.all, m.call, this.now());
    if (this.text) { this.early(this.heard || {}); this.draw(); }
    this.review(); this.people();
  }
  // Whose signal carried the sound at this moment.
  sender(at) { return this.overs.findLast((o) => at >= o.from - 0.2 && at < o.to + 0.4)?.call || null; }
  // `talk` says how much of this sound is a voice, 0 to 1.
  push(x, talk = 0) {
    x.talk = talk; this.queue.push(x); this.waiting += x.length; this.pushed += x.length;
    // A computer that cannot keep up must skip ahead: captions long after the words help nobody.
    if (this.waiting > BEHIND) { this.finish(); this.late++; this.say({ late: this.late }); }
  }
  // Does one small piece of work. Returns false when there is nothing left to do.
  step() {
    const x = this.queue.shift();
    if (!x) return false;
    this.waiting -= x.length; this.n += x.length; this.still += x.length;
    this.sound.push(x);
    if (this.smart) this.notice(x.talk);
    const r = this.stream.hear(x);
    if (r.text !== this.text) {
      this.text = r.text; this.last = this.n; this.still = 0;
      if (r.text) {
        this.heard = r; this.line ??= ++this.id; this.early(r); this.draw();
      }
    }
    const some = this.text || this.better;
    if (this.smart && (this.text || this.from !== null)) this.look();
    const quiet = this.n - (this.other() ? Math.max(this.last, this.spoke) : this.last);
    const long = this.smart && some ? this.n - this.began() * RATE : 0;
    const hush = this.smart && this.spoke && this.n - this.spoke > HUSH && this.n - this.last > 0.9 * RATE;      // no voice and no words: no need to wait longer
    if (some ? hush || quiet > PAUSE || (this.n > LONG && quiet > 0.4 * RATE) || (long > LIMIT && quiet > 0.35 * RATE) || long > TOP : this.n > LONG) this.finish(false);
    if (this.still > FORGET && this.voices.list.length) this.forget();      // a quarter of an hour of silence: that conversation is over
    return true;
  }
  // The first reader knows only English and stays silent in other languages, so a voice counts too.
  notice(talk) {
    const now = this.n / RATE; const on = talk > 0.25; if (on) { this.voiced.push(now); if (this.was) { this.spoke = this.n; this.still = 0; } } this.was = on;      // a single crackle is not a voice
    if (this.from === null) { const near = this.voiced.filter((t) => t > now - 2); if (near.length >= 8) this.from = Math.max(0, near[0] - 0.8); }
    else if (!this.text && !this.better && this.n - this.spoke > PAUSE) { this.from = null; this.voiced = []; this.miss = 0; }
  }
  other() { return !!this.better && (this.better.lang !== 'en' || !this.text); }
  began() {
    const t = this.heard?.times?.[0], a = t === undefined ? (this.from === null ? this.last / RATE - 1.6 : Infinity) : t - 0.6;
    return Math.max(0, t !== undefined ? t - 5 : 0, Math.min(a, this.from ?? Infinity));
  }
  ask(key, part, from, to, final) { this.say({ ask: { key, part, f: this.cut(from, to), to, final, translate: this.translate } }); }
  // While someone is talking: hand over the line so far, as often as the second reader can manage and at most
  // half of the time. Reading costs as much as the sound is long, so in a long line the part up to a pause
  // is read once more and then left alone until the line is complete.
  look() {
    const now = this.n / RATE; if (!this.work) return;      // light work: only finished lines are read again
    if (this.asked && now - this.asked < 8) return;
    const last = Math.max(this.last, this.spoke);
    const from = this.base ? this.base.to : this.began();
    if (now - from < (this.base ? 0.8 : 1.4) || now - this.looked < Math.max(LOOK, this.pace * (this.work === 2 ? 2 : 4)) * (1 + this.miss) || this.looked * RATE > last + 0.8 * RATE) return;
    this.asked = this.looked = now;
    const at = this.better && now - from > STEP + this.tries ? this.pause(from + 3, now - 0.8, now - from > STEPS) : 0;
    this.ask((at ? 'cut' : 'now') + this.turn, 'live', from, at || now, false);
  }
  // The quietest moment between two times, if it is quiet enough to be a pause. `any` takes it even if it is not.
  pause(a, b, any) {
    const loud = []; let t = 0, best = 0, low = Infinity, all = 0, n = 0;
    for (const x of this.sound) { const z = t + x.length / RATE; if (t >= a && z <= b) { let e = 0; for (const v of x) e += v * v; loud.push([(t + z) / 2, e / x.length]); all += e / x.length; n++; } t = z; }
    for (let i = 1; i < loud.length - 1; i++) { const e = (loud[i - 1][1] + loud[i][1] + loud[i + 1][1]) / 3; if (e < low) { low = e; best = loud[i][0]; } }
    return n && (any || low < 0.15 * all / n) ? best : 0;
  }
  // Puts a newly read part behind what was settled before.
  after(m) {
    const b = this.base; if (!b) return m; const put = (x, y) => (!x || !y ? x || y || '' : `${x.replace(/([^.])\.$/, '$1')} ${y}`);
    return { ...m, text: put(b.text, m.text), english: b.english || m.english ? put(b.english || b.text, m.english || m.text) : undefined };
  }
  // The line as it stands: what the second reader made of it, then the newest words of the first.
  whole() {
    const b = this.better;
    if (!b) return this.smart && this.tongue !== 'en' ? { text: '\u2026', lang: this.tongue } : { text: this.text };
    const said = mend(b.text, this.calls); if (b.lang !== 'en') return { text: b.english || b.text, lang: b.lang, ...(b.english ? { from: b.text } : {}) };
    const t = this.heard?.tokens || []; let i = t.findIndex((w, n) => /^\s/.test(w) && this.heard.times[n] > b.to - 0.35);
    let tail = i < 0 ? '' : t.slice(i).join('').trim();
    // Both readers have the words around the seam, so those are taken once.
    const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, ''), a = said.split(/\s+/).map(bare), z = tail.split(/\s+/).filter((w) => w !== '\u2026');
    for (let n = Math.min(4, z.length, a.length); n > 0; n--) if (z.slice(0, n).every((w, k) => bare(w) && bare(w) === a[a.length - n + k])) { z.splice(0, n); break; }
    tail = z.join(' ').replace(/^[.,?!\s]+/, '');
    return { text: tail ? `${said.replace(/[.\s]+$/, '')} ${tail}` : said, lang: 'en' };
  }
  learnt(parts) { for (const p of parts) if (p.call) { this.calls.add(p.call.split('/')[0]); if (this.calls.size > 40) this.calls.delete(this.calls.values().next().value); } return parts; }
  draw() { const { text, ...more } = this.whole(); this.line ??= ++this.id; this.say({ id: this.line, segs: [{ parts: this.learnt(marks(text, this.line)), voice: this.guess, ...more }], done: false }); }
  // An answer from the second reader. Where it is not sure, the first reading stays.
  answer(m) {
    this.pace = this.pace * 0.5 + m.ms / 2000;
    const l = m.final && this.said.find((x) => x.id === m.key), s = l && l.segs[m.part], brief = s && s.brief;
    const good = m.text && m.sure >= (brief ? 0.85 : m.lang === 'en' ? SURE : 0.74) && m.known >= 0.7; if (good && m.final) this.tongue = m.lang;
    if (!m.final) {
      const cut = m.key === 'cut' + this.turn; if (!cut && m.key !== 'now' + this.turn) return;
      this.asked = 0; if (cut) { if (good && m.lang === this.better?.lang) { this.base = this.better = this.after(m); this.looked = 0; this.tries = 0; this.draw(); } else this.tries += 2; return; }
      if (good && (this.text || m.known > 0.9)) { this.better = this.after(m); this.miss = 0; this.draw(); } else this.miss = Math.min(3, this.miss + 1);
      return;
    }
    if (!s) return;
    s.wait = false;
    // Text lent from the whole line, or a placeholder, goes when nothing certain was read here.
    if (!good && (s.loan || s.parts[0]?.t === '\u2026')) s.parts = [];
    if (good) {
      if (m.english) this.learnt(marks(m.text));      // a translator can spoil a spelled call, so it is taken from the original words
      const text = mend(m.lang === 'en' ? m.text : m.english || m.text, this.calls); s.parts = this.learnt(marks(text, l.id)); s.lang = m.lang; s.from = m.lang !== 'en' && m.english ? m.text : undefined; s.raw = m.text;
      if (s.ticket) this.voices.learn(s.ticket, ownCall(s.parts), ownName(s.parts), l.when, clues(s.parts));
    }
    this.show(l); this.review(); this.people();
  }
  // The operator switched translation on or off: what is on the screen stays, the next words follow the switch.
  set(m) { if ('smart' in m) { this.smart = m.smart; if (!m.smart) { this.better = this.base = null; this.asked = 0; this.tongue = 'en'; } } if ('strict' in m) { this.voices.strict(m.strict); this.review(); this.people(); } if ('work' in m) this.work = m.work; if ('translate' in m) this.translate = m.translate; }
  // Whose each part is. Short parts between two parts of one person are that person's too.
  whose(l) { const v = l.segs.map((s) => s.ticket?.voice ?? null); return v.map((x, i) => { if (x) return x; const a = v.slice(0, i).findLast(Boolean), b = v.slice(i).find(Boolean); return a && a === b ? a : null; }); }
  show(l) { const v = this.whose(l); l.was = v.join(); this.say({ id: l.id, segs: l.segs.map((s, i) => ({ parts: s.parts, voice: v[i], lang: s.lang, from: s.from })), done: true, wait: l.segs.some((s) => s.wait) }); }
  // Ends the line. `drop` throws away sound that is still waiting, which belongs to the old station.
  finish(drop = true) {
    const rest = drop ? [] : this.queue, waiting = drop ? 0 : this.waiting;
    let r = null;
    if (!drop || this.text) { r = this.stream.end(); if (!r.text) r = this.text ? { text: this.text } : null; }
    // In another language the places where a voice was heard take the place of the words' times.
    if (this.other()) r = { text: this.better.text, tokens: this.voiced.map(() => ' \u2026'), times: this.voiced };
    if (r) {
      const id = this.line ??= ++this.id; this.heard = r.tokens ? r : this.heard; this.text = r.text;
      const got = this.who(r), best = this.smart && (got.length === 1 || this.other()) ? this.whole() : null;
      const l = { id, when: this.now(), was: null, segs: got.map((g, i) => { const b = i ? null : best, text = b?.text ?? g.text.replace(/(?:\s*\u2026)+/g, '\u2026'); return { parts: this.learnt(marks(text, id)), ticket: g.ticket, all: g.all, at: this.at0 / RATE + ((g.from ?? 0) + (g.to ?? 0)) / 2, lang: b?.lang, from: b?.from, wait: this.smart, brief: got.length > 1 && !g.ticket && g.to - g.from < 0.8, loan: !!b && got.length > 1 }; }) };
      this.said.push(l); if (this.said.length > 400) this.said.shift();
      this.show(l);
      if (this.smart) got.forEach((g, i) => {
        const from = Math.max(i ? got[i - 1].to + 0.3 : 0, i ? g.from - 0.6 : this.began()), to = Math.min(got[i + 1]?.from - 0.15 || 1e9, (g.to ?? this.last / RATE) + 0.9, this.n / RATE);
        this.ask(id, i, from, to, true);
      });
      this.review(); this.people();
    }
    this.line = undefined; this.fresh(); this.queue = rest; this.waiting = waiting; this.at0 = this.pushed - waiting;
  }
  // More speech can change who said an earlier line. The window is told about every line that changed.
  review() {
    for (const l of this.said) {
      const now = this.whose(l);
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
    const sent = this.sender((this.at0 + this.n) / RATE), v = sent && this.voices.list.find((x) => x.sent === sent); if (v) { this.guess = v.id; return; }
    if (!this.voiceOf || this.guess || !r.times?.length || !this.voices.list.length) return;
    const long = r.times.at(-1) - r.times[0];
    if (long < 2.5 + this.guessed * 2 || this.guessed > 3) return;
    this.guessed++; this.guess = this.voices.peek(this.voiceOf(this.cut(Math.max(r.times[0], r.times.at(-1) - 8) - 0.2, r.times.at(-1) + 0.2)))?.id ?? null;
  }
  // Splits a line where the voice changes. Operators pause for a moment between turns, so only those places are tried.
  who(r) {
    if (!this.voiceOf || !r.times?.length) return [{ text: r.text, ticket: null, from: r.times?.[0], to: r.times?.at(-1) }];
    const runs = []; let run = null;
    r.tokens.forEach((t, i) => {
      const at = r.times[i];
      if (!run || (/^\s/.test(t) && at - run.to > GAP)) { run = { text: '', from: at, to: at, gap: run ? at - run.to : 0 }; runs.push(run); }
      run.text += t;
      if (/[\p{L}\p{N}]/u.test(t)) run.to = at;      // the engine writes a period only when the next person starts, so it says nothing about time
    });
    const span = (x) => x.to - x.from + 0.4, sent = (x) => this.sender(this.at0 / RATE + (x.from + x.to) / 2);
    const apart = (a, b) => { const x = sent(a), y = sent(b); return !!x && !!y && x !== y; };      // two signals: never one piece
    // A few words alone do not tell whose voice it is, so they join the side they are closest to.
    // After a longer pause they may be someone else's: better unmarked than under the wrong name.
    const near = (n) => (n < 0 || n + 1 >= runs.length || apart(runs[n], runs[n + 1]) ? 9 : sent(runs[n]) && sent(runs[n + 1]) ? Math.min(TURN, runs[n + 1].gap) : runs[n + 1].gap);      // the pause between one run and the next; within one signal it is one person
    for (let i; (i = runs.findIndex((x, n) => span(x) < SHORT && Math.min(near(n - 1), near(n)) <= TURN)) >= 0;) {
      const left = i > 0 && near(i - 1) <= near(i), a = left ? i - 1 : i;
      runs.splice(a, 2, { text: runs[a].text + runs[a + 1].text, from: runs[a].from, to: runs[a + 1].to, gap: runs[a].gap });
    }
    const got = runs.map((x) => {
      const s = span(x), from = sent(x); if (s < (from ? 0.7 : SHORT)) return { ...x, ticket: null };
      const parts = marks(x.text);
      return { ...x, ticket: this.voices.hear(this.voiceOf(this.cut(x.from - 0.2, Math.min(x.to, x.from + 10) + 0.3)), s, ownCall(parts), ownName(parts), this.now(), clues(parts), from) };
    }), out = [];
    // Neighbors with the same voice read better as one piece, but only where they were not a separate turn.
    for (const x of got) {
      const prev = out.at(-1);
      if (prev && x.gap <= TURN && !apart(prev, x) && (!x.ticket || !prev.ticket || prev.ticket.voice === x.ticket.voice)) { prev.text += x.text; prev.to = x.to; prev.ticket ??= x.ticket; if (x.ticket) prev.all.push(x.ticket); } else out.push({ text: x.text, ticket: x.ticket, all: x.ticket ? [x.ticket] : [], from: x.from, to: x.to });
    }
    return out.map((o) => ({ ...o, text: o.text.trim() })).filter((o) => o.text);
  }
  // Tells the window who is in the conversation, when that has changed.
  people() {
    const rude = {}; for (const l of this.said) for (const s of l.segs) if (s.ticket?.voice) rude[s.ticket.voice] = (rude[s.ticket.voice] || 0) + s.parts.filter((p) => p.fun).length;
    const list = this.voices.list.map((v) => ({ rude: rude[v.id] || 0, silent: !!v.silent, sent: !!v.sent && v.name === v.sent, id: v.id, num: v.num, color: v.color, name: v.name, first: v.first, mine: !!(v.mine || v.mineFirst), known: v.told || v.lines > 1 || v.seconds > 5 })), t = JSON.stringify([list, this.you]);
    if (t !== this.told) { this.told = t; this.say({ people: list, you: this.you }); }
  }
  sent() { if (!this.you) { this.you = true; this.people(); } }
  // The operator's own correction wins over anything heard.
  rename(id, name, first) {
    const v = this.voices.list.find((x) => x.id === id); if (!v) return;
    if (name !== v.name) { v.name = name; v.mine = !!name; }
    if (first !== v.first) { v.first = first; v.mineFirst = !!first; }
    const twin = name && this.voices.list.find((x) => x !== v && x.name === name); if (twin) return this.join(id, twin.id);      // one call, one person
    this.people();
  }
  // The operator says two voices are one person.
  join(id, other) { const a = this.voices.list.find((x) => x.id === id), b = this.voices.list.find((x) => x.id === other); if (!a || !b || a === b) return; this.voices.join(a, b); this.review(); this.people(); }
  // The operator says one part of a line is someone else.
  split(line, part) { const l = this.said.find((x) => x.id === line), s = l?.segs[part]; if (!s) return; const t = s.ticket?.voice ? s.ticket : l.segs.slice(0, part).findLast((x) => x.ticket?.voice)?.ticket; if (!t || !this.voices.split(t)) return this.say({ oops: true }); this.review(); this.people(); }
  forget() { this.voices.clear(); this.said = []; this.you = false; this.guess = null; this.still = 0; this.tongue = 'en'; this.calls.clear(); this.people(); }
}
module.exports = { Captioner, RATE };
