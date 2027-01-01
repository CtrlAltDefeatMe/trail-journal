import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../js/geo.js';
import { makeExifJpeg } from './exif-sample.mjs';
import { readExif } from '../js/exif.js';
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ''} ${a} vs ${b}`);

test('distance: one degree of latitude; Phoenix to Flagstaff', () => {
  near(g.dist([33, -112], [34, -112]), 111195, 5);
  near(g.dist([33.4484, -112.0740], [35.1983, -111.6513]), 198500, 1500);
});
test('resample keeps length, ends and elevation', () => {
  const s = g.resample([[33, -112, 100], [33.01, -112, 200]], 25);
  near(s.at(-1)[0], 1112, 1); near(s[Math.floor(s.length / 2)][3], 150, 3);
  assert.ok(g.resample([[33, -112], [34, -112]], 25).length <= 1501);
});
test('climb ignores jitter but counts real gain', () => {
  const flat = Array.from({ length: 400 }, (_, i) => [i * 25, 0, 0, 1000 + (i % 2)]);
  near(g.climb(flat).gain, 0, 3);
  const hill = Array.from({ length: 101 }, (_, i) => [i * 25, 0, 0, 1000 + 5 * Math.min(i, 100 - i)]);
  const c = g.climb(hill); near(c.gain, 250, 6); near(c.loss, 250, 6); near(c.max, 1250, 0.1);
  assert.equal(g.climb([[0, 0, 0, null], [1, 0, 0, null]]), null);
});
test('climb on a very gentle steady slope is not swallowed by the threshold', () => {
  const s = Array.from({ length: 1001 }, (_, i) => [i * 25, 0, 0, i * 0.1]);
  near(g.climb(s).gain, 100, 1);
});
test('walk time: 8 km with 600 m up is 3 h', () => near(g.walkTime(8000, 600, 0, 4) / 3600, 3, 0.001));
test('simplify drops collinear points, keeps corners', () => {
  assert.deepEqual(g.simplify([[33, -112], [33.005, -112], [33.01, -112], [33.01, -111.99]], 5), [0, 2, 3]);
});
test('nearest: hint separates the two halves of an out-and-back', () => {
  const line = [[33, -112], [33.02, -112], [33, -112]], cum = g.cumulative(line), p = [33.005, -112.0001];
  near(g.nearest(p, line, cum, 0).along, 556, 5);
  near(g.nearest(p, line, cum, 4000).along, cum[2] - 556, 5);
  near(g.nearest(p, line, cum).dist, 9.3, 0.5);
});
test('GPS filter', () => {
  const last = [33, -112, 0, 0], f = (lat, acc, t) => ({ lat, lng: -112, acc, t });
  assert.equal(g.acceptFix(null, f(33, 80, 1)), 'inaccurate');
  assert.equal(g.acceptFix(last, f(33.00001, 5, 1000)), 'still');
  assert.equal(g.acceptFix(last, f(33.0001, 5, 8000)), 'ok');
  assert.equal(g.acceptFix(last, f(33.01, 5, 1000)), 'jump');
  assert.equal(g.acceptFix(last, f(33.0001, NaN, 8000)), 'inaccurate');
});
test('moving time excludes a long stop and gaps between segments', () => {
  const a = [[33, -112, 0, 0], [33.001, -112, 0, 100e3], [33.0011, -112, 0, 1900e3], [33.002, -112, 0, 2000e3]];
  const t = g.trackTimes([a, [[33.01, -112, 0, 9000e3], [33.011, -112, 0, 9100e3]]]);
  near(t.moving, 300, 1); near(t.elapsed, 9100, 1);
});
test('sunrise and sunset in Phoenix, 20 Jun 2025 (05:18 / 19:41 MST) and 21 Dec 2025 (07:28 / 17:24)', () => {
  const s = g.sun('2025-06-20', 33.4484, -112.074), w = g.sun('2025-12-21', 33.4484, -112.074);
  near(s.rise, Date.parse('2025-06-20T12:18:00Z'), 180e3); near(s.set, Date.parse('2025-06-21T02:41:00Z'), 180e3);
  near(w.rise, Date.parse('2025-12-21T14:28:00Z'), 180e3); near(w.set, Date.parse('2025-12-22T00:24:00Z'), 180e3);
  assert.equal(g.sun('2025-06-20', 78, 15), null);
});
test('polyline round trip; rejects junk', () => {
  const l = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
  assert.equal(g.encodeLine(l), '_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.deepEqual(g.decodeLine(g.encodeLine(l)), l);
  assert.throws(() => g.decodeLine('~~~~~~~~~~~~~~'));
});
test('trimEnds', () => {
  const l = [[33, -112], [33.01, -112], [33.02, -112]];
  near(g.length(g.trimEnds(l, 200)), g.length(l) - 400, 1);
  assert.deepEqual(g.trimEnds(l, 2000), []);
});
test('corridor tiles stay a sensible number for a 16 km hike', () => {
  const t = g.corridorTiles([[36.05, -112.1], [36.19, -112.1]], [11, 12, 13, 14, 15, 16]);
  assert.ok(t.length > 100 && t.length < 600, String(t.length));
});
test('photo placement by time', () => {
  const segs = [[[33, -112, 0, 1e9], [33.01, -112, 0, 1e9 + 6e5]]];
  assert.deepEqual(g.positionAtTime(segs, 1e9 + 5e5), [33.01, -112]);
  assert.equal(g.positionAtTime(segs, 1e9 + 9e6), null);
});
test('EXIF position and time; junk is harmless', () => {
  const e = readExif(makeExifJpeg(34.8697, -111.7610));
  near(e.lat, 34.8697, 1e-5); near(e.lng, -111.7610, 1e-5); assert.equal(e.time, new Date(2026, 2, 14, 9, 30).getTime());
  assert.deepEqual(readExif(new ArrayBuffer(3)), {}); assert.deepEqual(readExif(makeExifJpeg(1, 1).slice(0, 60)).lat, undefined);
});
