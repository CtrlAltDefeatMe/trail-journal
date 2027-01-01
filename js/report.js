// Builds a self-contained trip report: one HTML file with map, profile, photos, notes and a GPX download inside.
import { tileX, tileY, bounds, walkTime, trackTimes, length, trackLength, cumulative, nearest } from './geo.js';
import { LAYERS, COLOR, tileURL, layerFor } from './map.js';
import { TYPES, WATER, routeLine, hasRoute, hasTrack, mainLine } from './model.js';
import { profileSVG } from './profile.js';
import { toDataURL } from './store.js';
import { writeGPX } from './gpx.js';
import { dur, time, dateText } from './ui.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const para = s => s.trim().split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

// Draws map tiles and the hike onto a canvas. Missing tiles leave plain ground, so it still works offline.
export async function mapImage(hike, photos, layerId, W = 1600, H = 1100) {
  const pts = [...routeLine(hike.route), ...(hike.track?.segs.flat() || []), ...hike.waypoints.map(w => [w.lat, w.lng])];
  if (!pts.length) return null;
  const [[s, w], [n, e]] = bounds(pts), id = layerFor(layerId, (s + n) / 2, (w + e) / 2), x0 = tileX(w, 0), x1 = tileX(e, 0), y0 = tileY(n, 0), y1 = tileY(s, 0);
  const px = Math.min((W - 180) / Math.max(x1 - x0, 1e-6), (H - 180) / Math.max(y1 - y0, 1e-6), 256 * 2 ** 16);
  const z = Math.min(LAYERS[id].max, Math.max(1, Math.round(Math.log2(px / 256) - 0.7))), t = px / 2 ** z, ox = (x0 + x1) / 2 * px - W / 2, oy = (y0 + y1) / 2 * px - H / 2;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  g.fillStyle = '#e9e6dc'; g.fillRect(0, 0, W, H);
  const jobs = []; let ok = 0;
  for (let x = Math.floor(ox / t); x * t < ox + W; x++) for (let y = Math.max(0, Math.floor(oy / t)); y * t < oy + H && y < 2 ** z; y++) jobs.push((async () => {
    try {
      const r = await fetch(tileURL(id, z, ((x % 2 ** z) + 2 ** z) % 2 ** z, y), { signal: AbortSignal.timeout(15000) }); if (!r.ok) return;
      g.drawImage(await createImageBitmap(await r.blob()), x * t - ox, y * t - oy, t + .6, t + .6); ok++;
    } catch { /* leave blank */ }
  })());
  await Promise.all(jobs);
  const P = p => [tileX(p[1], 0) * px - ox, tileY(p[0], 0) * px - oy];
  const line = (l, color, dash) => { for (const [cl, wd, da] of [['#fff', 12, []], [color, 6, dash]]) { g.beginPath(); l.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...P(p))); g.strokeStyle = cl; g.lineWidth = wd; g.setLineDash(da); g.lineJoin = g.lineCap = 'round'; g.stroke(); } g.setLineDash([]); };
  if (hasRoute(hike)) line(routeLine(hike.route), COLOR.route, hasTrack(hike) ? [14, 14] : []);
  hike.track?.segs.forEach(q => line(q, COLOR.track, []));
  const dot = (p, r, fill, label) => { const [x, y] = P(p); g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke(); if (label) { g.fillStyle = '#fff'; g.font = `bold ${r * 1.15}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, x, y + 1); } };
  const m = mainLine(hike); if (m.length > 1) { dot(m.at(-1), 12, '#1a1a1a'); dot(m[0], 12, '#1e7b34'); }
  for (const p of photos) if (p.lat != null && !p.waypointId) dot([p.lat, p.lng], 8, '#1a1a1a');
  sortedWaypoints(hike).forEach((q, i) => dot([q.lat, q.lng], 19, '#5b3a21', String(i + 1)));
  return { url: c.toDataURL('image/jpeg', .85), attr: ok ? LAYERS[id].attr : 'Map background not available when this was made' };
}

// Places in walking order. Those more than 300 m from the line get no mileage.
export function sortedWaypoints(hike, prefer) {
  const line = mainLine(hike, prefer), cum = cumulative(line);
  return hike.waypoints.map(w => { const n = line.length > 1 && nearest([w.lat, w.lng], line, cum); return { ...w, along: n ? n.along : 0, onRoute: !!n && n.dist <= 300 }; }).sort((a, b) => a.along - b.along);
}

export async function buildReport(hike, photos, { fmt, layer, kmh, profile }) {
  const map = await mapImage(hike, photos, layer), rec = hasTrack(hike), wps = sortedWaypoints(hike), color = rec ? COLOR.track : COLOR.route;
  const imgs = new Map(); for (const p of photos) imgs.set(p.id, await toDataURL(p.blob));
  const fig = p => `<figure><img src="${imgs.get(p.id)}" alt="${esc(p.caption || 'Photo from the hike')}">${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>`;
  const d = rec ? trackLength(hike.track.segs) : length(routeLine(hike.route)), tt = rec && trackTimes(hike.track.segs), j = hike.journal;
  const stats = [['Distance', fmt.dist(d)], ...(profile?.gain != null ? [['Climb', fmt.ele(profile.gain)], ['Descent', fmt.ele(profile.loss)], ['High point', fmt.ele(profile.max)]] : []),
    ...(tt ? [['Moving time', dur(tt.moving)], ['Total time', dur(tt.elapsed)], ['Started', time(tt.start)]] : !rec && d ? [['Estimated time', dur(walkTime(d, profile?.gain ?? 0, profile?.loss ?? 0, kmh))]] : [])];
  const facts = [['Difficulty', j.difficulty], ['Rating', j.rating && `${j.rating} out of 5`], ['Weather', j.weather], ['Trail conditions', j.conditions], ['Hiked with', j.companions]].filter(f => f[1]);
  const loose = photos.filter(p => !p.waypointId || !hike.waypoints.some(w => w.id === p.waypointId));
  const gpx = writeGPX({ name: hike.name, waypoints: hike.waypoints, planned: hasRoute(hike) ? routeLine(hike.route) : null, segs: hike.track?.segs, desc: j.notes });
  const gpxURL = d || wps.length ? await toDataURL(new Blob([gpx], { type: 'application/gpx+xml' })) : '', start = mainLine(hike)[0];
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(hike.name || 'Hike')}</title><style>
*{box-sizing:border-box}body{margin:0;background:#fff;color:#21190f;font:17px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
header{background:#4a3020;color:#fff;padding:36px max(20px,calc(50vw - 480px)) 30px}h1{font-size:clamp(30px,6vw,48px);line-height:1.08;margin:0 0 6px;overflow-wrap:anywhere}header p{margin:0;color:#ecdccb}
main{max-width:1000px;margin:auto;padding:0 20px 48px}h2{font-size:25px;line-height:1.2;margin:40px 0 12px}img{max-width:100%;display:block}
.map{width:100%;margin-top:24px}small{color:#6b5d4f;font-size:13px}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:16px;margin:22px 0}dt{font-size:14px;color:#6b5d4f}dd{margin:0;font-size:23px;font-weight:650;line-height:1.25}.facts dd{font-size:17px;font-weight:400}
svg{width:100%;height:auto}ol{list-style:none;padding:0;margin:0}li{display:grid;grid-template-columns:40px minmax(0,1fr);padding:14px 0;border-top:1px solid #ddd3c6;break-inside:avoid}li>b{width:28px;height:28px;border-radius:50%;background:#5b3a21;color:#fff;text-align:center;line-height:28px;font-size:14px}li h3{margin:0;font-size:18px}li p{margin:4px 0}
.photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,290px),1fr));gap:14px;align-items:start;margin-top:10px}figure{margin:0;break-inside:avoid}figure img{width:100%}figcaption{font-size:15px;padding-top:5px}
.links a{display:inline-block;margin:0 18px 8px 0;color:#0b57d0}@media print{.links{display:none}header{-webkit-print-color-adjust:exact;print-color-adjust:exact}h2{break-after:avoid}.map{max-height:60vh;object-fit:contain}}
</style></head><body><header><h1>${esc(hike.name || 'Untitled hike')}</h1><p>${esc([hike.date && dateText(hike.date, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }), rec ? 'Recorded hike' : 'Planned route'].filter(Boolean).join(', '))}</p></header><main>
${map ? `<img class="map" src="${map.url}" alt="Map of the hike"><small>${esc(map.attr)}. ${rec && hasRoute(hike) ? 'Solid blue: hiked. Dashed pink: planned. ' : ''}Green dot: start.</small>` : ''}
${d ? `<dl>${stats.map(s => `<div><dt>${s[0]}</dt><dd>${esc(s[1])}</dd></div>`).join('')}</dl>` : ''}
${profile?.gain != null ? `<h2>Elevation</h2>${profileSVG(profile, { w: 960, h: 230, fmt, color, ink: '#21190f', marks: wps.filter(w => w.onRoute) }).svg}<small>Elevation in ${fmt.eName}, distance in ${fmt.dName}.</small>` : ''}
${j.notes?.trim() ? `<h2>Notes</h2>${para(j.notes)}` : ''}${facts.length ? `<dl class="facts">${facts.map(f => `<div><dt>${f[0]}</dt><dd>${esc(f[1])}</dd></div>`).join('')}</dl>` : ''}
${wps.length ? `<h2>Along the way</h2><ol>${wps.map((w, i) => `<li><b>${i + 1}</b><div><h3>${esc(w.name || TYPES[w.type][0])}</h3><small>${esc([TYPES[w.type][0], w.onRoute && `at ${fmt.dist(w.along)}`, w.water && `water: ${WATER[w.water].toLowerCase()}`, w.t && rec && time(w.t)].filter(Boolean).join(', '))}</small>${w.note ? para(w.note) : ''}<div class="photos">${photos.filter(p => p.waypointId === w.id).map(fig).join('')}</div></div></li>`).join('')}</ol>` : ''}
${loose.length ? `<h2>Photos</h2><div class="photos">${loose.map(fig).join('')}</div>` : ''}
<p class="links"><br>${gpxURL ? `<a download="hike.gpx" href="${gpxURL}">Download GPX for your own map app</a>` : ''}${start ? `<a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&amp;destination=${start[0].toFixed(5)},${start[1].toFixed(5)}">Directions to the start</a>` : ''}</p>
</main></body></html>`;
}
