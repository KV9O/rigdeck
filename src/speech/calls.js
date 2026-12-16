'use strict';
// Finds call signs in what was said, and swear words. Spoken call signs, such as "kilo victor nine
// oscar", become KV9O; only words that add up to a well-formed call sign are changed. Every piece
// that was changed carries the words as heard.
const SAY = { alpha: 'A', alfa: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G', hotel: 'H', india: 'I', juliet: 'J', juliett: 'J', kilo: 'K', lima: 'L', mike: 'M', november: 'N', oscar: 'O', papa: 'P', quebec: 'Q', romeo: 'R', sierra: 'S', tango: 'T', uniform: 'U', victor: 'V', whiskey: 'W', whisky: 'W', xray: 'X', yankee: 'Y', zulu: 'Z',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', niner: '9' };
// Only prefixes that countries really use: one letter from this list, two letters, or a digit and a letter.
const START = '(?:[BFGIKMNRW]|[A-PR-Z][A-Z]|[2-9][A-Z])', CALL = new RegExp(`^${START}\\d{1,2}[A-Z]{1,4}$`);
const WRITTEN = new RegExp(`^${START}\\d{1,2}[A-Z]{1,4}(?:/[A-Z0-9]{1,3})?$`, 'i');
// A swear word becomes a radio mishap, which the window covers with a little cartoon. The same place in the same line always gets the same one.
const RUDE = /^(?:(?:mother)?fuck(?:s|ed|er|ers|ing|in|in')?|(?:bull|horse)?shit(?:s|ty|ted|ting|head|heads)?|bitch(?:es|ing|y)?|ass(?:hole|holes|hat)|bastards?|(?:god)?damn(?:ed|it)?|(?:god ?)?damn it|dickheads?|pricks?|piss(?:ed|ing)?|crap(?:py)?)$/i;
const MISHAP = ['fried radio', 'lightning strike', 'angry tube', 'blown fuse'];
// Two radio expressions the model spells oddly.
const tidy = (t) => t.replace(/\bC two(?:,? C two)+\b/gi, (m) => m.replace(/C two/gi, 'CQ')).replace(/\bC\.? ?Q\b/gi, 'CQ').replace(/\bseventy[- ]three\b/gi, '73');
function marks(text, seed = 0) {
  let rude = 0;
  return spokenCalls(tidy(text)).flatMap((p) => {
    if (p.call) return [p];
    const out = []; let from = 0;
    for (const m of p.t.matchAll(/\b(?:god ?)?damn it\b|[A-Za-z0-9/']+/gi)) {
      const one = WRITTEN.test(m[0]) ? { t: m[0].toUpperCase(), call: m[0].toUpperCase() } : RUDE.test(m[0]) ? { t: MISHAP[(seed + rude++) % MISHAP.length], fun: true, said: m[0] } : null;
      if (!one) continue;
      if (m.index > from) out.push({ t: p.t.slice(from, m.index) });
      out.push(one); from = m.index + m[0].length;
    }
    if (from < p.t.length) out.push({ t: p.t.slice(from) });
    return out;
  });
}
// The sign a spoken word stands for in a call: "kilo" is K, "9" is 9.
const sign = (w) => { const b = w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''); return SAY[b] || (/^[a-z0-9]$/.test(b) ? b.toUpperCase() : ''); };
// "Kilo Victor 9 Oster" is KV9O when KV9O has been heard in this conversation: all signs but one fit.
function mend(text, calls) {
  let words = text.split(/\s+/);
  for (const call of calls) for (let i = 0; i + call.length <= words.length; i++) {
    const got = words.slice(i, i + call.length).map(sign), fit = got.filter((c, n) => c === call[n]).length;
    if (fit < 3 || fit !== call.length - 1 || (got.every(Boolean) && CALL.test(got.join('')))) continue;
    words.splice(i, call.length, call + (/[.,?!]+$/.exec(words[i + call.length - 1])?.[0] || ''));
  }
  return words.join(' ');
}
function spokenCalls(text) {
  const words = [...text.matchAll(/\S+/g)].map((m) => {
    const bare = m[0].toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''), one = bare.replace(/-/g, '');
    const letter = SAY[one] || (/^\d$|^[a-z]$/.test(one) && !/^[ai]\b/.test(m[0]) ? one.toUpperCase() : '') || (/^[a-z]+(-[a-z]+)+$/.test(bare) ? bare.split('-').map((w) => SAY[w] || '?').join('') : '');
    return { at: m.index, end: m.index + m[0].length, raw: m[0], letter: letter.includes('?') ? '' : letter, spoken: !!SAY[one] || (bare.includes('-') && !!letter), stop: /[,.;!?]$/.test(m[0]) };
  });
  const out = []; let from = 0;
  for (let i = 0; i < words.length; i++) {
    let best = null, s = '', spoken = 0;
    for (let j = i; j < words.length && words[j].letter && s.length < 8; j++) {
      if (best && spoken >= 2 && /^[AI][,.]?$/.test(words[j].raw)) break;      // "Whiskey One Alpha Whiskey, I changed"
      s += words[j].letter; spoken += words[j].spoken && /[A-Z]/.test(words[j].letter);
      if (spoken >= 2 && s.length > 3 && CALL.test(s)) best = { j, s };
      if (words[j].stop && /[.!?]$/.test(words[j].raw)) break;
    }
    if (!best) continue;
    const a = words[i].at, b = words[best.j], said = text.slice(a, b.end), tail = /[,.;!?]+$/.exec(said)?.[0] || '';
    if (a > from) out.push({ t: text.slice(from, a) });
    out.push({ t: best.s, call: best.s, said: said.slice(0, said.length - tail.length) }); from = b.end - tail.length; i = best.j;
  }
  if (from < text.length) out.push({ t: text.slice(from) });
  return out;
}
module.exports = { marks, isCall: (s) => typeof s === 'string' && WRITTEN.test(s), mend };
