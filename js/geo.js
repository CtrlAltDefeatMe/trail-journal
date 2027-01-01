// Pure geometry and hiking maths. Coordinates are arrays: [lat, lng, ele?, time?]. Metres, seconds, degrees.
const R = 6371008.8, rad = Math.PI / 180;

export function dist(a, b) {
  const dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function cumulative(line) {
  const c = new Array(line.length);
  let d = 0;
  for (let i = 0; i < line.length; i++) { if (i) d += dist(line[i - 1], line[i]); c[i] = d; }
  return c;
}
export const length = line => line.length ? cumulative(line).at(-1) : 0;

const num = v => Number.isFinite(v);

export function pointAt(line, cum, d) {
  if (d <= 0) return line[0];
  if (d >= cum.at(-1)) return line.at(-1);
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const a = line[lo], b = line[hi], f = (d - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
  const mix = k => num(a[k]) && num(b[k]) ? a[k] + (b[k] - a[k]) * f : null;
  return [mix(0), mix(1), mix(2), mix(3)];
}

// Evenly spaced [distance, lat, lng, ele] samples. Spacing widens on very long lines to cap the sample count.
export function resample(line, step = 25, max = 1500) {
  if (line.length < 2) return [];
  const cum = cumulative(line), total = cum.at(-1);
  if (!total) return [];
  const n = Math.max(1, Math.min(max, Math.ceil(total / step)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const d = total * i / n, p = pointAt(line, cum, d);
    return [d, p[0], p[1], p[2] ?? null];
  });
}

// Climb and descent with light smoothing and a 3 m threshold, so noise on flat ground does not add up.
export function climb(samples, threshold = 3) {
  const e = samples.map(s => s[3]).filter(num);
  if (e.length < 2) return null;
  const s = e.map((_, i) => {
    const w = e.slice(Math.max(0, i - 1), i + 2);
    return i === 0 || i === e.length - 1 ? e[i] : w.reduce((a, b) => a + b, 0) / w.length;
  });
  let gain = 0, loss = 0, ref = s[0];
  for (const v of s) {
    if (v - ref >= threshold) { gain += v - ref; ref = v; }
    else if (ref - v >= threshold) { loss += ref - v; ref = v; }
  }
  const tail = s.at(-1) - ref;
  if (tail > 0) gain += tail; else loss -= tail;
  return { gain, loss, min: Math.min(...e), max: Math.max(...e) };
}

// Alpine signpost method (DIN 33466): the larger of horizontal and vertical time, plus half the smaller.
export function walkTime(distance, gain = 0, loss = 0, kmh = 4) {
  const flat = distance / 1000 / kmh, vert = gain / 300 + loss / 500;
  return (Math.max(flat, vert) + Math.min(flat, vert) / 2) * 3600;
}

// Ramer-Douglas-Peucker. Returns the indices kept.
export function simplify(line, tol) {
  if (line.length < 3) return line.map((_, i) => i);
  const keep = new Uint8Array(line.length); keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) { const d = project(line[i], line[a], line[b]).dist; if (d > worst) { worst = d; at = i; } }
    if (worst > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return [...keep.keys()].filter(i => keep[i]);
}

function project(p, a, b) {
  const kx = Math.cos(p[0] * rad) * R * rad, ky = R * rad;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const f = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return { dist: Math.hypot(ax + f * dx, ay + f * dy), f };
}

// Nearest place on a line. `hint` (distance along) settles ties where an out-and-back route overlaps itself.
export function nearest(p, line, cum = cumulative(line), hint = null) {
  if (!line.length) return null;
  if (line.length === 1) return { dist: dist(p, line[0]), along: 0 };
  let min = Infinity; const all = [];
  for (let i = 1; i < line.length; i++) {
    const { dist: d, f } = project(p, line[i - 1], line[i]);
    all.push({ dist: d, along: cum[i - 1] + f * (cum[i] - cum[i - 1]) });
    if (d < min) min = d;
  }
  const near = all.filter(c => c.dist <= min + (hint === null ? 0 : 15));
  return hint === null ? near[0] : near.reduce((a, b) => Math.abs(b.along - hint) < Math.abs(a.along - hint) ? b : a);
}

// ---- recorded tracks: an array of segments; a pause starts a new segment ----
export const trackLength = segs => segs.reduce((s, g) => s + length(g), 0);

export function trackTimes(segs) {
  let moving = 0, first = null, last = null;
  for (const g of segs) for (let i = 0; i < g.length; i++) {
    const t = g[i][3]; if (!num(t)) continue;
    first ??= t; last = t;
    if (i && num(g[i - 1][3])) { const dt = (t - g[i - 1][3]) / 1000; if (dt > 0 && dist(g[i - 1], g[i]) / dt >= 0.25) moving += dt; }
  }
  return first === null ? null : { start: first, end: last, elapsed: (last - first) / 1000, moving };
}

// Decides whether a GPS fix belongs in the track. Drops vague fixes, standing-still jitter and impossible jumps.
export function acceptFix(last, fix) {
  if (!(fix.acc <= 50)) return 'inaccurate';
  if (!last) return 'ok';
  const d = dist(last, [fix.lat, fix.lng]), dt = (fix.t - last[3]) / 1000;
  if (dt <= 0) return 'stale';
  if (d / dt > 12) return 'jump';
  return d >= Math.max(5, Math.min(fix.acc, 25) * 0.5) ? 'ok' : 'still';
}

// Position at a moment in time, for placing photos that carry a time but no GPS.
export function positionAtTime(segs, t, slack = 10 * 60e3) {
  const pts = segs.flat().filter(p => num(p[3]));
  if (!pts.length || t < pts[0][3] - slack || t > pts.at(-1)[3] + slack) return null;
  let best = pts[0];
  for (const p of pts) if (Math.abs(p[3] - t) < Math.abs(best[3] - t)) best = p;
  return [best[0], best[1]];
}

export function bounds(points) {
  if (!points.length) return null;
  let s = 90, w = 180, n = -90, e = -180;
  for (const p of points) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }
  return [[s, w], [n, e]];
}

// Sunrise and sunset (NOAA approximation, good to a couple of minutes). Null in polar day or night.
// `date` is YYYY-MM-DD, read as the calendar day at that longitude.
export function sun(date, lat, lng) {
  const noonUTC = Date.parse(date + 'T12:00:00Z') - lng / 15 * 3600e3;
  const n = noonUTC / 86400e3 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * n) * rad, q = 280.459 + 0.98564736 * n;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, ob = (23.439 - 4e-7 * n) * rad;
  const ra = Math.atan2(Math.cos(ob) * Math.sin(L), Math.cos(L)) / rad, dec = Math.asin(Math.sin(ob) * Math.sin(L));
  const eot = ((q - ra + 540) % 360 + 360) % 360 - 180; // degrees
  const cosH = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
  if (Math.abs(cosH) > 1) return null;
  const transit = noonUTC - eot * 240e3, half = Math.acos(cosH) / rad * 240e3;
  return { rise: transit - half, set: transit + half };
}

