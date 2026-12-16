'use strict';
// The picture of sound that the second reader looks at: 128 bands, a hundred times a second,
// each band leveled over the whole piece.
const N = 512, WIN = 400, HOP = 160, BANDS = 128, RATE = 16000, SMALL = 2 ** -24;
const hann = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1)));
const cos = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N)), sin = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / N));
const rev = Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); return r; });
const toMel = (f) => (f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27)), toHz = (m) => (m < 15 ? m * (200 / 3) : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27)));
const bank = (() => {
  const top = toMel(RATE / 2), at = Array.from({ length: BANDS + 2 }, (_, i) => toHz((top * i) / (BANDS + 1)));
  return Array.from({ length: BANDS }, (_, b) => {
    const [l, c, r] = at.slice(b, b + 3), w = [];
    for (let k = 0; k <= N / 2; k++) { const f = (k * RATE) / N, v = Math.max(0, Math.min((f - l) / (c - l), (r - f) / (r - c))); if (v > 0) w.push([k, (v * 2) / (r - l)]); }
    return w;
  });
})();
function mel(x) {
  const T = Math.floor(x.length / HOP), out = new Float32Array(BANDS * T), re = new Float64Array(N), im = new Float64Array(N), pow = new Float64Array(N / 2 + 1);
  const at = (i) => (i < 0 || i >= x.length ? 0 : i ? x[i] - 0.97 * x[i - 1] : x[0]);
  for (let t = 0; t < T; t++) {
    const from = t * HOP - WIN / 2; re.fill(0); im.fill(0);
    for (let i = 0; i < WIN; i++) re[rev[i + (N - WIN) / 2]] = at(from + i) * hann[i];
    for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, q = N / s; for (let a = 0; a < N; a += s) for (let k = 0; k < h; k++) { const c = cos[k * q], d = sin[k * q], u = a + k, v = u + h, p = re[v] * c + im[v] * d, g = im[v] * c - re[v] * d; re[v] = re[u] - p; im[v] = im[u] - g; re[u] += p; im[u] += g; } }
    for (let k = 0; k <= N / 2; k++) pow[k] = re[k] * re[k] + im[k] * im[k];
    for (let b = 0; b < BANDS; b++) { let e = 0; for (const [k, w] of bank[b]) e += pow[k] * w; out[b * T + t] = Math.log(e + SMALL); }
  }
  for (let b = 0; b < BANDS; b++) {
    const r = out.subarray(b * T, b * T + T); let m = 0, v = 0; for (const y of r) m += y; m /= T;
    for (const y of r) v += (y - m) ** 2; v = Math.sqrt(v / Math.max(1, T - 1)) + 1e-5; for (let i = 0; i < T; i++) r[i] = (r[i] - m) / v;
  }
  return { data: out, dims: [1, BANDS, T] };
}
module.exports = { mel };
