'use strict';
// Which call sign did the speaker give as their own? Operators say the other station's call first and
// their own after "this is", or their own at the very end: "W1AW, this is KV9O", "KV9O, clear".
const OWN = /\b(?:this is|this here is|here is|my call(?: ?sign)?(?: is)?|i am|i'm|de)[\s,:]*$/i;
const LAST = /^[\s,.]*(?:here|clear|standing by|listening|monitoring|over|out|back to you|portable|mobile|qrz|73|is clear|and clear)\b/i;
const OTHER = /\b(?:back to|over to|thanks|thank you|hello|hi|hey|calling|for|with|from|is this|was that|copy|go ahead|worked|heard|and|q\s?r\s?z)[\s,]*$/i;
// Takes the pieces from marks(). Returns { call, sure }: sure 2 for "this is", 1 for a weaker hint.
function ownCall(parts) {
  let best = null;
  parts.forEach((p, i) => {
    if (!p.call) return;
    const before = parts[i - 1]?.t ?? '', after = parts[i + 1]?.t ?? '';
    const question = /^\s*\?/.test(after) || /\b(?:is|was) this is\s*$/i.test(before);
    const sure = question ? 0 : OWN.test(before) ? 2 : !OTHER.test(before) && LAST.test(after) ? 1 : 0;
    if (sure && (!best || sure >= best.sure)) best = { call: p.call.split('/')[0], sure };
  });
  return best;
}
// Adds up what a voice has called itself. A name sticks once there is enough for it, and only a
// clearly better one replaces it. A name typed by the operator is never changed.
function note(voice, own, others) {
  if (!own) return false;
  voice.calls[own.call] = (voice.calls[own.call] || 0) + own.sure;
  if (voice.mine) return false;
  const [[call, n], second] = Object.entries(voice.calls).sort((a, b) => b[1] - a[1]);
  const taken = others.find((o) => o !== voice && o.name === call);
  if (n < 2 || (second && n - second[1] < 2 && voice.name) || call === voice.name) return false;
  // Two voices cannot share a call. The one that gave it more often keeps it.
  if (taken) { if (taken.mine || (taken.calls[call] || 0) >= n) return false; taken.name = ''; }
  voice.name = call; return true;
}
module.exports = { ownCall, note };
