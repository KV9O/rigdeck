// Stations sorted into the frequencies they share: where people are talking first, then the most people. Two radios never agree to the last hertz.
(() => {
  const NEAR = 300;
  const most = (list) => { const n = new Map(); for (const v of list) n.set(v, (n.get(v) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]; };
  // `isMe` says which entry is the operator, who is shown but not counted; `now` is the time.
  function groups(list, isMe = () => false, now = Date.now()) {
    const left = [...list], out = [];
    while (left.length) {
      const mid = most(left.map((s) => s.freq)), all = left.filter((s) => Math.abs(s.freq - mid) <= NEAR);
      for (const s of all) left.splice(left.indexOf(s), 1);
      const others = all.filter((s) => !isMe(s)), talk = others.filter((s) => s.tx), last = Math.max(0, ...others.map((s) => s.last || 0));
      // 2: talking, or was within five minutes, so the pauses in a conversation don't move it. 1: within fifteen. 0: quiet.
      const active = talk.length || now - last < 5 * 60000 ? 2 : now - last < 15 * 60000 ? 1 : 0;
      out.push({ active, freq: talk[0]?.freq ?? mid, rade: talk[0]?.rade ?? most(all.map((s) => s.rade)), list: all, count: others.length, talking: talk.length, last, fresh: others.filter((s) => now - s.last < 15 * 60000).length });
    }
    return out.sort((a, b) => b.active - a.active || b.count - a.count || b.talking - a.talking || b.fresh - a.fresh || a.freq - b.freq);
  }
  // Someone using RigDeck: every program on the FreeDV list says its own name.
  globalThis.onRigDeck = (s) => /^RigDeck\b/i.test(s.soft || '');
  globalThis.groupStations = groups; globalThis.NEAR_HZ = NEAR;
})();
if (typeof module !== 'undefined') module.exports = { groups: globalThis.groupStations, onRigDeck: globalThis.onRigDeck };
