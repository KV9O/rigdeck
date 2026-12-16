'use strict';
// Finds call signs in what was said, and swear words. Spoken call signs, such as "kilo victor nine
// oscar", become KV9O; only words that add up to a well-formed call sign are changed. Every piece
// that was changed carries the words as heard.
const SAY = { alpha: 'A', alfa: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G', hotel: 'H', india: 'I', juliet: 'J', juliett: 'J', kilo: 'K', lima: 'L', mike: 'M', november: 'N', oscar: 'O', papa: 'P', quebec: 'Q', romeo: 'R', sierra: 'S', tango: 'T', uniform: 'U', victor: 'V', whiskey: 'W', whisky: 'W', xray: 'X', yankee: 'Y', zulu: 'Z',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', niner: '9' };
// Words hams use instead of the official alphabet, and numbers in other languages. They are ordinary words
// too, so they need more company before they count as part of a call.
const ALSO = Object.fromEntries(('able adam america amsterdam baker baltimore boston canada casablanca charles david denmark dog edison england florida fox france frank george germany guatemala hawaii henry honolulu ' +
  'ida italy japan john kentucky kilowatt king lincoln london mary mexico nancy nicaragua norfolk norway ocean ontario pacific paul peter portugal queen radio robert sam santiago spain sugar susan sweden ' +
  'texas tokyo tom union united venezuela victoria virginia washington william xylophone yellow yokohama young zanzibar zebra zed').split(' ').map((w) => [w, w[0].toUpperCase()]));
const COUNT = { cero: 0, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, null: 0, eins: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, 'f\u00fcnf': 5, sechs: 6, sieben: 7, acht: 8, neun: 9, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, tree: 3, fower: 4, fife: 5 };
for (const k in COUNT) COUNT[k] = String(COUNT[k]);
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
const sign = (w) => { const b = w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''); return SAY[b] || ALSO[b] || COUNT[b] || (/^[a-z0-9]$/.test(b) ? b.toUpperCase() : ''); };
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
// What each word may stand for in a call. `sure` counts words of the official alphabet, `hint` other words
// and single letters; "K as in kilo" is one word.
function spell(text) {
  const words = [...text.matchAll(/\S+/g)].map((m) => {
    const raw = m[0], bare = raw.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), one = bare.replace(/-/g, ''), w = { at: m.index, end: m.index + raw.length, raw, bare, letter: '', sure: 0, hint: 0, also: false };
    const plain = raw.replace(/[.,;!?]+$/, ''), bits = bare.split('-');
    if (SAY[one]) { w.letter = SAY[one]; w.sure = +/[A-Z]/.test(w.letter); }
    else if (ALSO[bare] || COUNT[bare]) { w.letter = ALSO[bare] || COUNT[bare]; w.hint = +!!ALSO[bare]; w.also = true; }
    else if (bits.length > 1 && bits.every((b) => SAY[b] || (/^[a-z0-9]$/.test(b) && plain === plain.toUpperCase()))) { w.letter = bits.map((b) => SAY[b] || b.toUpperCase()).join(''); w.sure = bits.filter((b) => /[A-Z]/.test(SAY[b])).length; w.hint = bits.filter((b) => /^[a-z]$/.test(b)).length; }
    else if (/^\d$/.test(bare)) w.letter = bare;
    else if (/^[a-z]$/.test(bare) && !/^[ai]\b/.test(raw)) { w.letter = bare.toUpperCase(); w.hint = +/^[A-Z]/.test(plain); }
    else if (/^(?:[A-Z]{2}|[A-Z]{1,2}\d)$/.test(plain)) { w.letter = plain; w.hint = 1; }
    return w;
  });
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i], k = /^as$/.test(words[i + 1]?.bare) && /^in$/.test(words[i + 2]?.bare) ? 3 : 0, x = k && words[i + k];
    if (x && /^[a-z]$/.test(w.bare) && x.bare[0] === w.bare) { out.push({ ...w, end: x.end, raw: x.raw, letter: w.bare.toUpperCase(), sure: 1, hint: 0 }); i += k; } else out.push(w);
  }
  return out;
}
function spokenCalls(text) {
  const words = spell(text), out = []; let from = 0;
  for (let i = 0; i < words.length; i++) {
    let best = null, s = '', sure = 0, hint = 0, also = false;
    for (let j = i; j < words.length && words[j].letter && s.length < 8; j++) {
      const w = words[j];
      if (best && sure >= 2 && /^[AI][,.]?$/.test(w.raw)) break;      // "Whiskey One Alpha Whiskey, I changed"
      if (best && w.also && (!also || /,$/.test(words[j - 1].raw))) break;      // "Whiskey One Alpha Whiskey, John here"
      s += w.letter; sure += w.sure; hint += w.hint; also ||= w.also && !!w.hint;
      if ((sure >= 2 || (sure && hint) || hint >= 3) && s.length > 3 && CALL.test(s)) best = { j, s };
      if (/[.!?]$/.test(w.raw)) break;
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
