// The RADE map: a flat world (the Natural Earth projection) with your longitude in the middle, where countries
// are nearly true to shape. Zooming only magnifies. Lines to stations are great circles, the way signals travel.
// Everything is drawn here from land.json; no map service is asked for anything.
const RAD = Math.PI / 180, EARTH = 6371, NEAR = 500, CLOSE = 2200, TAU = 2 * Math.PI;      // km from the middle to the top: the closest by hand, and by itself
const TX = '#ff5a40';        // your own signal going out
const HERE = '#8fc7ff';      // on your frequency; the same blue as --here in app.css
const wrap = (d) => ((d + 540) % 360) - 180;
export function place(grid) {
  const g = String(grid || '').toUpperCase();
  if (!/^[A-R]{2}\d\d/.test(g)) return null;
  const c = (i) => g.charCodeAt(i) - 65;
  let lon = c(0) * 20 - 180 + g[2] * 2, lat = c(1) * 10 - 90 + +g[3];
  if (/^[A-X]{2}/.test(g.slice(4))) { lon += (c(4) + 0.5) / 12; lat += (c(5) + 0.5) / 24; } else { lon += 1; lat += 0.5; }
  return { lat, lon };
}
// Distance in km and heading in degrees from a to b.
export function way(a, b) {
  const p = a.lat * RAD, q = b.lat * RAD, l = (b.lon - a.lon) * RAD;
  const h = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(l / 2) ** 2;
  return { km: 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))), deg: (Math.atan2(Math.sin(l) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(l)) / RAD + 360) % 360 };
}
// Latitude to how wide and how high it is drawn, for an earth of radius 1.
const across = (f) => { const q = f * f, r = q * q; return 0.8707 - 0.131979 * q + r * (-0.013791 + r * q * (0.003971 - 0.001529 * q)); };
const upward = (f) => { const q = f * f, r = q * q; return f * (1.007226 + q * (0.015085 + r * (-0.044475 + 0.028874 * q - 0.005916 * r))); };
const TALL = upward(Math.PI / 2) * EARTH, WIDE = across(0) * Math.PI * EARTH;
export const flat = (p, mid) => { const f = p.lat * RAD; return [wrap(p.lon - mid) * RAD * across(f) * EARTH, upward(f) * EARTH]; };
const level = (y) => { let a = -Math.PI / 2, b = -a; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (upward(m) * EARTH < y) a = m; else b = m; } return (a + b) / 2; };
// How strongly a red line shows: there in a third of a second while they hear you, gone two and a half seconds after.
export const glow = (v, on, ms) => (on ? Math.min(1, v + ms / 330) : Math.max(0, v - ms / 2500));
// How much a station still counts in an outline: fully while it is on your frequency, then less and
// less for two minutes after it was last there. What was heard fades from eight to ten minutes old.
export const stay = (goneFor, reportAge) => Math.max(0, Math.min(1, 1 - goneFor / 120000, (600000 - reportAge) / 120000));
// How far your signal reached in every direction (km, one for every 2 degrees), from the stations that heard you:
// a smooth shape with a lobe toward each, like the pattern of an antenna. `list` has their headings and distances.
export function reach(list) {
  if (!list.length) return null;
  const least = Math.min(1400, Math.max(...list.map((s) => s.km)) * 0.4);
  return Array.from({ length: 180 }, (_, i) => { let q = least ** 3; for (const s of list) { const d = Math.abs(wrap(i * 2 - s.deg)) / 44; q += (s.km * 1.04 * Math.exp(-d * d)) ** 3; } return Math.min(17000, q ** (1 / 3)); });
}
// Someone else using RigDeck: a smaller tower on their dot, with a light that flashes twice, then rests.
function pal(c, x, y, color, lit) {
  const top = y - 18, path = () => { c.beginPath(); c.moveTo(x - 4.5, y - 2); c.lineTo(x, top); c.lineTo(x + 4.5, y - 2); c.moveTo(x - 3.4, y - 6); c.lineTo(x + 2.2, y - 10.5); c.moveTo(x + 3.4, y - 6); c.lineTo(x - 2.2, y - 10.5); };
  c.save(); c.lineCap = c.lineJoin = 'round';
  c.strokeStyle = '#101314e0'; c.lineWidth = 4; path(); c.stroke(); c.strokeStyle = color; c.lineWidth = 1.3; path(); c.stroke();
  c.fillStyle = '#ff5a40'; c.globalAlpha = lit * 0.45; c.beginPath(); c.arc(x, top, 3 + lit * 5, 0, TAU); c.fill();
  c.globalAlpha = 1; c.fillStyle = lit > 0.5 ? '#fff' : '#ff8a73'; c.beginPath(); c.arc(x, top, 1.9 + lit * 0.9, 0, TAU); c.fill(); c.restore();
}
const flash = (t) => { const p = (t / 1900) % 1, one = (at) => Math.exp(-(((p - at) / 0.055) ** 2)); return Math.max(one(0.15), one(0.36)); };
// Your station: a small lattice tower, standing on x, y.
function tower(c, x, y, sending, seen) {
  const path = () => { c.beginPath(); c.moveTo(x - 6, y); c.lineTo(x - 1, y - 18); c.lineTo(x + 1, y - 18); c.lineTo(x + 6, y); c.moveTo(x, y - 18); c.lineTo(x, y - 23); c.moveTo(x - 5.2, y - 3); c.lineTo(x + 3.6, y - 9); c.moveTo(x + 5.2, y - 3); c.lineTo(x - 3.6, y - 9); c.moveTo(x - 3.6, y - 9); c.lineTo(x + 2.2, y - 14); c.moveTo(x + 3.6, y - 9); c.lineTo(x - 2.2, y - 14); };
  c.save(); c.lineCap = c.lineJoin = 'round';
  c.strokeStyle = '#101314e0'; c.lineWidth = 4.5; path(); c.stroke();
  if (sending) { c.shadowColor = TX; c.shadowBlur = 12; }
  c.strokeStyle = sending ? '#ff8a73' : seen ? TX : '#8b8d89'; c.lineWidth = 1.5; path(); c.stroke();
  c.fillStyle = sending ? '#fff' : seen ? '#ff8a73' : '#8b8d89'; c.beginPath(); c.arc(x, y - 23.5, 2.2, 0, TAU); c.fill(); c.restore();
}
// The point `km` from p at heading `deg`.
const off = (p, km, deg) => { const d = km / EARTH, a = p.lat * RAD, h = deg * RAD, q = Math.asin(Math.max(-1, Math.min(1, Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(h)))); return { lat: q / RAD, lon: wrap(p.lon + Math.atan2(Math.sin(h) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(q)) / RAD) }; };
// Long straight stretches get points in between, so that they bend with the map.
const unpack = (r) => { const p = []; let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { const u = x, v = y; x += r[i]; y += r[i + 1]; const n = i && Math.abs(r[i]) < 18000 ? Math.ceil(Math.max(Math.abs(r[i]), Math.abs(r[i + 1])) / 300) : 1; for (let k = 1; k <= n; k++) p.push([(u + (x - u) * k / n) / 100, (v + (y - v) * k / n) / 100]); if (!i) p[0] = [x / 100, y / 100]; } return p; };
// Where the sun stands overhead.
export function sun(t) {
  const n = t / 864e5 - 10957.5, g = (357.528 + 0.9856003 * n) * RAD, L = 280.46 + 0.9856474 * n, e = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const ra = Math.atan2(Math.cos(23.439 * RAD) * Math.sin(e), Math.cos(e)) / RAD;
  return { lat: Math.asin(Math.sin(23.439 * RAD) * Math.sin(e)) / RAD, lon: wrap(ra - ((280.46062 + 360.98564737 * n) % 360)) };
}

