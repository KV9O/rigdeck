// The opening: a tower on a dotted earth sends KV9O in Morse, and it travels across the land as light.
const box = document.getElementById('splash'), cv = box.querySelector('canvas'), g = cv.getContext('2d', { alpha: false });
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, LENGTH = still ? 900 : 3000, UNIT = 38, KEYFROM = 260;
const keying = [];
{ let t = 0; for (const c of ['-.-', '...-', '----.', '---']) { for (const e of c) { const n = e === '-' ? 3 : 1; keying.push([t, t + n]); t += n + 1; } t += 2; } }
const keyed = (ms) => { const u = (ms - KEYFROM) / UNIT; return keying.some(([a, b]) => u >= a && u < b) ? 1 : 0; };
const ease = (x) => { x = Math.max(0, Math.min(1, x)); return 1 - (1 - x) ** 3; };
const ready = new Promise((r) => { addEventListener('load', () => requestAnimationFrame(r)); });
const RAD = Math.PI / 180, HOME = [43.1, -89.4], DOWN = 52, SPEED = 75;       // degrees seen from below; degrees a second for the waves
let W, H, d, key = 0, start = 0, over = false, dots = [];

// The land as fine dots: where each sits on the globe as seen from here, and how far it is from the tower.
const seen = (lat, lon) => { const p = lat * RAD, l = (lon - HOME[1]) * RAD, q = (HOME[0] - DOWN) * RAD; return [Math.cos(p) * Math.sin(l), Math.cos(q) * Math.sin(p) - Math.sin(q) * Math.cos(p) * Math.cos(l), Math.sin(q) * Math.sin(p) + Math.cos(q) * Math.cos(p) * Math.cos(l)]; };
// To Spain, Brazil, Hawaii and West Africa, in hops that rise above the ground.
const PATHS = [[41, 2, 450], [-23.5, -46.6, 300], [20, -156, 600], [6, -5, 800]].map(([lat, lon, from]) => {
  const a = seen(...HOME), b = seen(lat, lon), w = Math.acos(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]), far = w / RAD, hops = Math.max(2, Math.round(far / 26));
  return { from, far, hops, at: (deg) => { const t = deg / far, p = Math.sin((1 - t) * w) / Math.sin(w), q = Math.sin(t * w) / Math.sin(w), up = 1 + .085 * Math.abs(Math.sin(Math.PI * t * hops)); return [0, 1, 2].map((i) => (a[i] * p + b[i] * q) * up); } };
});
async function globe() {
  const { land } = await (await fetch('land.json')).json(), m = new OffscreenCanvas(1080, 540).getContext('2d', { willReadFrequently: true });
  m.beginPath();
  for (const r of land) { let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { const was = x; x += r[i]; y += r[i + 1]; const u = (x / 100 + 180) * 3, v = (90 - y / 100) * 3; if (i && Math.abs(x - was) < 18000) m.lineTo(u, v); else m.moveTo(u, v); } }
  m.fill('evenodd');
  const px = m.getImageData(0, 0, 1080, 540).data, N = 62000, h = seen(...HOME), out = [];
  for (let i = 0; i < N; i++) {
    const lat = Math.asin(1 - 2 * (i + .5) / N) / RAD, lon = ((i * 137.50776405) % 360) - 180, [x, y, z] = seen(lat, lon);
    if (z < .02 || !px[(Math.min(539, Math.floor((90 - lat) * 3)) * 1080 + Math.min(1079, Math.floor((lon + 180) * 3))) * 4 + 3]) continue;
    out.push([x, y, z, Math.acos(Math.min(1, x * h[0] + y * h[1] + z * h[2])) / RAD]);
  }
  dots = out;
}
function size() { d = devicePixelRatio || 1; W = cv.width = Math.round(innerWidth * d); H = cv.height = Math.round(innerHeight * d); }
function draw(ms) {
  key += ((still ? 1 : keyed(ms)) - key) * .5;
  const R = Math.max(W * .46, H * .62), up = Math.sin(DOWN * RAD), hx = W / 2, hy = H * .6, cx = hx, cy = hy + up * R, k = Math.min(W, H) / 800, come = ease(ms / 900);
  g.globalAlpha = 1; g.fillStyle = '#101213'; g.fillRect(0, 0, W, H);
  // The air above the edge of the earth, and the earth itself.
  const air = g.createRadialGradient(cx, cy, R * .96, cx, cy, R * 1.16); air.addColorStop(0, '#93c9ba00'); air.addColorStop(.2, '#93c9ba2e'); air.addColorStop(1, '#93c9ba00');
  g.globalAlpha = come; g.fillStyle = air; g.fillRect(0, 0, W, H);
  const ball = g.createRadialGradient(hx, hy, 0, cx, cy, R); ball.addColorStop(0, '#1d2526'); ball.addColorStop(.7, '#121617'); ball.addColorStop(1, '#0d1011');
  g.fillStyle = ball; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
  g.strokeStyle = '#93c9ba55'; g.lineWidth = d; g.beginPath(); g.arc(cx, cy, R, Math.PI, 0); g.stroke();
  // Every dot shows what the tower sent a moment ago: the farther away, the later.
  for (const [x, y, z, far] of dots) {
    const u = ms - far / SPEED * 1000, lit = still ? Math.exp(-far / 40) : (keyed(u - 24) + keyed(u - 8) + keyed(u + 8) + keyed(u + 24)) / 4 * Math.exp(-far / 60) * Math.min(1, .45 + far / 40), s = (.5 + .45 * z + lit * .4) * k * 1.1, px = cx + x * R, py = cy - y * R; if (py > H) continue;
    g.globalAlpha = come * Math.min(1, .14 + .3 * z + lit * .55); g.fillStyle = lit > .06 ? '#ff8a70' : '#93c9ba'; g.fillRect(px - s, py - s, 2 * s, 2 * s);
  }
  // Shortwave goes far by bouncing between the sky and the ground: a few paths hop away from the tower.
  g.lineCap = 'butt';
  for (const p of PATHS) {
    const head = still ? p.far : Math.min(p.far, Math.max(0, (ms - p.from) / 1000 * SPEED * .8)), gone = still ? 1 : 1 - ease((ms - p.from - p.far / SPEED / .8 * 1000 - 500) / 900); if (!head) continue;
    let was = null; const leg = p.far / p.hops, step = leg / 26, n = Math.ceil(head / step - 1e-6);
    for (let i = 0; i <= n; i++) {
      const a = Math.min(head, i * step), v = p.at(a), q = [cx + v[0] * R, cy - v[1] * R - 87 * k * come * Math.max(0, 1 - a / leg) ** 2], hid = v[2] < 0 && v[0] ** 2 + v[1] ** 2 < 1;
      if (was && !hid) { const near = Math.exp(-(head - a) / 16); g.globalAlpha = come * gone * (.3 + .7 * near); g.strokeStyle = near > .6 ? '#ffd9cf' : '#ff7a5e'; g.lineWidth = (1 + .9 * near) * k * 1.2; g.beginPath(); g.moveTo(...was); g.lineTo(...q); g.stroke(); }
      was = hid ? null : q;
    }
    // Where it touches down, a small ring opens.
    for (let j = 1; j <= p.hops; j++) { const a = p.far * j / p.hops, u = still ? .5 : (head - a) / 22 + (head >= p.far && !still ? Math.max(0, (ms - p.from) / 1000 * SPEED * .8 - p.far) / 22 : 0); if (u < 0 || u > 1) continue; const v = p.at(a); if (v[2] < .05) continue; g.globalAlpha = come * (1 - u); g.strokeStyle = '#ffb3a0'; g.lineWidth = 1.2 * k; g.beginPath(); g.ellipse(cx + v[0] * R, cy - v[1] * R, (2 + u * 16) * k, (2 + u * 16) * k * (.35 + .65 * v[2]), 0, 0, 7); g.stroke(); }
    if (was && head < p.far) { g.globalAlpha = come; g.fillStyle = '#fff'; g.beginPath(); g.arc(...was, 2.6 * k, 0, 7); g.fill(); }
  }
  // The tower.
  const T = 74 * k * come, at = (u, v) => [hx + u * T, hy - v * T]; g.globalAlpha = come; g.lineCap = g.lineJoin = 'round';
  const tip = at(0, 1.18), halo = g.createRadialGradient(...tip, 0, ...tip, 90 * k); halo.addColorStop(0, '#ff5a40aa'); halo.addColorStop(.25, '#ff5a4038'); halo.addColorStop(1, '#ff5a4000');
  g.globalAlpha = key * come; g.fillStyle = halo; g.fillRect(tip[0] - 90 * k, tip[1] - 90 * k, 180 * k, 180 * k); g.globalAlpha = come;
  const side = (v) => .24 * (1 - v) + .025, line = (...p) => { p.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](...at(...q))); };
  g.beginPath(); line([-side(0), 0], [-side(1), 1], [side(1), 1], [side(0), 0]); line([0, 1], [0, 1.18]);
  for (let i = 0; i < 5; i++) { const a = 1 - .74 ** i, b = i === 4 ? 1 : 1 - .74 ** (i + 1); line([-side(a), a], [side(b), b]); line([side(a), a], [-side(b), b]); }
  g.strokeStyle = '#ff5a40'; g.lineWidth = 1.7 * k; g.stroke();
  g.fillStyle = key > .5 ? '#fff' : '#ff8a70'; g.beginPath(); g.arc(...tip, (2.6 + key * 1.6) * k, 0, 7); g.fill(); g.globalAlpha = 1;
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
Promise.all([ready, Promise.race([globe().catch(() => {}), new Promise((r) => setTimeout(r, 600))])]).then(() => { box.classList.add('go'); requestAnimationFrame(frame); });
// If the window is hidden nothing is drawn, and the opening must still end.
setTimeout(finish, LENGTH + 2500);
