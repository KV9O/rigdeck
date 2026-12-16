'use strict';
// Is this a broadcast station, and which one? The frequency and mode say whether it can be one, and
// what is said on the air gives the name. A few stations are always on the same spot.
const BANDS = [[148.5, 283.5], [530, 1710], [2300, 2495], [3200, 3400], [4750, 4995], [5005, 5060], [5730, 6300], [7300, 7600], [9250, 9995], [11500, 12160], [13570, 13870], [15030, 15800], [17480, 17900], [18900, 19020], [21450, 21850], [25670, 26100], [87500, 108000]];
const TIME = { 2500: 'WWV time signal', 3330: 'CHU Canada time signal', 5000: 'WWV time signal', 7850: 'CHU Canada time signal', 10000: 'WWV time signal', 14670: 'CHU Canada time signal', 15000: 'WWV time signal', 20000: 'WWV time signal', 25000: 'WWV time signal' };
const KNOWN = [
  ['BBC World Service', /\bBBC\b/i], ['Radio New Zealand', /\bRadio New Zealand\b|\bRNZ\b/i], ['Voice of America', /\bVoice of America\b|\bVOA\b/], ['Radio Havana Cuba', /\bRadio Havana\b/i],
  ['China Radio International', /\bChina Radio International\b|\bCGTN Radio\b/i], ['WWCR', /\bW\W?W\W?C\W?R\b|\bWorld ?Wide Christian Radio\b/i], ['WRMI', /\bW\W?R\W?M\W?I\b|\bRadio Miami International\b/i], ['WBCQ', /\bW\W?B\W?C\W?Q\b/i], ['WINB', /\bW\W?I\W?N\W?B\b/], ['WTWW', /\bW\W?T\W?W\W?W\b/],
  ['KBS World Radio', /\bKBS World\b/i], ['NHK World', /\bNHK\b|\bRadio Japan\b/i], ['Radio Romania International', /\bRadio Romania\b/i], ['Voice of Korea', /\bVoice of Korea\b/i], ['Voice of Turkey', /\bVoice of Turk(?:ey|iye)\b/i], ['Voice of Greece', /\bVoice of Greece\b/i],
  ['All India Radio', /\bAll India Radio\b/i], ['Radio Taiwan International', /\bRadio Taiwan\b/i], ['Vatican Radio', /\bVatican Radio\b/i], ['Radio Prague', /\bRadio Prague\b/i], ['Deutsche Welle', /\bDeutsche Welle\b/i], ['Radio France Internationale', /\bRadio France Inter/i], ['Voice of Vietnam', /\bVoice of Vietnam\b/i], ['Reach Beyond Australia', /\bReach Beyond Australia\b/i]
];
// North American calls, as in "WGN" or "K D K A". WHO and the like count only when said as a station.
const CALL = /(^|[^A-Za-z])([KW](?:[A-Z]{2,3}|(?:[ .-]+[A-Z]){2,3}))(?![A-Za-z])/g, PLAIN = new Set(['WHO', 'WAR', 'WAS', 'WHY', 'WAY', 'KEY', 'WIFI', 'WIN', 'WEB']);
const SAID = /(?:listening to|tuned to|tuned in to|this is|here on|you're on|welcome to|station|radio|AM|FM)[\s,]*$/i, AFTER = /^[\s,-]*(?:radio|AM|FM|news|news ?radio|talk|\d{3,4}\b)/i;
const BRAND = /\b(?:listening to|tuned to|tuned in to) ((?:(?:The|[A-Z0-9][\w.'&-]*)(?: |$)){1,5})/;
const place = (hz, mode) => {
  const k = hz / 1000, t = Object.keys(TIME).find((f) => Math.abs(k - f) <= 2);
  if (t) return { name: TIME[t] };
  return (mode === 'AM' || (mode === 'FM' && k >= 87500)) && BANDS.some(([a, b]) => k >= a && k <= b) ? { name: '' } : null;
};
function hints(text) {
  const out = [];
  for (const [name, is] of KNOWN) if (is.test(text)) out.push([name, 2]);
  for (const m of text.matchAll(CALL)) {
    const call = m[2].replace(/[^A-Z]/g, ''), at = m.index + m[1].length, near = SAID.test(text.slice(0, at)) || AFTER.test(text.slice(at + m[2].length));
    if (call.length > 2 && !out.some((o) => o[0] === call) && (near || !PLAIN.has(call))) out.push([call, near ? 2 : 1]);
  }
  const b = BRAND.exec(text)?.[1].trim().replace(/[.,]$/, '');
  if (b && b.length > 3 && !out.length && !/^(?:The|This|Us|Me|I)$/.test(b)) out.push([b, 1]);
  return out;
}
class Broadcast {
  constructor(tell) { this.tell = tell; this.at = 0; this.now = null; this.heard = new Map(); }
  // Called whenever the radio's frequency or mode may have changed. More than 1 kHz away is another station.
  tune(hz, mode, online = true) {
    if (Math.abs((hz || 0) - this.at) > 1000) { this.at = hz || 0; this.heard.clear(); }
    this.set(online && hz ? place(this.at, mode) : null);
  }
  listen(text) {
    if (!this.now || this.fixed) return;
    for (const [name, n] of hints(text)) this.heard.set(name, (this.heard.get(name) || 0) + n);
    this.set({ name: '' });
  }
  set(p) {
    this.fixed = !!p?.name;
    const [top] = [...this.heard].sort((a, b) => b[1] - a[1]);
    const next = p && { name: p.name || (top?.[1] >= 2 ? top[0] : '') };
    if (JSON.stringify(next) !== JSON.stringify(this.now)) { this.now = next; this.tell(next); }
  }
}
module.exports = { Broadcast, place, hints };
