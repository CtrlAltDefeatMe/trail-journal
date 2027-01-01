// The hike record, and validation for anything that arrives from outside (backup, share link).
import { uid } from './store.js';
import { length, trackLength, simplify, encodeLine, decodeLine, trimEnds, dist } from './geo.js';

export const TYPES = {
  trailhead: ['Trailhead', 'car'], junction: ['Junction', 'signpost'], water: ['Water', 'droplet'], viewpoint: ['Viewpoint', 'binoculars'],
  summit: ['Summit', 'mountain'], camp: ['Camp', 'tent'], hazard: ['Hazard', 'triangle-alert'], nature: ['Plant or wildlife', 'flower-2'],
  history: ['Historic site', 'landmark'], other: ['Other', 'map-pin'],
};
export const WATER = { '': 'Not checked', flowing: 'Flowing', trickle: 'Trickle', pools: 'Standing pools', dry: 'Dry' };
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const newHike = (o = {}) => ({
  id: uid(), name: '', date: today(), created: Date.now(), updated: Date.now(),
  route: { pts: [], legs: [] }, routeProfile: null, track: null, trackProfile: null, waypoints: [], journal: {}, ...o,
});

// Full geometry of a planned route.
export function routeLine(route) {
  const out = [];
  for (const l of route.legs) for (const p of l.line) { const q = out.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p); }
  return out.length ? out : route.pts.slice(0, 1);
}
// Turns a dense line into an editable route without losing its shape.
export function routeFromLine(line) {
  line = line.map(p => [p[0], p[1]]);
  let tol = 20, idx = simplify(line, tol);
  while (idx.length > 30) idx = simplify(line, tol *= 1.6);
  return { pts: idx.map(i => line[i]), legs: idx.slice(1).map((i, k) => ({ id: uid(), snap: false, line: line.slice(idx[k], i + 1) })) };
}
export const hasRoute = h => h.route.legs.length > 0;
export const hasTrack = h => !!h.track?.segs.some(s => s.length > 1);
export const hikeLength = h => hasTrack(h) ? trackLength(h.track.segs) : length(routeLine(h.route));
export const mainLine = (h, prefer) => prefer !== 'route' && hasTrack(h) ? h.track.segs.flat() : routeLine(h.route);

// ---- cleaning untrusted records ----
const fin = (v, lo = -1e15, hi = 1e15) => typeof v === 'number' && v >= lo && v <= hi ? v : null;
const str = (v, n = 20000) => typeof v === 'string' ? v.slice(0, n) : '';
const ident = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : uid();
const pt = p => Array.isArray(p) && fin(p[0], -90, 90) !== null && fin(p[1], -180, 180) !== null ? p.length > 2 ? [p[0], p[1], fin(p[2]), fin(p[3])] : [p[0], p[1]] : null;
const pts = a => Array.isArray(a) ? a.map(pt).filter(Boolean) : [];
const day = v => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '';
const profile = p => p && Array.isArray(p.pts) && p.pts.length > 1 && p.pts.every(q => Array.isArray(q) && fin(q[0]) !== null && pt([q[1], q[2]]))
  ? { source: str(p.source, 20), pts: p.pts.map(q => [q[0], q[1], q[2], fin(q[3])]), gain: fin(p.gain), loss: fin(p.loss), min: fin(p.min), max: fin(p.max) } : null;
