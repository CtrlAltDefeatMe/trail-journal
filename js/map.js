// The live map: base layers, a hike's lines and markers, the route editor, and the GPS position dot.
import * as L from '../vendor/leaflet/leaflet-src.esm.js';
import { icon } from './icons.js';
import { cumulative, pointAt, bounds, length } from './geo.js';
import { TYPES, routeLine, hasTrack, hasRoute } from './model.js';
import { uid } from './store.js';
import { snapLeg } from './router.js';
import { h } from './ui.js';

export const COLOR = { route: '#c2136b', track: '#0b57d0' };
const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/', inUS = (lat, lng) => lat > 18 && lat < 72 && (lng < -66 || lng > 172) && !(lat > 49.5 && lng > -129);
export const LAYERS = {
  usgs: { name: 'USGS Topo', note: 'Official US topographic map. Can be saved for offline use.', url: USGS + 'USGSTopo/MapServer/tile/{z}/{y}/{x}', max: 16, us: true, attr: 'Map: U.S. Geological Survey' },
  sat: { name: 'USGS Satellite', note: 'US aerial photos, no labels. Viewed areas stay available offline.', url: USGS + 'USGSImageryOnly/MapServer/tile/{z}/{y}/{x}', max: 16, us: true, attr: 'Imagery: U.S. Geological Survey' },
  world: { name: 'OpenTopoMap', note: 'Worldwide contours and trails.', url: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png', max: 17, attr: 'Map: © OpenStreetMap contributors, SRTM | Style: © OpenTopoMap (CC-BY-SA)' },
  osm: { name: 'OpenStreetMap', note: 'Worldwide streets, towns and paths.', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19, attr: '© OpenStreetMap contributors', web: true },
};
export const layerFor = (id, lat, lng) => LAYERS[id]?.us && !inUS(lat, lng) ? 'world' : id;
export const tileURL = (id, z, x, y) => LAYERS[id].url.replace('{z}', z).replace('{x}', x).replace('{y}', y);

const pin = (cls, html, size, anchor) => L.divIcon({ className: 'mk ' + cls, html, iconSize: [size, size], iconAnchor: anchor || [size / 2, size / 2] });

export class TrailMap {
  constructor(el, { onClick, onLong, onWaypoint, onPhoto }) {
    const m = this.map = L.map(el, { zoomControl: false, center: [34.3, -111.7], zoom: 7, maxZoom: 19, worldCopyJump: true });
    m.attributionControl.setPrefix(false);
    L.control.scale({ position: 'bottomright', maxWidth: 110 }).addTo(m);
    L.control.zoom({ position: 'topright' }).addTo(m);
    this.lines = L.layerGroup().addTo(m); this.marks = L.layerGroup().addTo(m); this.edit = L.layerGroup().addTo(m); this.pos = L.layerGroup().addTo(m);
    this.cb = { onWaypoint, onPhoto };
    m.on('click', e => onClick([e.latlng.lat, e.latlng.wrap().lng])); m.on('contextmenu', e => onLong([e.latlng.lat, e.latlng.wrap().lng]));
  }
  setLayer(id) {
    this.base?.remove(); this.layerId = id; const l = LAYERS[id];
    this.base = L.tileLayer(l.url, { maxNativeZoom: l.max, maxZoom: 19, attribution: l.attr, crossOrigin: 'anonymous' }).addTo(this.map);
    this.base.on('tileerror', () => this.onTileError?.());
  }
  pad() { const sheet = matchMedia('(max-width:800px)').matches; return { paddingTopLeft: [40, 70], paddingBottomRight: [76, sheet ? innerHeight * 0.52 : 60], maxZoom: 16 }; }
  fit(points) { const b = bounds(points); if (b) this.map.fitBounds(b, this.pad()); }

  show(hike, { photos = [], editing = false, prefer, units, trim } = {}) {
    this.lines.clearLayers(); this.marks.clearLayers(); this.live = null;
    if (!hike) return;
    const both = hasRoute(hike) && hasTrack(hike);
    const draw = (line, color, dash) => {
      const pl = L.polyline(line, { color: '#fff', weight: 7, opacity: .85, interactive: false }).addTo(this.lines);
      L.polyline(line, { color, weight: 3.5, dashArray: dash, interactive: false }).addTo(this.lines); return pl;
    };
    if (hasRoute(hike) && !editing) draw(routeLine(hike.route), COLOR.route, both ? '8 7' : null);
    if (hike.track) for (const s of hike.track.segs) if (s.length > 1) draw(s.map(p => [p[0], p[1]]), COLOR.track);
    if (trim) { const f = hike.track.segs.flat(); L.polyline(f.slice(trim[0], trim[1] + 1).map(p => [p[0], p[1]]), { color: '#fff200', weight: 6, interactive: false }).addTo(this.lines); }
    const line = prefer !== 'route' && hasTrack(hike) ? hike.track.segs.flat() : routeLine(hike.route);
    if (line.length > 1) {
      const cum = cumulative(line), n = Math.floor(cum.at(-1) / units), every = Math.max(1, Math.ceil(n / 40));
      for (let i = every; i <= n; i += every) L.marker(pointAt(line, cum, i * units).slice(0, 2), { icon: pin('mile', String(i), 20), interactive: false, keyboard: false }).addTo(this.marks);
      if (!editing) { L.marker(line.at(-1).slice(0, 2), { icon: pin('end', '', 16), interactive: false, keyboard: false }).addTo(this.marks); L.marker(line[0].slice(0, 2), { icon: pin('start', '', 16), interactive: false, keyboard: false }).addTo(this.marks); }
    }
    for (const w of hike.waypoints) L.marker([w.lat, w.lng], { icon: pin('wp t-' + w.type, icon(TYPES[w.type][1], 18), 34), title: w.name || TYPES[w.type][0], alt: w.name || TYPES[w.type][0], zIndexOffset: 500 }).on('click', () => this.cb.onWaypoint(w)).addTo(this.marks);
    for (const p of photos) if (p.lat != null && !p.waypointId) {
      const el = h('div'); el.append(h('img', { src: p.url, alt: '' }));
      L.marker([p.lat, p.lng], { icon: pin('ph', el, 38), title: p.caption || 'Photo', alt: p.caption || 'Photo', zIndexOffset: 400 }).on('click', () => this.cb.onPhoto(p)).addTo(this.marks);
    }
  }
  scrub(ll) { this.dot?.remove(); this.dot = ll && L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#111', fillOpacity: 1, interactive: false }).addTo(this.map); }
  position(fix, follow) {
    this.pos.clearLayers(); if (!fix) return; const ll = [fix.lat, fix.lng];
    L.circle(ll, { radius: Math.min(fix.acc || 0, 2000), color: '#0b57d0', weight: 1, fillOpacity: .12, interactive: false }).addTo(this.pos);
    L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#0b57d0', fillOpacity: 1, interactive: false }).addTo(this.pos);
    if (follow) this.map.panTo(ll);
  }
  extendLive(seg) {
    if (!this.live || this.live.seg !== seg) this.live = { seg, a: L.polyline([], { color: '#fff', weight: 7, interactive: false }).addTo(this.lines), b: L.polyline([], { color: COLOR.track, weight: 3.5, interactive: false }).addTo(this.lines) };
    const ll = seg.map(p => [p[0], p[1]]); this.live.a.setLatLngs(ll); this.live.b.setLatLngs(ll);
  }
}

// Route editor. Each leg joins two control points, either straight or snapped to mapped trails.
export class RouteEditor {
  constructor(tm, { onChange, onMessage }) { Object.assign(this, { tm, onChange, onMessage, snap: true }); }
  start(route) { this.route = route; this.undoS = []; this.redoS = []; this.on = true; this.tm.map.doubleClickZoom.disable(); this.draw(); this.work(); }
  stop() { this.on = false; this.tm.edit.clearLayers(); this.tm.map.doubleClickZoom.enable(); this.tm.map.closePopup(); }
  get busy() { return !!this.route?.legs.some(l => l.pending); }
  mark() { this.undoS.push(JSON.stringify(this.route)); if (this.undoS.length > 200) this.undoS.shift(); this.redoS = []; }
  swap(from, to) { if (!from.length) return; to.push(JSON.stringify(this.route)); const r = JSON.parse(from.pop()); this.route.pts = r.pts; this.route.legs = r.legs; this.changed(); }
  undo() { this.swap(this.undoS, this.redoS); } redo() { this.swap(this.redoS, this.undoS); }
  leg(i, snap = this.snap) { const { pts } = this.route; return { id: uid(), snap, pending: snap || undefined, line: [pts[i], pts[i + 1]] }; }
  changed() { this.draw(); this.onChange(); this.work(); }

  add(p) { this.mark(); const r = this.route; r.pts.push(p); if (r.pts.length > 1) r.legs.push(this.leg(r.pts.length - 2)); this.changed(); }
  move(i, p) { this.mark(); const r = this.route; r.pts[i] = p; if (i) r.legs[i - 1] = this.leg(i - 1); if (i < r.legs.length) r.legs[i] = this.leg(i); this.changed(); }
  remove(i) {
    this.mark(); const { pts, legs } = this.route; pts.splice(i, 1);
    if (i === 0) legs.shift(); else if (i === pts.length) legs.pop(); else legs.splice(i - 1, 2, this.leg(i - 1)); this.changed();
  }
  insert(i, p) { this.mark(); const { pts, legs } = this.route; pts.splice(i + 1, 0, p); legs.splice(i, 1, this.leg(i), this.leg(i + 1)); this.changed(); }
  reverse() { this.mark(); const r = this.route; r.pts.reverse(); r.legs.reverse(); r.legs.forEach(l => { l.line = [...l.line].reverse(); }); this.changed(); }
  outAndBack() { const r = this.route; if (!r.legs.length || this.busy) return; this.mark(); r.legs.push(...[...r.legs].reverse().map(l => ({ id: uid(), snap: l.snap, line: [...l.line].reverse() }))); r.pts.push(...r.pts.slice(0, -1).reverse()); this.changed(); }
  closeLoop() { if (this.route.pts.length > 2) this.add([...this.route.pts[0]]); }
  clear() { this.mark(); this.route.pts = []; this.route.legs = []; this.changed(); }

  // Snaps waiting legs one at a time. Legs are found by id, so undo or a drag during a request is safe.
  async work() {
    if (this.working) return; this.working = true;
    const route = this.route;
    for (let l; (l = route.legs.find(x => x.pending));) {
      const a = l.line[0], b = l.line.at(-1); let res, err;
      try { res = await snapLeg(a, b); } catch (e) { err = e; }
      const i = route.legs.findIndex(x => x.id === l.id); if (i < 0) continue;
      const cur = route.legs[i]; delete cur.pending;
      if (err) { cur.snap = false; if (this.on) this.onMessage(err.message); }
      else {
        const line = res.line;
        // Free ends slide onto the trail; an end that a finished neighbour depends on stays put.
        if (i === 0) route.pts[0] = line[0]; else line.unshift(route.pts[i]);
        const next = route.legs[i + 1];
        if (!next || next.pending) { route.pts[i + 1] = line.at(-1); if (next) next.line = [line.at(-1), next.line.at(-1)]; } else line.push(route.pts[i + 1]);
        cur.line = line; if (res.detour && this.on) this.onMessage('The trail route took a long way round. Undo it or turn snapping off if that is wrong.');
      }
      if (this.on && this.route === route) this.draw(); this.onChange();
    }
    this.working = false;
    if (this.route !== route && this.on) this.work();
  }
  draw() {
    const g = this.tm.edit, { pts, legs } = this.route, map = this.tm.map; g.clearLayers(); if (!this.on) return;
    for (const l of legs) { L.polyline(l.line, { color: '#fff', weight: 7, opacity: .85, interactive: false }).addTo(g); L.polyline(l.line, { color: COLOR.route, weight: 3.5, dashArray: l.pending ? '3 8' : null, interactive: false }).addTo(g); }
    const ll = e => { const q = e.target.getLatLng().wrap(); return [q.lat, q.lng]; };
    legs.forEach((l, i) => {
      if (l.pending || length(l.line) < 30) return; const c = cumulative(l.line), mid = pointAt(l.line, c, c.at(-1) / 2).slice(0, 2);
      L.marker(mid, { icon: pin('mid', '', 26), draggable: true, title: 'Drag to add a point', alt: 'Add a point here' }).on('dragend', e => this.insert(i, ll(e))).on('click', () => this.insert(i, mid)).addTo(g);
    });
    pts.forEach((p, i) => {
      const m = L.marker(p, { icon: pin('vx' + (i === 0 ? ' first' : i === pts.length - 1 ? ' last' : ''), '', 32), draggable: true, zIndexOffset: 1000, title: 'Drag to move, tap for options', alt: `Route point ${i + 1}` }).addTo(g);
      m.on('dragend', e => this.move(i, ll(e)));
      m.on('click', () => L.popup({ offset: [0, -8], className: 'vpop' }).setLatLng(p).setContent(h('button.btn.danger', { type: 'button', onclick: () => { map.closePopup(); this.remove(i); } }, 'Delete point')).openOn(map));
    });
  }
}
