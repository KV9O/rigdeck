'use strict';
// Keeps track of who is who during one conversation. Each stretch of speech becomes a point in a space
// where the same person lands close together. After every line all points are sorted into people again,
// so an early mistake is put right once more has been heard. Nothing is stored: a new conversation
// starts with no voices known.
const { bestCall, bestName } = require('./ident');
// From simulated conversations between real voices, on sideband, narrow and wide filters, AM and clear sound.
// AVERAGE is three quarters of what all those voices have in common; taking it away leaves what is special
// about each one. Tuned on one kind of sound only, it made different people look alike on the others.
const TUNED = { SAME: 0.4, LINK: 1, SHORT: 0.12, SURE: 2.5, MAX: 24, KEEP: 150, STRAY: 10, LOW: 0.3, CLEAR: 0, TALK: 0.1, MINE: 0.35 };
const AVERAGE = require('./average.json');
const SILENT = 10 * 60;   // seconds without a call sign before a voice is marked NO CALL
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const own = (e) => { const x = unit(Array.from(e)); return x.length === AVERAGE.length ? unit(x.map((v, i) => v - AVERAGE[i])) : x; };
const unit = (a) => { const n = Math.sqrt(dot(a, a)) || 1; return a.map((v) => v / n); };
const add = (a, b) => { const o = { ...a }; for (const k in b) o[k] = (o[k] || 0) + b[k]; return o; };
const clash = (a, b) => { const x = Object.keys(a), y = Object.keys(b); return !x.length || !y.length ? 0 : x.some((k) => k in b) ? 1 : -1; };
// Both clearly gave the same call, twice or more. Once is not enough: calls are misheard.
const same = (a, b) => Object.keys(a).some((k) => a[k] >= 4 && b[k] >= 4);
class Voices {
  constructor(limits = {}) { this.k = { ...TUNED, ...limits }; this.next = 1; this.clear(); }
  clear() { this.list = []; this.bits = []; this.count = 0; this.marked = 1; this.last = null; }
  // One stretch of speech: its description, its length in seconds, and what the speaker called themselves.
  // Returns a ticket whose `voice` says who it is, now or after more has been heard.
  hear(e, seconds, call = null, first = null, when = 0, clue = null, sent = null) {
    const x = own(e), w = Math.min(seconds, 8);
    const bit = { sum: x.map((v) => v * w), w, t: seconds, calls: call ? { [call.call]: call.sure } : {}, firsts: first ? { [first.name]: first.sure } : {}, voice: null, glue: 0, avoid: null, marks: [], from: when, to: when, id: call ? when : null };
    const mark = { voice: null, call: call?.call, first: first?.name, no: this.marked++, when }; bit.marks.push(mark); this.bits.push(bit);
    if (this.last) this.last.next = mark; this.last = mark; this.hint(bit, mark, clue); if (sent) this.stamp(bit, mark, sent, when);
    if (this.bits.length > this.k.KEEP) this.pack();
    this.sort(); return mark;
  }
  // The call sign that came with the sound itself, inside a digital signal. Unlike a spoken one it is never
  // misheard, so it decides: one call is one voice, two calls are two.
  stamp(bit, mark, sent, when) { bit.sent = mark.call = sent; bit.calls = { [sent]: 100 }; bit.id = Math.max(bit.id ?? 0, when); }
  tell(marks, sent, when) {
    let any = false; for (const mark of marks) { const bit = this.bits.find((b) => b.marks.includes(mark)); if (bit && (!bit.sent || (bit.sent !== sent && bit.marks.length === 1))) { this.stamp(bit, mark, sent, when); any = true; } }
    if (any) this.sort(); return any;
  }
  // The second reader found a call or a name that was missed at first.
  learn(mark, call, first, when, clue = null) {
    const bit = this.bits.find((b) => b.marks.includes(mark)); if (!bit) return; this.hint(bit, mark, clue);
    if (call && !bit.sent && mark.call !== call.call) { if (mark.call) delete bit.calls[mark.call]; bit.calls[call.call] = (bit.calls[call.call] || 0) + call.sure; mark.call = call.call; }
    if (call) bit.id = Math.max(bit.id ?? 0, when);
    if (first && mark.first !== first.name) { if (mark.first) delete bit.firsts[mark.first]; bit.firsts[first.name] = (bit.firsts[first.name] || 0) + first.sure; mark.first = first.name; }
    this.sort();
  }
  // What was said: whom the speaker talked to, and whether they then handed over to somebody else.
  hint(bit, mark, clue) { if (clue) { mark.over = clue.over; mark.to = [...clue.calls, ...clue.names]; } }
  // How strongly the words say that two groups are different people.
  apart(a, b) {
    let n = 0; const has = (g, k) => (g.calls[k] || 0) >= 2 || (g.firsts[k] || 0) >= 2;
    for (const [x, y] of [[a, b], [b, a]]) for (const m of x.marks) {
      if (m.over && m.next && m.next.when - m.when < 30 && y.marks.includes(m.next)) n++;
      if (m.to?.length) n += m.to.some((k) => has(y, k)) ? 0.7 : 0;
    }
    return n ? this.k.TALK * Math.min(1, n / Math.min(a.marks.length, b.marks.length)) : 0;      // how often, not how many: a few slips in a long evening must not split anyone
  }
  // A long evening: the two oldest stretches of one person become one, so the work stays small.
  pack() {
    for (let i = 0; i < this.bits.length; i++) {
      const a = this.bits[i], j = a.voice ? this.bits.findIndex((b, n) => n > i && b.voice === a.voice) : -1;
      if (j < 0) continue;
      const b = this.bits.splice(j, 1)[0]; this.bits[i] = { ...this.sumOf(a, b), voice: a.voice, glue: a.glue || b.glue }; return;
    }
    this.bits.shift();
  }
  sumOf(a, b) { return { sent: a.sent || b.sent, avoid: a.avoid || b.avoid ? [...(a.avoid || []), ...(b.avoid || [])] : null, sum: a.sum.map((v, i) => v + b.sum[i]), w: a.w + b.w, t: a.t + b.t, calls: add(a.calls, b.calls), firsts: add(a.firsts, b.firsts), marks: [...a.marks, ...b.marks], from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), id: a.id == null ? b.id : b.id == null ? a.id : Math.max(a.id, b.id) }; }
  mid(x) { const n = Math.sqrt(dot(x.sum, x.sum)), q = this.k.LINK; const f = 1 / (x.w ** q * n ** (1 - q)); return x.sum.map((v) => v * f); }
  // How alike two groups are. Calls and names count a little; they are misheard too often to count for more.
  like(a, b) {
    if (a.glue && a.glue === b.glue) return 9;
    if (a.avoid?.includes(b.glue) || b.avoid?.includes(a.glue)) return -9;
    if (a.sent && b.sent) return a.sent === b.sent ? 9 : -9;
    return dot(a.at, b.at) + (Math.min(a.t, b.t) < 3 ? this.k.SHORT : 0) + (({ 1: same(a.calls, b.calls) ? this.k.MINE : 0.2, '-1': -0.1 })[clash(a.calls, b.calls)] || 0) + 0.08 * clash(a.firsts, b.firsts) - this.apart(a, b);
  }
  // Sorts everything heard into people: the two most alike groups are joined until none are alike enough.
  sort() {
    let g = this.bits.map((b) => ({ ...b, bits: [b], at: this.mid(b) }));
    const m = g.map((a, i) => g.map((b, j) => (j < i ? this.like(a, b) : -1)));
    for (;;) {
      let best = this.k.SAME, p = null;
      for (let i = 0; i < g.length; i++) if (g[i]) for (let j = 0; j < i; j++) if (g[j] && m[i][j] >= best) { best = m[i][j]; p = [j, i]; }
      if (!p) break;
      const [i, j] = p, a = g[i], b = g[j], s = this.sumOf(a, b);
      g[i] = { ...s, bits: [...a.bits, ...b.bits], glue: a.glue || b.glue, at: this.mid(s) }; g[j] = null;
      for (let n = 0; n < g.length; n++) if (g[n] && n !== i) m[Math.max(n, i)][Math.min(n, i)] = this.like(g[n], g[i]);
    }
    g = this.strays(g.filter(Boolean));
    g = g.filter((x) => x.t >= this.k.SURE || x.glue || x.sent).sort((a, b) => b.t - a.t).slice(0, this.k.MAX);
    // Each group stays the voice it mostly was before, so that names and colors do not jump about, and one the operator named comes first.
    const old = new Map(this.list.map((v) => [v.id, v])), claims = [], now = new Map();
    for (const x of g) { const had = {}; for (const b of x.bits) if (b.voice) had[b.voice] = (had[b.voice] || 0) + b.t; for (const id in had) claims.push([had[id] + (old.get(+id)?.mine || old.get(+id)?.mineFirst ? 1e6 : 0), +id, x]); }
    for (const [, id, x] of claims.sort((a, b) => b[0] - a[0])) if (old.has(id) && !now.has(x)) { now.set(x, old.get(id)); old.delete(id); }
    for (const b of this.bits) b.voice = null;
    this.list = this.list.filter((v) => !old.has(v.id));
    for (const x of g.filter((y) => !now.has(y)).sort((a, b) => this.bits.indexOf(a.bits[0]) - this.bits.indexOf(b.bits[0]))) {
      let color = 0; while (this.list.some((v) => v.color === color)) color++;      // nobody else in this conversation has it
      const v = { id: this.next++, num: ++this.count, color, name: '', first: '' }; this.list.push(v); now.set(x, v);
    }
    for (const [x, v] of now) { v.at = unit(x.sum); v.seconds = x.t; v.sent = x.sent || null; v.told = !!(x.glue || x.sent); v.lines = x.marks.length; v.calls = x.calls; v.firsts = x.firsts; v.silent = x.to - (x.id ?? x.from) >= SILENT; for (const b of x.bits) b.voice = v.id; }
    for (const b of this.bits) for (const k of b.marks) k.voice = b.voice;
    this.list.sort((a, b) => a.num - b.num);
    for (const v of this.list) { if (!v.mine) v.name = v.sent || bestCall(v); if (!v.mineFirst) v.first = bestName(v); }
    this.names();
    // Two voices cannot share a call. The one that gave it more often keeps it.
    for (const a of this.list) for (const b of this.list) if (a !== b && a.name && a.name === b.name && !a.mine && (b.mine || (b.calls[a.name] || 0) > (a.calls[a.name] || 0) || ((b.calls[a.name] || 0) === (a.calls[a.name] || 0) && b.num < a.num))) a.name = '';
  }
  // Noise and fading can make one sentence sound like a stranger. A small group that is somewhat like
  // someone already known joins them; only one that is clearly different becomes a new person.
  strays(g) {
    for (const x of [...g].sort((a, b) => a.t - b.t)) {
      if (x.t >= this.k.STRAY || x.glue || x.sent || g.length < 2) continue;
      const near = g.filter((y) => y !== x && y.t > x.t).map((y) => [this.like(x, y), y]).sort((a, b) => b[0] - a[0]);
      if (!near.length || near[0][0] < this.k.LOW || near[0][0] - (near[1]?.[0] ?? -1) < this.k.CLEAR) continue;
      const y = near[0][1], s = this.sumOf(y, x);
      Object.assign(y, s, { bits: [...y.bits, ...x.bits], at: this.mid(s) }); g.splice(g.indexOf(x), 1);
    }
    return g;
  }
  // Two people can share a first name, but more often one of them only greeted the other.
  names() {
    for (const a of this.list) for (const b of this.list) if (a !== b && a.first && a.first === b.first && !a.mineFirst && (a.firsts[a.first] || 0) < 5 && (b.mineFirst || (b.firsts[a.first] || 0) > (a.firsts[a.first] || 0) || ((b.firsts[a.first] || 0) === (a.firsts[a.first] || 0) && b.num < a.num))) a.first = '';
  }
  // A look without learning anything, for a line that is still being spoken.
  peek(e) {
    const p = own(e), near = this.list.map((v) => [dot(v.at, p), v]).sort((a, b) => b[0] - a[0]);
    return near[0]?.[0] >= this.k.SAME + 0.08 && near[0][0] - (near[1]?.[0] ?? -1) > 0.08 ? near[0][1] : null;
  }
  // How easily a voice becomes someone new: -2 keeps more together, 2 separates more.
  strict(n) { this.k.SAME = TUNED.SAME + 0.05 * n; this.k.LOW = TUNED.LOW + 0.05 * n; if (this.bits.length) this.sort(); }
  // The operator says this stretch is someone else than the rest of its voice. Stretches that sound more like it
  // than like the others go with it, and the two are never joined again.
  split(mark) {
    const x = this.bits.find((b) => b.marks.includes(mark)), rest = this.bits.filter((b) => b !== x && x && b.voice === x.voice); if (!x || !x.voice || !rest.length) return false;
    const G = 's' + this.marked++, like = (a, b) => dot(unit(a.sum), unit(b.sum)); let mine = [x], other = rest;
    for (let i = 0; i < 4; i++) {
      const mid = (l) => ({ sum: l.reduce((a, b) => a.map((v, n) => v + b.sum[n]), new Array(x.sum.length).fill(0)) }), a = mid(mine), b = other.length ? mid(other) : null; if (!b) return false;
      const next = rest.filter((r) => like(r, a) > like(r, b) + (i ? 0 : 0.1)); if (next.length === rest.length) break; mine = [x, ...next]; other = rest.filter((r) => !next.includes(r));
    }
    if (!other.length) return false;
    const was = x.glue, away = (b) => { b.avoid = [...(b.avoid || []), G]; };
    for (const b of this.bits) if (!mine.includes(b) && was && b.avoid?.includes(was)) away(b);      // who was kept apart from the whole stays apart from both halves
    for (const b of mine) { b.glue = G; b.voice = null; } for (const b of other) away(b);
    this.sort(); return true;
  }
  // The operator says two voices are one person; from then on they always are.
  join(a, b) {
    const G = 'j' + this.marked++, all = this.bits.filter((x) => x.voice === a.id || x.voice === b.id), had = new Set(all.map((x) => x.glue).filter(Boolean)), inside = all.flatMap((x) => x.avoid || []).filter((k) => !had.has(k));
    for (const x of this.bits) if (!all.includes(x) && x.avoid?.some((k) => had.has(k))) x.avoid = [...x.avoid, G];
    for (const x of all) { x.glue = G; x.voice = a.id; x.avoid = inside.length ? [...inside] : null; }
    if (b.mine) { a.name = b.name; a.mine = true; } if (b.mineFirst) { a.first = b.first; a.mineFirst = true; }
    this.list = this.list.filter((x) => x !== b); this.sort();
  }
}
module.exports = { Voices };
