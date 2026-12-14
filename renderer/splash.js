// The opening: a band comes to life, and the signal in the middle sends KV9O in Morse.
const box = document.getElementById('splash'), cv = box.querySelector('canvas'), g = cv.getContext('2d', { alpha: false });
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, LENGTH = still ? 900 : 2700, UNIT = 38, KEYFROM = 260;
const keying = [];
{ let t = 0; for (const c of ['-.-', '...-', '----.', '---']) { for (const e of c) { const n = e === '-' ? 3 : 1; keying.push([t, t + n]); t += n + 1; } t += 2; } }
const keyed = (ms) => { const u = (ms - KEYFROM) / UNIT; return keying.some(([a, b]) => u >= a && u < b) ? 1 : 0; };
// Where the signals sit (0 to 1 across), how strong, how wide, when they appear.
const SIG = [[.07, .22, 5, 500], [.17, .42, 9, 150], [.27, .3, 4, 800], [.36, .58, 12, 350], [.64, .5, 10, 250], [.73, .28, 4, 900], [.82, .46, 8, 450], [.93, .2, 5, 700]];
const STOPS = [[0, 15, 16, 17], [.25, 24, 44, 50], [.5, 60, 113, 111], [.75, 147, 201, 186], [1, 252, 245, 226]];
const ink = (v) => { v = Math.max(0, Math.min(1, v)); let i = 1; while (STOPS[i][0] < v) i++; const a = STOPS[i - 1], b = STOPS[i], k = (v - a[0]) / (b[0] - a[0]); return [1, 2, 3].map((n) => a[n] + (b[n] - a[n]) * k); };
const ease = (x) => { x = Math.max(0, Math.min(1, x)); return 1 - (1 - x) ** 3; };
const ready = new Promise((r) => { addEventListener('load', () => requestAnimationFrame(r)); });
let W, H, mid, d, key = 0, start = 0, over = false, row = null, fall = document.createElement('canvas'), fg, last = 0;

function size() {
  d = devicePixelRatio || 1; W = cv.width = Math.round(innerWidth * d); H = cv.height = Math.round(innerHeight * d); mid = Math.round(H * .6);
  fall.width = 480; fall.height = 130; fg = fall.getContext('2d', { alpha: false }); fg.fillStyle = '#0f1011'; fg.fillRect(0, 0, 480, 130); row = fg.createImageData(480, 1);
}
function level(x, ms) {
  let v = .05 + .035 * Math.random();
  for (const [at, high, wide, from] of SIG) { const k = (x - at) * 1000 / wide; if (Math.abs(k) < 4) v += high * ease((ms - from) / 600) * (.82 + .18 * Math.sin(ms / 90 + at * 50)) * Math.exp(-k * k / 2); }
  const k = (x - .5) * 1000 / 9; if (Math.abs(k) < 5) v += key * Math.exp(-k * k / 2);
  return v * ease(ms / 400);
}
function draw(ms) {
  key += ((still ? 1 : keyed(ms)) - key) * .55;
  const N = 480, v = new Float32Array(N); for (let i = 0; i < N; i++) v[i] = level(i / (N - 1), ms);
  // Waterfall, one line every 20 ms whatever the screen's speed.
  for (let n = last ? Math.min(8, Math.floor((ms - last) / 20)) : 1; n > 0; n--) {
    last = Math.max(last + 20, ms - 160);
    fg.drawImage(fall, 0, 1);
    for (let i = 0; i < N; i++) { const c = ink(v[i] * 1.15 * (.85 + .15 * Math.random()) - .03); row.data.set([c[0], c[1], c[2], 255], i * 4); }
    fg.putImageData(row, 0, 0);
  }
  g.fillStyle = '#17181a'; g.fillRect(0, 0, W, H);
  g.imageSmoothingEnabled = true; g.drawImage(fall, 0, 0, N, 130, 0, mid, W, H - mid);
  const fade = g.createLinearGradient(0, mid, 0, H); fade.addColorStop(0, '#17181a00'); fade.addColorStop(1, '#17181a'); g.fillStyle = fade; g.fillRect(0, mid, W, H - mid);
  const tall = H * .22; g.beginPath(); g.moveTo(0, mid);
  for (let i = 0; i < N; i++) g.lineTo(i / (N - 1) * W, mid - v[i] * tall);
  g.lineTo(W, mid); const glow = g.createLinearGradient(0, mid - tall, 0, mid); glow.addColorStop(0, '#93c9ba66'); glow.addColorStop(1, '#93c9ba08'); g.fillStyle = glow; g.fill();
  g.beginPath(); for (let i = 0; i < N; i++) g.lineTo(i / (N - 1) * W, mid - v[i] * tall);
  g.lineWidth = 1.6 * d; g.lineJoin = 'round'; g.strokeStyle = '#ebe9e2'; g.stroke();
}
function frame(now) {
  if (over) return;
  start ||= now;
  if (cv.width !== Math.round(innerWidth * (devicePixelRatio || 1)) || cv.height !== Math.round(innerHeight * (devicePixelRatio || 1))) size();
  draw(now - start);
  if (now - start > LENGTH) return finish();
  requestAnimationFrame(frame);
}
let done;
export const splashDone = new Promise((r) => { done = r; });
export function finish(at) {
  if (over) return;
  over = true;
  removeEventListener('keydown', skip, true);
  box.classList.add('gone');
  done();
  setTimeout(() => box.remove(), at === 'now' || still ? 0 : 420);
}
function skip(e) { e.preventDefault(); e.stopPropagation(); finish(); }
addEventListener('keydown', skip, true);
box.onclick = () => finish();
size();
ready.then(() => { box.classList.add('go'); requestAnimationFrame(frame); });
// If the window is hidden nothing is drawn, and the opening must still end.
setTimeout(finish, LENGTH + 2500);
