'use strict';
// Keeps track of who is who during one conversation. Each voice is a point in a space where the same
// person lands close together. Nothing is stored: a new conversation starts with no voices known.
const TUNED = { SAME: 0.65, MAYBE: 0.54, MERGE: 0.7, LEARN: 2.5, MAX: 24 };   // from simulated conversations with noise and tuning errors
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const unit = (a) => { const n = Math.sqrt(dot(a, a)) || 1; return a.map((v) => v / n); };
class Voices {
  constructor(limits = {}) { this.k = { ...TUNED, ...limits }; this.next = 1; this.clear(); }
  clear() { this.list = []; this.count = 0; }
  // Whose voice is this? `seconds` is how much speech it was made from. Returns the voice, or null when unsure.
  hear(e, seconds) {
    const p = unit(Array.from(e));
    const near = this.list.map((v) => [dot(v.at, p), v]).sort((a, b) => b[0] - a[0]), [best = -1, v] = near[0] || [], second = near[1]?.[0] ?? -1;
    if (v && best >= this.k.SAME && best - second > 0.04) { this.learn(v, p, seconds); return v; }
    if (v && best >= this.k.MAYBE && best - second > 0.08) return v;             // close enough to show, not to learn from
    if (best >= this.k.MAYBE || seconds < this.k.LEARN || this.list.length >= this.k.MAX) return null;
    let color = 0; while (this.list.some((x) => x.color === color)) color++;      // nobody else in this conversation has it
    const fresh = { id: this.next++, num: ++this.count, color, sum: p.map((x) => x * seconds), at: p, seconds, lines: 1, calls: {}, name: '' };
    this.list.push(fresh); return fresh;
  }
  // A look without learning anything, for a line that is still being spoken.
  peek(e) {
    const p = unit(Array.from(e)), near = this.list.map((v) => [dot(v.at, p), v]).sort((a, b) => b[0] - a[0]);
    return near[0]?.[0] >= this.k.SAME && near[0][0] - (near[1]?.[0] ?? -1) > 0.08 ? near[0][1] : null;
  }
  learn(v, p, seconds) {
    const w = Math.min(seconds, 8); v.sum = v.sum.map((x, i) => x + p[i] * w); v.at = unit(v.sum); v.seconds += seconds; v.lines++;
  }
  // Two voices that turn out to be one person become one. Returns [kept, gone] or null.
  merge() {
    for (const a of this.list) for (const b of this.list) {
      if (a.id >= b.id || dot(a.at, b.at) < this.k.MERGE || (a.name && b.name && a.name !== b.name)) continue;
      return this.join(a, b);
    }
    return null;
  }
  join(a, b) {
    a.sum = a.sum.map((x, i) => x + b.sum[i]); a.at = unit(a.sum); a.seconds += b.seconds; a.lines += b.lines;
    for (const [c, n] of Object.entries(b.calls)) a.calls[c] = (a.calls[c] || 0) + n;
    if (!a.name) { a.name = b.name; a.mine = b.mine; }
    this.list = this.list.filter((x) => x !== b); return [a, b];
  }
}
module.exports = { Voices };
