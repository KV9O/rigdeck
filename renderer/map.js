// The RADE map: the world seen from your station. Directions are true headings and distances are
// squeezed toward the edge, so neighbours and the far side of the world both have room.
// Everything is drawn here from land.json; no map service is asked for anything.
const RAD = Math.PI / 180, HALF = 20015, TAU = 2 * Math.PI;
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
const unpack = (r) => { const p = []; let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; p.push([x / 10, y / 10]); } return p; };
// Where the sun stands overhead.
export function sun(t) {
  const n = t / 864e5 - 10957.5, g = (357.528 + 0.9856003 * n) * RAD, L = 280.46 + 0.9856474 * n, e = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const ra = Math.atan2(Math.cos(23.439 * RAD) * Math.sin(e), Math.cos(e)) / RAD;
  return { lat: Math.asin(Math.sin(23.439 * RAD) * Math.sin(e)) / RAD, lon: wrap(ra - ((280.46062 + 360.98564737 * n) % 360)) };
}

export async function makeMap(canvas, { fit, onPick }) {
  const data = await (await fetch('land.json')).json(), land = data.land.map(unpack), border = data.border.map(unpack);
  // A flat picture of the world: how much land is at each point.
  const W = 2048, H = 1024, flat = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
  flat.fillStyle = '#fff'; flat.beginPath();
  for (const r of land) r.forEach(([x, y], i) => flat[i ? 'lineTo' : 'moveTo']((x + 180) / 360 * W, (90 - y) / 180 * H));
  flat.fill('evenodd');
  const px = flat.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H); for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let home = { lat: 35, lon: -45 }, own = false, squeeze = 2500, base = null, key = '', dots = [], state = { stations: [], picked: null }, frame = 0, last = 0;

  const geo = () => { const w = canvas.clientWidth, h = canvas.clientHeight, R = Math.max(40, Math.min(w, h) / 2 - 8); return { w, h, R, cx: w > 620 ? Math.max(w / 2, R + 236 > w - R ? w - R - 12 : w / 2) : w / 2, cy: h / 2 }; };
  const radius = (km, R) => R * Math.asinh(km / squeeze) / Math.asinh(HALF / squeeze);
  const xy = (p, g) => { const d = way(home, p), r = radius(d.km, g.R), a = d.deg * RAD; return [g.cx + r * Math.sin(a), g.cy - r * Math.cos(a), r]; };

  function paintBase(g) {
    const dpr = devicePixelRatio, size = Math.round(2 * g.R * dpr), n = Math.min(900, size), c = new OffscreenCanvas(n, n), x = c.getContext('2d'), im = x.createImageData(n, n), o = im.data;
    const A = Math.asinh(HALF / squeeze), p = home.lat * RAD, sp = Math.sin(p), cp = Math.cos(p), s = sun(Date.now()), ss = Math.sin(s.lat * RAD), cs = Math.cos(s.lat * RAD);
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k += 4) {
      const u = (i + 0.5) / n * 2 - 1, v = 1 - (j + 0.5) / n * 2, r = Math.hypot(u, v);
      if (r >= 1) continue;
      const d = squeeze * Math.sinh(r * A) / 6371, sd = Math.sin(d), cd = Math.cos(d), cb = r ? v / r : 1, sb = r ? u / r : 0;
      const sl = Math.max(-1, Math.min(1, sp * cd + cp * sd * cb)), lat = Math.asin(sl), lon = home.lon * RAD + Math.atan2(sb * sd * cp, cd - sp * sl);
      const fx = ((((lon / TAU + 0.5) % 1) + 1) % 1) * W - 0.5, fy = Math.max(0, Math.min(H - 1.001, (0.5 - lat / Math.PI) * H - 0.5)), x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0, a = (x0 + W) % W, b = (x0 + 1) % W;
      const m = ((mask[y0 * W + a] * (1 - ax) + mask[y0 * W + b] * ax) * (1 - ay) + (mask[y0 * W + W + a] * (1 - ax) + mask[y0 * W + W + b] * ax) * ay) / 255;
      const up = sl * ss + Math.cos(lat) * cs * Math.cos(lon - s.lon * RAD), t = Math.max(0, Math.min(1, (up + 0.2) / 0.32)), day = t * t * (3 - 2 * t), glow = 1 - 0.22 * r ** 6;
      o[k] = ((12 + 11 * day) * (1 - m) + (34 + 40 * day) * m) * glow; o[k + 1] = ((17 + 23 * day) * (1 - m) + (42 + 50 * day) * m) * glow; o[k + 2] = ((21 + 28 * day) * (1 - m) + (42 + 42 * day) * m) * glow;
      o[k + 3] = 255 * Math.min(1, (1 - r) * n / 2);
    }
    x.putImageData(im, 0, 0);
    const full = new OffscreenCanvas(Math.round(g.w * dpr), Math.round(g.h * dpr)), f = full.getContext('2d'); f.scale(dpr, dpr); f.imageSmoothingQuality = 'high';
    f.drawImage(c, g.cx - g.R, g.cy - g.R, 2 * g.R, 2 * g.R);
    f.save(); f.beginPath(); f.arc(g.cx, g.cy, g.R, 0, TAU); f.clip(); f.lineJoin = 'round';
    for (const [set, color, wide] of [[border, '#ffffff14', 0.7], [land, '#93c9ba4d', 0.8]]) {
      f.strokeStyle = color; f.lineWidth = wide; f.beginPath();
      for (const r of set) { let q = null; for (const pt of r) { const z = xy({ lon: pt[0], lat: pt[1] }, g); if (q && Math.hypot(z[0] - q[0], z[1] - q[1]) < g.R * 0.25) f.lineTo(z[0], z[1]); else f.moveTo(z[0], z[1]); q = z; } }
      f.stroke();
    }
    f.restore();
    f.strokeStyle = '#93c9ba40'; f.lineWidth = 1; f.beginPath(); f.arc(g.cx, g.cy, g.R, 0, TAU); f.stroke();
    // Rings at round distances, in the units people here use.
    const mi = state.miles ? 1.609344 : 1; f.font = '10px system-ui'; f.textAlign = 'center';
    let was = 0;
    for (const v of [250, 500, 1000, 2000, 5000, 10000]) { const r = radius(v * mi, g.R); if (r - was < g.R * 0.2 || r > g.R * 0.94) continue; was = r; f.strokeStyle = '#ffffff12'; f.beginPath(); f.arc(g.cx, g.cy, r, 0, TAU); f.stroke(); f.fillStyle = '#b9b8b280'; if (g.R > 125) f.fillText(v.toLocaleString() + (state.miles ? ' mi' : ' km'), g.cx, g.cy + r - 4); }
    f.fillStyle = '#b9b8b299'; f.fillText('N', g.cx, g.cy - g.R + 12);
    return full;
  }
  function draw(t = performance.now()) {
    frame = 0;
    if (!canvas.offsetParent || document.hidden) return;
    const [c, w, h] = fit(canvas), g = geo(); if (w < 60 || h < 60) return;
    const k = [w, h, devicePixelRatio, home.lat, home.lon, squeeze, state.miles, Math.floor(Date.now() / 120000)].join();
    if (k !== key) { base = paintBase(g); key = k; }
    c.clearRect(0, 0, w, h); c.drawImage(base, 0, 0, w, h);
    const now = Date.now(), at = new Map(state.stations.map((s) => [s.id, xy(s.at, g)]));
    const [hx, hy] = [g.cx, g.cy], move = !still.matches; let busy = false; c.lineCap = 'round';
    // Who is hearing whom, faintly.
    for (const l of state.links) {
      const a = at.get(l.from), b = at.get(l.to); if (!a || !b) continue;
      c.strokeStyle = '#93c9ba38'; c.lineWidth = 1; c.beginPath(); c.moveTo(a[0], a[1]); c.quadraticCurveTo((a[0] + b[0]) / 2 * 0.82 + hx * 0.18, (a[1] + b[1]) / 2 * 0.82 + hy * 0.18, b[0], b[1]); c.stroke();
    }
    // Who hears you, and whom you hear. Seen from the middle, the true path is a straight line.
    const ray = (s, color, wide, live, inward, aside) => {
      const p = at.get(s.id); if (!p || !own) return;
      const n = Math.hypot(p[0] - hx, p[1] - hy) || 1, ox = -(p[1] - hy) / n * aside, oy = (p[0] - hx) / n * aside, X = p[0] + ox, Y = p[1] + oy, x0 = hx + ox, y0 = hy + oy;
      const line = (style, w) => { c.strokeStyle = style; c.lineWidth = w; c.beginPath(); c.moveTo(x0, y0); c.lineTo(X, Y); c.stroke(); };
      if (live) line(color + '30', wide + 6);
      line(color + (live ? 'ff' : '66'), wide);
      if (live && move) { busy = true; for (let i = 0; i < 3; i++) { let u = (t / 1600 + i / 3) % 1; if (inward) u = 1 - u; c.fillStyle = '#fff'; c.globalAlpha = Math.sin(u * Math.PI); c.beginPath(); c.arc(x0 + (X - x0) * u, y0 + (Y - y0) * u, wide * 0.6 + 0.8, 0, TAU); c.fill(); c.globalAlpha = 1; } }
    };
    const thick = (h) => 1.2 + Math.max(0, Math.min(30, h.snr + 5)) / 12;
    // Heard both ways: the two lines run side by side.
    for (const s of state.stations) { const both = s.mine && s.heard ? 2.2 : 0; if (s.heard) ray(s, '#f0cf87', thick(s.heard), s.heard.live, true, both); if (s.mine) ray(s, '#93c9ba', thick(s.mine), s.mine.live, false, -both); }
    dots = [];
    const order = [...state.stations].sort((a, b) => rank(a) - rank(b));
    for (const s of order) {
      const [x, y] = at.get(s.id), live = s.mine?.live, color = s.tx ? '#ff6a50' : live ? '#c9f3e8' : s.heard?.live ? '#f0cf87' : s.mine ? '#93c9ba' : s.heard ? '#f0cf87' : s.here ? '#ffffff' : '#7d807c', r = s.tx || live ? 4.5 : s.mine || s.heard || s.here ? 4 : 2.5;
      if (s.tx || live) { const u = move ? (t / 1400 + x) % 1 : 0.4; busy ||= move; c.strokeStyle = color; c.globalAlpha = (1 - u) * 0.8; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, r + 1 + u * 12, 0, TAU); c.stroke(); c.globalAlpha = 1; }
      c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
      if (s.id === state.picked) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, r + 4, 0, TAU); c.stroke(); }
      if (s.mine && s.heard && !s.tx) { c.fillStyle = '#f0cf87'; c.beginPath(); c.arc(x, y, r, -TAU / 4, TAU / 4); c.fill(); }       // heard both ways: half green, half gold
      if (s.here) { c.strokeStyle = '#ffffffb3'; c.lineWidth = 1.2; c.beginPath(); c.arc(x, y, r + 3, 0, TAU); c.stroke(); }
      dots.push({ s, x, y });
    }
    if (own) { c.fillStyle = '#fff'; c.beginPath(); c.arc(hx, hy, 4.5, 0, TAU); c.fill(); c.strokeStyle = state.sending ? '#ff6a50' : '#ffffff80'; c.lineWidth = 2; c.beginPath(); c.arc(hx, hy, 8, 0, TAU); c.stroke(); }
    // Names, the ones that matter first; one that would cover another waits for you to zoom or click.
    const taken = own ? [[hx - 10, hy - 10, hx + 10, hy + 10]] : [];
    c.textAlign = 'left'; c.lineWidth = 3; c.strokeStyle = '#101314d9';
    for (const { s, x, y } of [...dots].reverse()) {
      const top = rank(s) >= 2; c.font = (top ? '600 12px' : '11px') + ' system-ui'; const tw = c.measureText(s.call).width, left = x + 9 + tw > g.w - 4;
      const tx = left ? x - 9 - tw : x + 8, box = [tx - 2, y - 8, tx + tw + 2, y + 7];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      taken.push(box); c.strokeText(s.call, tx, y + 4); c.fillStyle = top ? '#fff' : '#8f918d'; c.fillText(s.call, tx, y + 4);
    }
    last = t; if (busy) frame = setTimeout(() => requestAnimationFrame(draw), 33);
  }
  const rank = (s) => (s.id === state.picked ? 5 : s.mine?.live ? 4 : s.heard?.live ? 4 : s.tx ? 3 : s.mine || s.heard || s.here ? 2 : 0);
  const again = () => { if (!frame) { frame = 1; requestAnimationFrame(draw); } };
  const zoom = (k) => { squeeze = Math.max(300, Math.min(9000, squeeze * k)); again(); };
  const find = (e) => { const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null, far = 16; for (const d of dots) { const q = Math.hypot(d.x - x, d.y - y); if (q <= far) { far = q; best = d.s; } } return best; };
  canvas.onwheel = (e) => { e.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) / 300)); };
  canvas.ondblclick = () => { squeeze = 2500; again(); };
  canvas.onmousemove = (e) => { canvas.style.cursor = find(e) ? 'pointer' : 'default'; };
  canvas.onclick = (e) => onPick(find(e)?.id ?? null);
  new ResizeObserver(again).observe(canvas); document.addEventListener('visibilitychange', again);
  return { zoom, show(s) { state = s; own = !!s.home; home = s.home || { lat: 35, lon: -45 }; again(); }, get own() { return own; }, dots: () => dots.map((d) => ({ call: d.s.call, x: d.x, y: d.y })) };
}