export function cleanHike(h) {
  const legs = (Array.isArray(h.route?.legs) ? h.route.legs : []).map(l => ({ id: ident(l?.id), snap: !!l?.snap, line: pts(l?.line) })), rp = pts(h.route?.pts);
  const okRoute = legs.length === Math.max(0, rp.length - 1) && legs.every(l => l.line.length > 1);
  const segs = (Array.isArray(h.track?.segs) ? h.track.segs : []).map(pts).filter(s => s.length > 1).map(s => s.map(p => [p[0], p[1], p[2] ?? null, p[3] ?? null]));
  return {
    id: ident(h.id), name: str(h.name, 200), date: day(h.date), created: fin(h.created) ?? Date.now(), updated: fin(h.updated) ?? Date.now(),
    route: okRoute ? { pts: rp, legs } : { pts: [], legs: [] }, routeProfile: okRoute ? profile(h.routeProfile) : null,
    track: segs.length ? { segs, source: str(h.track.source, 20) } : null, trackProfile: segs.length ? profile(h.trackProfile) : null,
    waypoints: (Array.isArray(h.waypoints) ? h.waypoints : []).filter(w => w && pt([w.lat, w.lng])).map(w => ({
      id: ident(w.id), lat: w.lat, lng: w.lng, ele: fin(w.ele), t: fin(w.t), name: str(w.name, 200), note: str(w.note), type: Object.hasOwn(TYPES, w.type) ? w.type : 'other', water: Object.hasOwn(WATER, w.water) ? w.water : '' })),
    journal: { notes: str(h.journal?.notes), weather: str(h.journal?.weather, 300), conditions: str(h.journal?.conditions, 300), companions: str(h.journal?.companions, 300), difficulty: str(h.journal?.difficulty, 20), rating: fin(h.journal?.rating, 1, 5) },
  };
}

// ---- sharing ----
// A copy of the hike with only what the person chose to share.
export function forSharing(h, { journal = true, times = true, trim = 0 } = {}) {
  const c = structuredClone(h), all = mainLine(h), ends = all.length ? [all[0], all.at(-1)] : [];
  const keep = (lat, lng) => !trim || ends.every(e => dist(e, [lat, lng]) > trim);
  if (trim) {
    const line = trimEnds(routeLine(c.route), trim);
    c.route = line.length > 1 ? routeFromLine(line) : { pts: [], legs: [] }; c.routeProfile = null;
    if (c.track) {
      const first = c.track.segs[0]?.[0], last = c.track.segs.at(-1)?.at(-1); // drop everything near either end
      c.track.segs = c.track.segs.flatMap(s => { const out = [[]]; for (const p of s) if (dist(p, first) > trim && dist(p, last) > trim) out.at(-1).push(p); else if (out.at(-1).length) out.push([]); return out.filter(g => g.length > 1); });
      if (!c.track.segs.length) c.track = null; c.trackProfile = null;
    }
  }
  c.waypoints = c.waypoints.filter(w => keep(w.lat, w.lng));
  if (!times) { c.track?.segs.forEach(s => s.forEach(p => { p[3] = null; })); c.waypoints.forEach(w => { w.t = null; }); c.date = ''; }
  if (!journal) c.journal = {};
  return { hike: c, keep };
}

const b64u = b => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''); };
const pipe = async (bytes, t) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(t)).arrayBuffer());
const thin = line => encodeLine(simplify(line, 4).map(i => line[i]));

// The whole hike (without photos) packed into the part of a URL that browsers never send to a server.
export async function packLink(h) {
  const o = { v: 1, n: h.name, d: h.date, j: h.journal, w: h.waypoints.map(w => [+w.lat.toFixed(5), +w.lng.toFixed(5), w.type, w.name, w.note, w.water || '']) };
  if (hasRoute(h)) o.r = thin(routeLine(h.route));
  if (hasTrack(h)) o.t = h.track.segs.map(thin);
  return b64u(await pipe(new TextEncoder().encode(JSON.stringify(o)), new CompressionStream('deflate-raw')));
}
export async function unpackLink(s) {
  if (s.length > 400000) throw new Error('too long');
  const raw = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const o = JSON.parse(new TextDecoder().decode(await pipe(raw, new DecompressionStream('deflate-raw'))));
  if (o.v !== 1) throw new Error('version');
  const r = typeof o.r === 'string' ? decodeLine(o.r) : [];
  return cleanHike({
    name: o.n, date: o.d, journal: o.j, route: r.length > 1 ? routeFromLine(r) : null,
    track: Array.isArray(o.t) ? { source: 'shared', segs: o.t.map(x => decodeLine(String(x)).map(p => [...p, null, null])) } : null,
    waypoints: Array.isArray(o.w) ? o.w.map(w => ({ lat: w?.[0], lng: w?.[1], type: w?.[2], name: w?.[3], note: w?.[4], water: w?.[5] })) : [],
  });
}
