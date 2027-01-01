// Ground elevation from the open Terrain Tiles dataset on AWS (worldwide; about 10 m detail in the US, 30 m elsewhere).
import { tileX, tileY, resample, climb } from './geo.js';
const Z = 13, N = 256, cache = new Map();
export const demURL = (x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`;

function tile(x, y) {
  const k = x + '/' + y;
  if (!cache.has(k)) {
    if (cache.size > 80) cache.delete(cache.keys().next().value);
    const p = (async () => {
      const r = await fetch(demURL(x, y)); if (!r.ok) throw new Error('elevation ' + r.status);
      const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const c = document.createElement('canvas'); c.width = c.height = N;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, N, N).data;
    })();
    p.catch(() => cache.delete(k)); cache.set(k, p);
  }
  return cache.get(k);
}
async function pixel(px, py) {
  const max = 2 ** Z * N; px = ((px % max) + max) % max; py = Math.max(0, Math.min(max - 1, py));
  const d = await tile(px >> 8, py >> 8), i = ((py & 255) * N + (px & 255)) * 4;
  return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
}
export async function elevationAt(lat, lng) {
  const x = tileX(lng, Z) * N - 0.5, y = tileY(lat, Z) * N - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const [a, b, c, d] = await Promise.all([pixel(x0, y0), pixel(x0 + 1, y0), pixel(x0, y0 + 1), pixel(x0 + 1, y0 + 1)]);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

const pack = (samples, source) => ({ source, pts: samples.map(s => [Math.round(s[0]), +s[1].toFixed(6), +s[2].toFixed(6), s[3] == null ? null : Math.round(s[3] * 10) / 10]), ...climb(samples) });

// Profile of a planned line from ground elevation. Throws when offline and the area is not cached.
export async function groundProfile(line) {
  const s = resample(line, 25);
  await Promise.all(s.map(async p => { p[3] = await elevationAt(p[1], p[2]); }));
  return pack(s, 'ground');
}
// Profile of a recorded track from the elevations stored in its points.
export function trackProfile(segs, source) {
  let off = 0; const all = [];
  for (const g of segs) { const s = resample(g, 25); for (const p of s) all.push([p[0] + off, p[1], p[2], p[3]]); if (s.length) off += s.at(-1)[0]; }
  return all.length ? pack(all, source) : null;
}
// Replaces noisy GPS altitude with ground elevation, in place.
export async function groundTrack(segs) {
  const pts = segs.flat(), e = await Promise.all(pts.map(p => elevationAt(p[0], p[1])));
  pts.forEach((p, i) => { p[2] = Math.round(e[i] * 10) / 10; });
}
