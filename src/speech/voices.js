'use strict';
// Keeps track of who is who during one conversation. Each stretch of speech becomes a point in a space
// where the same person lands close together. After every line all points are sorted into people again,
// so an early mistake is put right once more has been heard. Nothing is stored: a new conversation
// starts with no voices known.
const { bestCall, bestName } = require('./ident');
const TUNED = { SAME: 0.5, LINK: 1, SHORT: 0.12, SURE: 2.5, MAX: 24, KEEP: 150 };   // from simulated radio conversations between real voices
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const unit = (a) => { const n = Math.sqrt(dot(a, a)) || 1; return a.map((v) => v / n); };
const add = (a, b) => { const o = { ...a }; for (const k in b) o[k] = (o[k] || 0) + b[k]; return o; };
const clash = (a, b) => { const x = Object.keys(a), y = Object.keys(b); return !x.length || !y.length ? 0 : x.some((k) => k in b) ? 1 : -1; };
class Voices {
  constructor(limits = {}) { this.k = { ...TUNED, ...limits }; this.next = 1; this.clear(); }
  clear() { this.list = []; this.bits = []; this.count = 0; }
  // One stretch of speech: its description, its length in seconds, and what the speaker called themselves.
  // Returns a ticket whose `voice` says who it is, now or after more has been heard.
  hear(e, seconds, call = null, first = null) {
    const x = unit(Array.from(e)), w = Math.min(seconds, 8);
    const bit = { sum: x.map((v) => v * w), w, t: seconds, calls: call ? { [call.call]: call.sure } : {}, firsts: first ? { [first.name]: first.sure } : {}, voice: null, glue: 0, marks: [] };
    const mark = { voice: null }; bit.marks.push(mark); this.bits.push(bit);
    if (this.bits.length > this.k.KEEP) this.pack();
    this.sort(); return mark;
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
  sumOf(a, b) { return { sum: a.sum.map((v, i) => v + b.sum[i]), w: a.w + b.w, t: a.t + b.t, calls: add(a.calls, b.calls), firsts: add(a.firsts, b.firsts), marks: [...a.marks, ...b.marks] }; }
  mid(x) { const n = Math.sqrt(dot(x.sum, x.sum)), q = this.k.LINK; const f = 1 / (x.w ** q * n ** (1 - q)); return x.sum.map((v) => v * f); }
  // How alike two groups are. Calls and names count a little; they are misheard too often to count for more.
  like(a, b) {
    if (a.glue && a.glue === b.glue) return 9;
    return dot(a.at, b.at) + (Math.min(a.t, b.t) < 3 ? this.k.SHORT : 0) + 0.1 * clash(a.calls, b.calls) + 0.08 * clash(a.firsts, b.firsts);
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
    g = g.filter((x) => x && x.t >= this.k.SURE).sort((a, b) => b.t - a.t).slice(0, this.k.MAX);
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
    for (const [x, v] of now) { v.at = unit(x.sum); v.seconds = x.t; v.lines = x.marks.length; v.calls = x.calls; v.firsts = x.firsts; for (const b of x.bits) b.voice = v.id; }
    for (const b of this.bits) for (const k of b.marks) k.voice = b.voice;
    this.list.sort((a, b) => a.num - b.num);
    for (const v of this.list) { if (!v.mine) v.name = bestCall(v); if (!v.mineFirst) v.first = bestName(v); }
    // Two voices cannot share a call. The one that gave it more often keeps it.
    for (const a of this.list) for (const b of this.list) if (a !== b && a.name && a.name === b.name && !a.mine && (b.mine || (b.calls[a.name] || 0) > (a.calls[a.name] || 0) || ((b.calls[a.name] || 0) === (a.calls[a.name] || 0) && b.num < a.num))) a.name = '';
  }
  // A look without learning anything, for a line that is still being spoken.
  peek(e) {
    const p = unit(Array.from(e)), near = this.list.map((v) => [dot(v.at, p), v]).sort((a, b) => b[0] - a[0]);
    return near[0]?.[0] >= this.k.SAME + 0.08 && near[0][0] - (near[1]?.[0] ?? -1) > 0.08 ? near[0][1] : null;
  }
  // The operator says two voices are one person; from then on they always are.
  join(a, b) {
    for (const x of this.bits) if (x.voice === a.id || x.voice === b.id) { x.glue = a.glue ||= a.id; x.voice = a.id; }
    if (b.mine) { a.name = b.name; a.mine = true; } if (b.mineFirst) { a.first = b.first; a.mineFirst = true; }
    this.list = this.list.filter((x) => x !== b); this.sort();
  }
}
module.exports = { Voices };