// Web Mercator tile helpers
export const tileX = (lng, z) => (lng + 180) / 360 * 2 ** z;
export const tileY = (lat, z) => { const s = Math.sin(lat * rad); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z; };

// All tiles within `buffer` metres of a line, for offline download.
export function corridorTiles(line, zooms, buffer = 800) {
  const out = new Set(), pts = resample(line, 200, 20000).map(s => [s[1], s[2]]);
  for (const z of zooms) for (const p of pts.length ? pts : line) {
    const dLat = buffer / 111320, dLng = dLat / Math.cos(p[0] * rad);
    for (let x = Math.floor(tileX(p[1] - dLng, z)); x <= Math.floor(tileX(p[1] + dLng, z)); x++)
      for (let y = Math.floor(tileY(p[0] + dLat, z)); y <= Math.floor(tileY(p[0] - dLat, z)); y++) out.add(`${z}/${x}/${y}`);
  }
  return [...out].map(k => k.split('/').map(Number));
}

// Encoded polyline (Google format, 1e-5 degrees), used in share links.
export function encodeLine(line) {
  let out = '', pa = 0, pb = 0;
  const put = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | v & 31) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const p of line) { const a = Math.round(p[0] * 1e5), b = Math.round(p[1] * 1e5); put(a - pa); put(b - pb); pa = a; pb = b; }
  return out;
}
export function decodeLine(s) {
  const out = []; let i = 0, a = 0, b = 0;
  const get = () => { let v = 0, sh = 0, c; do { c = s.charCodeAt(i++) - 63; if (!(c >= 0) || sh > 30) throw new Error('bad line'); v |= (c & 31) << sh; sh += 5; } while (c >= 32); return v & 1 ? ~(v >> 1) : v >> 1; };
  while (i < s.length) { a += get(); b += get(); out.push([a / 1e5, b / 1e5]); }
  return out;
}

// Cuts `m` metres off both ends of a line (hides a home or trailhead when sharing).
export function trimEnds(line, m) {
  const cum = cumulative(line), total = cum.at(-1) ?? 0;
  if (!m) return line;
  if (total <= 2 * m) return [];
  return [pointAt(line, cum, m), ...line.filter((_, i) => cum[i] > m && cum[i] < total - m), pointAt(line, cum, total - m)];
}
