// Trail snapping via the public BRouter service, which follows OpenStreetMap paths worldwide.
import { dist, length } from './geo.js';
export async function snapLeg(a, b) {
  const u = `https://brouter.de/brouter?lonlats=${a[1].toFixed(6)},${a[0].toFixed(6)}|${b[1].toFixed(6)},${b[0].toFixed(6)}&profile=hiking-mountain&alternativeidx=0&format=geojson`;
  let r;
  try { r = await fetch(u, { signal: AbortSignal.timeout(20000) }); } catch { throw new Error('Trail snapping is unreachable, so this leg is a straight line.'); }
  if (!r.ok) throw new Error('No mapped trail connects these points, so this leg is a straight line.');
  const c = (await r.json()).features?.[0]?.geometry?.coordinates?.map(p => [p[1], p[0]]);
  if (!(c?.length > 1)) throw new Error('No mapped trail connects these points, so this leg is a straight line.');
  if (dist(c[0], a) > 150 || dist(c.at(-1), b) > 150) throw new Error('No mapped trail near that point, so this leg is a straight line.');
  return { line: c, detour: length(c) > 3000 + 6 * dist(a, b) };
}