export async function makeMap(canvas, { fit, onPick, onHand }) {
  const data = await (await fetch('land.json')).json(), land = data.land.map(unpack), border = data.border.map(unpack);
  // A picture of the world: how much land is at each point.
  const W = 4096, H = 2048, world = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
  world.fillStyle = '#fff'; world.beginPath();
  // A coast that crosses the date line goes on past the edge of the picture, and is drawn again on the other side.
  for (const r of land) {
    let turn = 0; const xs = r.map(([x, y], i) => { const d = i ? x - r[i - 1][0] : 0; if (Math.abs(d) > 180 && y > -89) turn -= 360 * Math.sign(d); return x + turn; });
    // Around the pole: closed along the bottom.
    const pole = Math.abs(xs[xs.length - 1] - xs[0]) > 180, lo = Math.min(...xs), hi = Math.max(...xs);
    for (const by of [0, ...(hi > 180 ? [-360] : []), ...(lo < -180 ? [360] : [])]) {
      xs.forEach((x, i) => world[i ? 'lineTo' : 'moveTo']((x + by + 180) / 360 * W, (90 - r[i][1]) / 180 * H));
      if (pole) { world.lineTo((xs[xs.length - 1] + by + 180) / 360 * W, H); world.lineTo((xs[0] + by + 180) / 360 * W, H); }
      world.closePath();
    }
  }
  world.fill('evenodd');
  const px = world.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H); for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let blink = 0;
  let home = { lat: 35, lon: -45 }, own = false, cam = null, aim = null, hand = false, drag = null, moved = false, rings = [], glide = null, hover = null, rolling = null, base = null, key = '', dots = [], state = { stations: [], picked: null }, frame = 0, last = 0; const air = new Map();
  const sides = [{ name: 'ears', key: 'heard', pens: [['#f0cf870a', 5], ['#f0cf8757', 1]] }, { name: 'cover', key: 'mine', fill: true, pens: [['#ff8a700e', 7], ['#ff9a8468', 1]] }].map((o) => ({ ...o, told: new Map(), cover: null, shown: 0, glint: 0 }));

  // The camera: which point of the map (km) is in the middle, and how many pixels a km gets.
  const size = () => { const w = canvas.clientWidth, h = canvas.clientHeight; return { w, h, least: Math.min((w - 16) / 2 / WIDE, (h - 16) / 2 / TALL), most: h / 2 / NEAR }; };
  // Never past the edge of the world. All of it in view stands beside the text on the left.
  const box = (sel) => { const e = canvas.parentElement.querySelector(sel); if (!e || e.hidden) return null; const a = e.getBoundingClientRect(), b = canvas.getBoundingClientRect(); return a.width ? [a.left - b.left - 6, a.top - b.top - 6, a.right - b.left + 6, a.bottom - b.top + 6] : null; };
  const free = (z) => { const wide = z.w > 620, card = wide && state.picked && box('.mapcard'); return { l: wide ? 240 : 14, r: card ? z.w - card[0] + 12 : 14 }; };
  const hold = (c, z = size()) => {
    const k = Math.max(z.least, Math.min(z.most, c.k)), a = z.w / 2 / k, b = z.h / 2 / k, spare = a - WIDE, room = z.w > 620 ? Math.min(spare - 8 / k, 116 / k) : 0;
    return { k, x: spare > 0 ? -Math.max(0, room) : Math.max(-WIDE + a, Math.min(WIDE - a, c.x)), y: b > TALL ? 0 : Math.max(-TALL + b, Math.min(TALL - b, c.y)) };
  };
  const xy = (p, z) => { const [x, y] = flat(p, home.lon); return [z.w / 2 + (x - cam.x) * cam.k, z.h / 2 - (y - cam.y) * cam.k, x]; };
  // Draws a chain of places, lifting the pen where the map is cut on the far side of the earth.
  const trace = (c, list, z) => { let q = null; for (const p of list) { const a = xy(p, z); if (q && Math.abs(a[2] - q[2]) < WIDE * 0.8) c.lineTo(a[0], a[1]); else c.moveTo(a[0], a[1]); q = a; } };

  function paintBase(z, rough) {
    const dpr = devicePixelRatio, f = Math.min(1, (rough ? 620 : 1700) / (z.w * dpr)) * dpr, w = Math.round(z.w * f), h = Math.round(z.h * f), c = new OffscreenCanvas(w, h), x = c.getContext('2d'), im = x.createImageData(w, h), o = im.data;
    const s = sun(Date.now()), ss = Math.sin(s.lat * RAD), cs = Math.cos(s.lat * RAD), mid = home.lon * RAD, sl = s.lon * RAD;
    for (let j = 0; j < h; j++) {
      const y = cam.y + (z.h / 2 - (j + 0.5) / f) / cam.k; if (Math.abs(y) >= TALL) continue;
      const lat = level(y), sp = Math.sin(lat) * ss, cp = Math.cos(lat) * cs, per = 1 / (EARTH * across(lat)), end = Math.PI / per, step = 1 / f / cam.k;
      const fy = Math.max(0, Math.min(H - 1.001, (0.5 - lat / Math.PI) * H - 0.5)), y0 = Math.floor(fy), ay = fy - y0, r0 = y0 * W, r1 = r0 + W;
      let X = cam.x + (0.5 / f - z.w / 2) / cam.k;
      for (let i = 0, k = j * w * 4; i < w; i++, k += 4, X += step) {
        const inside = (end - Math.abs(X)) / step; if (inside <= 0) continue;
        const lon = mid + X * per, fx = ((((lon / TAU + 0.5) % 1) + 1) % 1) * W - 0.5, x0 = Math.floor(fx), ax = fx - x0, a = (x0 + W) % W, b = (x0 + 1) % W;
        // Land with a clean edge, however close.
        let m = ((mask[r0 + a] * (1 - ax) + mask[r0 + b] * ax) * (1 - ay) + (mask[r1 + a] * (1 - ax) + mask[r1 + b] * ax) * ay) / 255; m = Math.max(0, Math.min(1, (m - 0.3) / 0.4)); m = m * m * (3 - 2 * m);
        const up = sp + cp * Math.cos(lon - sl), t = Math.max(0, Math.min(1, (up + 0.2) / 0.32)), day = t * t * (3 - 2 * t);
        o[k] = (12 + 8 * day) * (1 - m) + (35 + 36 * day) * m; o[k + 1] = (18 + 19 * day) * (1 - m) + (45 + 48 * day) * m; o[k + 2] = (24 + 24 * day) * (1 - m) + (46 + 40 * day) * m;
        o[k + 3] = 255 * Math.min(1, inside);
      }
    }
    x.putImageData(im, 0, 0);
    const full = new OffscreenCanvas(Math.round(z.w * dpr), Math.round(z.h * dpr)), g = full.getContext('2d'); g.scale(dpr, dpr); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, z.w, z.h);
    g.lineJoin = 'round'; const near = Math.min(1, Math.log2(cam.k / z.least) / 2);
    for (const [set, color, wide] of [[border, `rgba(255,255,255,${0.1 + 0.12 * near})`, 0.8], [land, '#93c9ba14', 4], [land, '#a5d8ca78', 0.9]]) {
      g.strokeStyle = color; g.lineWidth = wide; g.beginPath();
      for (const r of set) { let q = null; for (const [lon, lat] of r) { const cutHere = Math.abs(lon) > 179.8 || lat < -89; const a = cutHere ? null : xy({ lon, lat }, z); if (a) { if (q && Math.abs(a[2] - q[2]) < WIDE * 0.8) g.lineTo(a[0], a[1]); else g.moveTo(a[0], a[1]); } q = a; } }
      g.stroke();
    }
    // The edge of the world.
    g.strokeStyle = '#93c9ba33'; g.lineWidth = 1; g.beginPath();
    for (const side of [-1, 1]) for (let lat = -90; lat <= 90; lat += 3) { const a = z.w / 2 + (side * Math.PI * across(lat * RAD) * EARTH - cam.x) * cam.k, b = z.h / 2 - (upward(lat * RAD) * EARTH - cam.y) * cam.k; if (lat > -90) g.lineTo(a, b); else g.moveTo(a, b); }
    g.stroke();
    // Everything at the same round distance from you.
    rings = [];
    if (own) {
      const mi = state.miles ? 1.609344 : 1; g.font = '10px system-ui'; g.textAlign = 'center'; let was = 0;
      for (const v of [100, 250, 500, 1000, 2000, 4000, 6000, 9000]) {
        const r = v * mi * cam.k; if (r - was < 70 || v * mi > 15000) continue; was = r;
        g.strokeStyle = '#ffffff17'; g.setLineDash([2, 5]); g.beginPath(); trace(g, Array.from({ length: 181 }, (_, i) => off(home, v * mi, i * 2)), z); g.stroke(); g.setLineDash([]);
        const [a, b] = xy(off(home, v * mi, 180), z); if (b < z.h - 6 && a > 0) rings.push([v.toLocaleString() + (state.miles ? ' mi' : ' km'), a, b - 4]);
      }
    }
    // Shade under the text on the left.
    if (z.w > 620) { const q = g.createLinearGradient(0, 0, 300, 0); q.addColorStop(0, '#0d0f10e0'); q.addColorStop(0.6, '#0d0f108c'); q.addColorStop(1, '#0d0f1000'); g.fillStyle = q; g.fillRect(0, 0, 300, z.h); }
    return full;
  }
  function draw(t = performance.now()) {
    frame = 0; clearTimeout(blink);
    if (!canvas.offsetParent || document.hidden) return;
    const [c, w, h] = fit(canvas), g = size(); if (w < 60 || h < 60) return;
    if (!cam) { cam = hold(aim || { x: 0, y: 0, k: 0 }, g); if (!hand) follow(); if (glide) { cam = hold(glide.to, g); glide = null; } }
    if (glide) { const u = Math.min(1, (t - glide.t) / 900), e = Math.max(0, u * u * (3 - 2 * u)), a = glide.from, b = glide.to, k = a.k * (b.k / a.k) ** e, m = Math.abs(b.k / a.k - 1) < 0.01 ? e : (1 / a.k - 1 / k) / (1 / a.k - 1 / b.k); cam = u >= 1 ? b : { k, x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m }; if (u >= 1) glide = null; }
    cam = hold(cam, g);
    const busyNow = !!(glide || rolling || drag), k = [w, h, devicePixelRatio, home.lat, home.lon, own, cam.x, cam.y, cam.k, busyNow, state.miles, Math.floor(Date.now() / 120000)].join();
    if (k !== key) { base = paintBase(g, busyNow); key = k; }
    c.clearRect(0, 0, w, h); c.drawImage(base, 0, 0, w, h);
    // Contacts outside the picture wait at its edge, beside the text.
    const { l } = free(g), mx = (l + w - 14) / 2, at = new Map(state.stations.map((s) => {
      const q = xy(s.at, g), dx = q[0] - mx, dy = q[1] - h / 2, inside = q[0] > 4 && q[0] < w - 4 && q[1] > 4 && q[1] < h - 4, out = Math.max(Math.abs(dx) / (mx - l), Math.abs(dy) / (h / 2 - 14));
      return [s.id, inside || out < 1 ? [q[0], q[1], null] : [mx + dx / out, h / 2 + dy / out, Math.atan2(dy, dx)]];
    }));
    const [hx, hy] = xy(home, g), move = !still.matches; let busy = false; c.lineCap = c.lineJoin = 'round';
    // Lines only to those you are in contact with; `path` runs from 1 down to 0 as a contact grows old.
    const ray = (s, color, wide, live, inward, aside, k, comet) => {
      if (!own || k <= 0) return;
      const d = way(home, s.at), n = Math.max(12, Math.min(90, Math.ceil(d.km / 150))), pts = Array.from({ length: n + 1 }, (_, i) => xy(off(home, d.km * i / n, d.deg), g));
      const line = pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, side = Math.abs(b[2] - a[2]) > WIDE * 0.8 ? 0 : aside * Math.sin(Math.PI * Math.min(1, Math.min(i, n - i) * 6 / n) / 2); return [p[0] - (b[1] - a[1]) / l * side, p[1] + (b[0] - a[0]) / l * side, p[2]]; });
      c.globalAlpha = k;
      const pen = (style, w) => { c.strokeStyle = style; c.lineWidth = w; c.beginPath(); line.forEach((p, i) => { if (i && Math.abs(p[2] - line[i - 1][2]) < WIDE * 0.8) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); }); c.stroke(); };
      if (live) { pen(color + '18', wide + 11); pen(color + '38', wide + 5); }
      pen(color + (live ? 'ff' : '70'), wide);
      // Your signal on its way: bright pulses with a trail, leaving you and running to them.
      if (comet && move) {
        busy = true; const spot = (u) => { const q = Math.max(0, Math.min(1, u)) * n, j = Math.min(n - 1, Math.floor(q)), a = line[j], b = line[j + 1]; return Math.abs(a[2] - b[2]) > WIDE * 0.8 ? a : [a[0] + (b[0] - a[0]) * (q - j), a[1] + (b[1] - a[1]) * (q - j), a[2]]; };
        for (let i = 0; i < 2; i++) {
          const u = ((t / 1500 + i / 2) % 1) * 1.16, tail = 0.16; let a = spot(u - tail);
          for (let m = 1; m <= 10; m++) { const b = spot(u - tail + tail * m / 10); if (Math.abs(a[2] - b[2]) < WIDE * 0.8) { c.globalAlpha = k * (m / 10) ** 2; c.strokeStyle = '#ffd9cf'; c.lineWidth = wide * (0.5 + 0.8 * m / 10) + 0.6; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); } a = b; }
          if (u <= 1) { c.fillStyle = TX; c.globalAlpha = k * 0.35; c.beginPath(); c.arc(a[0], a[1], wide + 4.5, 0, TAU); c.fill(); c.fillStyle = '#fff'; c.globalAlpha = k; c.beginPath(); c.arc(a[0], a[1], wide * 0.6 + 1.3, 0, TAU); c.fill(); }
        }
      } else if (live && move) { busy = true; for (let i = 0; i < 3; i++) { let u = (t / 2200 + i / 3) % 1; if (inward) u = 1 - u; const q = u * n, j = Math.min(n - 1, Math.floor(q)), a = line[j], b = line[j + 1]; if (Math.abs(a[2] - b[2]) > WIDE * 0.8) continue; c.fillStyle = '#fff'; c.globalAlpha = k * Math.sin(u * Math.PI); c.beginPath(); c.arc(a[0] + (b[0] - a[0]) * (q - j), a[1] + (b[1] - a[1]) * (q - j), wide * 0.6 + 0.9, 0, TAU); c.fill(); } }
      c.globalAlpha = 1;
    };
    const thick = (h) => 1.2 + Math.max(0, Math.min(30, h.snr + 5)) / 12;
    // Heard both ways: the two lines run side by side.
    for (const s of state.stations) { if (!s.path) continue; const both = s.mine && s.heard ? 2.2 : 0; if (s.heard) ray(s, '#f0cf87', thick(s.heard), s.heard.live, true, both, s.path); if (s.mine) ray(s, '#93c9ba', thick(s.mine), false, false, -both, s.path * (1 - (air.get(s.id) || 0))); }
    // While you transmit, a red line goes to everyone hearing you at that moment, contact or not. It fades when you
    // stop, so that the lines for receiving are clear to see again.
    const ms = Math.min(5000, t - last); last = t;
    // Between your transmissions: two outlines. Coral is how far you were heard. It opens from where you are as the red
    // lines fade, a glint runs around it, and then it rests. Gold, a bare line, is how far away you heard others: where
    // it goes past the coral, you hear people who don't hear you. Both step back while you are hearing someone, and
    // both start again on another frequency.
    const now = Date.now(), quiet = state.stations.some((s) => s.heard?.live) ? 0.45 : 1;
    for (const o of sides) {
      const { told, key } = o; let left = 0; const lobes = [];
      for (const s of state.stations) if (s[key]) told.set(s.id, { call: s.call, at: s.at, when: s[key].at, seen: s.here ? now : told.get(s.id)?.seen ?? s[key].at });
      for (const [id, m] of told) { m.w = m.when < state.since ? 0 : stay(now - m.seen, now - m.when); if (!m.w) { told.delete(id); continue; } left = Math.max(left, m.w); const w = way(home, m.at); lobes.push({ deg: w.deg, km: w.km * m.w }); }
      const goal = own ? reach(lobes) : null, open = !!goal && !state.sending;
      if (still.matches) o.shown = +open; else { const v = open ? Math.min(1, o.shown + ms / 1500) : Math.max(0, o.shown - ms / 350); if (v !== o.shown) busy = true; if (!o.shown && v) o.glint = t; o.shown = v; }
      if (goal) { if (!o.cover || still.matches || !o.shown) o.cover = goal; else { let far = 0; o.cover = o.cover.map((r, i) => { const d = goal[i] - r; far = Math.max(far, Math.abs(d)); return r + d * (1 - Math.exp(-ms / 260)); }); if (far > 8) busy = true; else o.cover = goal; } }
      if (o.shown && o.cover && left) {
        const e = 1 - (1 - o.shown) ** 3, pts = o.cover.map((r, i) => xy(off(home, r * e, i * 2), g)), jump = (a, b) => Math.abs(a[2] - b[2]) > WIDE * 0.8;
        const line = (from, n) => { c.beginPath(); for (let i = 0; i <= n; i++) { const p = pts[(from + i) % 180]; if (i && !jump(p, pts[(from + i - 1) % 180])) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); } };
        c.save(); c.globalAlpha = Math.min(1, o.shown * 2) * quiet * left;
        if (o.fill && pts.every((p, i) => !jump(p, pts[(i + 1) % 180]))) { const f = c.createRadialGradient(hx, hy, 0, hx, hy, Math.max(1, ...pts.map((p) => Math.hypot(p[0] - hx, p[1] - hy)))); f.addColorStop(0, '#ff8a7000'); f.addColorStop(0.6, '#ff8a7008'); f.addColorStop(1, '#ff8a701a'); c.fillStyle = f; line(0, 180); c.fill(); }
        for (const [color, w] of o.pens) { c.strokeStyle = color; c.lineWidth = w; line(0, 180); c.stroke(); }
        const u = (t - o.glint) / 3200; if (o.fill && move && u < 1) { busy = true; const at = Math.floor((u % 1) * 180), fade = 0.45 * Math.min(1, u * 5, (1 - u) * 3); for (let k = 0; k < 6; k++) { c.globalAlpha = quiet * left * fade * ((k + 1) / 6) ** 2; c.strokeStyle = '#ffd9cf'; c.lineWidth = 1.2; line((at + k * 4) % 180, 4); c.stroke(); } }
        c.restore();
      }
      canvas.dataset[o.name] = own ? (o.shown * left).toFixed(1) : '0.0'; canvas.dataset[o.name + 'By'] = [...told.values()].map((m) => `${m.call} ${m.w.toFixed(3)}`).join();
    }
    for (const s of state.stations) {
      const on = !!(state.sending && s.mine?.live), was = air.get(s.id) || 0, v = still.matches ? +on : glow(was, on, ms);
      if (v > 0) air.set(s.id, v); else air.delete(s.id);
      if (v !== +on) busy = true;
      if (v > 0 && s.mine) ray(s, TX, thick(s.mine) + 0.4, on, false, 0, v, true);
    }
    for (const id of air.keys()) if (!state.stations.some((s) => s.id === id)) air.delete(id);
    canvas.dataset.air = own ? state.stations.filter((s) => air.has(s.id)).map((s) => `${s.call} ${air.get(s.id).toFixed(1)}`).join() : '';
    canvas.dataset.lines = own ? state.stations.filter((s) => s.path).map((s) => `${s.call} ${s.path.toFixed(1)}`).join() : '';
    dots = []; let blinks = false;
    const text = box('.maphead'), card = box('.mapcard');
    const order = [...state.stations].sort((a, b) => rank(a) - rank(b));
    for (const s of order) {
      const [x, y, away] = at.get(s.id); if (rank(s) < 2 && (away !== null || (text && x < text[2] && y > text[1] && y < text[3]))) continue;
      const live = s.mine?.live, color = s.tx ? '#ff6a50' : live ? '#c9f3e8' : s.heard?.live ? '#f0cf87' : s.mine ? '#93c9ba' : s.heard ? '#f0cf87' : s.here ? HERE : '#7d807c', r = s.tx || live ? 4.5 : s.mine || s.heard || s.here ? 4 : 2.5;
      if (s.tx || live) { const u = move ? (t / 1400 + x) % 1 : 0.4; busy ||= move; c.strokeStyle = color; c.globalAlpha = (1 - u) * 0.8; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, r + 1 + u * 12, 0, TAU); c.stroke(); c.globalAlpha = 1; }
      if (away !== null) {       // an arrow toward one outside the picture
        c.save(); c.translate(x, y); c.rotate(away); c.fillStyle = color; c.strokeStyle = s.id === state.picked ? '#fff' : '#101314'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(8, 0); c.lineTo(-5, -6); c.lineTo(-2, 0); c.lineTo(-5, 6); c.closePath(); c.fill(); c.stroke(); c.restore();
        dots.push({ s, x, y }); continue;
      }
      c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
      if (s.id === state.picked) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, r + 4, 0, TAU); c.stroke(); }
      if (s.mine && s.heard && !s.tx) { c.fillStyle = '#f0cf87'; c.beginPath(); c.arc(x, y, r, -TAU / 4, TAU / 4); c.fill(); }       // heard both ways: half green, half gold
      if (s.here) { c.strokeStyle = HERE; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, r + 3, 0, TAU); c.stroke(); }
      if (s.rig) { pal(c, x, y, rank(s) < 2 ? '#c9c8c2' : color, move ? flash(t) : 0.6); blinks = true; }
      dots.push({ s, x, y });
    }
    // Rings spread from you for as long as you transmit.
    if (own && state.sending && move) { busy = true; for (let i = 0; i < 2; i++) { const u = (t / 1500 + i / 2) % 1; c.strokeStyle = TX; c.globalAlpha = (1 - u) ** 1.5 * 0.85; c.lineWidth = 1.8; c.beginPath(); c.arc(hx, hy - 23, 3 + u * 28, 0, TAU); c.stroke(); } c.globalAlpha = 1; }
    // Your tower: red while others can see you, gray while they can't.
    if (own) tower(c, hx, hy, state.sending, state.seen);
    // Names, the ones that matter first; one that would cover another waits for you to zoom or click.
    const taken = [text, card, box('.maptools'), own && [hx - 9, hy - 28, hx + 9, hy + 4], ...dots.filter((d) => d.s.rig && at.get(d.s.id)[2] === null).map((d) => d.mast = [d.x - 6, d.y - 22, d.x + 6, d.y - 3])].filter(Boolean);
    c.textAlign = 'left'; c.lineWidth = 3; c.strokeStyle = '#101314d9';
    if (own && state.me) { c.font = '700 13px system-ui'; const tw = c.measureText(state.me).width, tx = hx + 13 + tw > g.w - 4 ? hx - 13 - tw : hx + 12; c.lineWidth = 4; c.strokeText(state.me, tx, hy - 12); c.fillStyle = state.seen ? '#fff' : '#b9b8b2'; c.fillText(state.me, tx, hy - 12); c.lineWidth = 3; taken.push([tx - 2, hy - 25, tx + tw + 2, hy - 7]); }
    canvas.dataset.me = own ? `${state.me} ${state.seen ? 'red' : 'gray'}` : '';
    for (const { s, x, y } of [...dots].reverse()) {
      const top = rank(s) >= 2; c.font = (top ? '600 12px' : '11px') + ' system-ui'; const tw = c.measureText(s.call).width, left = x + 9 + tw > g.w - 4;
      const tx = left ? x - 9 - tw : x + 8, box = [tx - 2, y - 8, tx + tw + 2, y + 7];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      taken.push(box); dots.find((d) => d.s === s).box = box; c.strokeText(s.call, tx, y + 4); c.fillStyle = s.here ? HERE : top ? '#fff' : '#8f918d'; c.fillText(s.call, tx, y + 4);
    }
    c.font = '10px system-ui'; c.textAlign = 'center'; c.fillStyle = '#b9b8b28c';
    for (const [text, x, y] of rings) if (!taken.some((b) => x - 24 < b[2] && x + 24 > b[0] && y - 9 < b[3] && y + 2 > b[1])) c.fillText(text, x, y);
    c.textAlign = 'left';
    // Point at a station, or its name, for how far away it is, its frequency and its mode.
    const o = dots.find((d) => d.s.id === hover); canvas.dataset.tip = o ? [o.s.call, o.s.far, o.s.tuned, o.s.rig && 'Using RigDeck!'].filter(Boolean).join(' ') : '';
    if (o) {
      c.font = '600 12px system-ui'; const a = c.measureText(o.s.call).width, b = o.s.far ? c.measureText(o.s.far).width + 9 : 0; c.font = '12px system-ui';
      const more = [o.s.tuned && [o.s.tuned, '#c9c8c2'], o.s.rig && ['Using RigDeck!', '#ff9a87']].filter(Boolean), tall = 24 + 17 * more.length, wide = Math.max(a + b, ...more.map((m) => c.measureText(m[0]).width)) + 16, y = Math.max(2, Math.min(g.h - tall - 2, o.y - tall / 2)), over = o.x + 9 + wide > g.w - 4 || (card && o.x < card[0] && o.x + 9 + wide > card[0] && y + tall > card[1]), X = over ? o.x - 9 - wide : o.x + 9;
      c.fillStyle = '#26292bf5'; c.strokeStyle = '#ffffff40'; c.lineWidth = 1; c.beginPath(); c.roundRect(X, y, wide, tall, 4); c.fill(); c.stroke();
      more.forEach(([say, ink], i) => { c.fillStyle = ink; c.fillText(say, X + 8, y + 33 + 17 * i); }); c.font = '600 12px system-ui';
      c.fillStyle = '#fff'; c.fillText(o.s.call, X + 8, y + 16); if (b) { c.fillStyle = '#93c9ba'; c.fillText(o.s.far, X + 17 + a, y + 16); }
    }
    canvas.dataset.reach = Math.round(h / 2 / cam.k); canvas.dataset.mid = `${Math.round(cam.x)},${Math.round(cam.y)}`; if (glide) again(); else if (busy) frame = setTimeout(() => requestAnimationFrame(draw), 33); else if (blinks && move) blink = setTimeout(again, 95);
  }
  const rank = (s) => (s.id === state.picked ? 5 : s.mine?.live ? 4 : s.heard?.live ? 4 : s.tx ? 3 : s.mine || s.heard || s.here ? 2 : 0);
  const again = () => { if (!frame) { frame = 1; requestAnimationFrame(draw); } };
  const go = (to) => { aim = to; if (!cam) return again(); to = hold(to); if (still.matches || !canvas.offsetParent) { cam = to; glide = null; } else glide = { from: cam, to, t: performance.now() }; again(); };
  const byHand = (on) => { if (hand !== on) { hand = on; onHand?.(on); } };
  const settle = () => { clearTimeout(rolling); rolling = setTimeout(() => { rolling = null; again(); }, 160); again(); };
  // k above 1 shows more. What is under the mouse pointer stays there.
  const zoom = (k, px, py) => {
    if (!cam) return;
    byHand(true); glide = null; const z = size(), was = cam, to = Math.max(z.least, Math.min(z.most, cam.k / k)), dx = (px ?? z.w / 2) - z.w / 2, dy = z.h / 2 - (py ?? z.h / 2);
    cam = hold({ k: to, x: was.x + dx / was.k - dx / to, y: was.y + dy / was.k - dy / to }, z); settle();
  };
  // Frame the stations that matter now, and you: those who hear you or whom you hear, or else those on your frequency,
  // or else most of them, leaving out the few farthest so that the rest don't sit in a heap.
  const follow = () => {
    if (hand || !canvas.clientWidth) return;
    const z = size(), all = own ? state.stations : [], lit = all.filter((s) => s.mine || s.heard || s.id === state.picked), here = all.filter((s) => s.here), use = [...(lit.length ? lit : here.length ? here : all)].sort((a, b) => a.km - b.km);
    if (!use.length) { if (!aim || aim.k) go({ x: 0, y: 0, k: 0 }); return; }
    const some = lit.length || use.length < 5 ? use : use.slice(0, Math.floor(use.length * 0.8)), pts = [home, ...some.map((s) => s.at), ...some.filter((s) => s.path || s.mine?.live).flatMap((s) => [0.2, 0.35, 0.5, 0.65, 0.8].map((u) => off(home, s.km * u, way(home, s.at).deg)))].map((p) => flat(p, home.lon));
    const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
    const side = free(z), L = side.l + 20, R = side.r + 70, T = 50, B = 34, k = Math.max(z.least, Math.min(z.h / 2 / CLOSE, (z.w - L - R) / Math.max(1, x1 - x0), (z.h - T - B) / Math.max(1, y1 - y0)));
    const want = hold({ k, x: (x0 + x1) / 2 - (L - R) / 2 / k, y: (y0 + y1) / 2 + (T - B) / 2 / k }, z);
    // Stay put while everything is in view and not much closer would do.
    const seen = aim && pts.every(([x, y]) => { const a = z.w / 2 + (x - aim.x) * aim.k, b = z.h / 2 - (y - aim.y) * aim.k; return a > side.l - 20 && a < z.w - side.r - 10 && b > 16 && b < z.h - 12; });
    if (!seen || want.k > aim.k * 1.25) { if (!aim || Math.abs(want.k / aim.k - 1) > 0.01 || Math.hypot(want.x - aim.x, want.y - aim.y) * want.k > 4) go(want); }
  };
  const auto = () => { byHand(false); aim = null; follow(); };
  const find = (e) => { const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null, far = 16; for (const d of dots) { const q = Math.hypot(d.x - x, d.y - y); if (q <= far) { far = q; best = d.s; } } return best || dots.find((d) => d.mast && x >= d.mast[0] && x <= d.mast[2] && y >= d.mast[1] && y <= d.mast[3])?.s || dots.find((d) => d.box && x >= d.box[0] && x <= d.box[2] && y >= d.box[1] && y <= d.box[3])?.s || null; };
  const point = (id) => { if (hover !== id) { hover = id; again(); } };
  canvas.onwheel = (e) => { e.preventDefault(); const b = canvas.getBoundingClientRect(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) / 300), e.clientX - b.left, e.clientY - b.top); };
  canvas.onpointerdown = (e) => { if (e.button || !cam) return; glide = null; moved = false; drag = { x: e.clientX, y: e.clientY, cam }; canvas.setPointerCapture?.(e.pointerId); };
  canvas.onpointerup = canvas.onpointercancel = () => { if (!drag) return; drag = null; again(); };
  canvas.ondblclick = auto;
  canvas.onmousemove = (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) { moved = true; byHand(true); hover = null; canvas.style.cursor = 'grabbing'; }
      cam = hold({ k: cam.k, x: drag.cam.x - dx / cam.k, y: drag.cam.y + dy / cam.k }); return again();
    }
    const s = find(e); canvas.style.cursor = s ? 'pointer' : 'grab'; point(s?.id ?? null); };
  canvas.onmouseleave = () => point(null);
  canvas.onclick = (e) => { if (moved) { moved = false; return; } onPick(find(e)?.id ?? null); };
  new ResizeObserver(() => { if (!hand && cam) { aim = null; follow(); } again(); }).observe(canvas); document.addEventListener('visibilitychange', again);
  return { zoom, auto, point, show(s) { const was = home; state = s; own = !!s.home; home = s.home || { lat: 35, lon: -45 }; if (home.lat !== was.lat || home.lon !== was.lon) { if (!hand) aim = null; } follow(); again(); }, get own() { return own; }, dots: () => dots.map((d) => ({ call: d.s.call, x: d.x, y: d.y })) };
}
