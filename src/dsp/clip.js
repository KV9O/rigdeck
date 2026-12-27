'use strict';
// Has this sound hit the top? Flat tops are what clipping leaves, so it takes several samples in a row:
// a loud but clean tone only touches full scale. gain: what is about to be done to it.
function clipped(f, top = 0.9999, run = 3, gain = 1) {
  let n = 0;
  for (const v of f) { if (Math.abs(v * gain) >= top) { if (++n >= run) return true; } else n = 0; }
  return false;
}
module.exports = { clipped };
