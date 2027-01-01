import { $, h, ic, btn, toast, dialog, confirmBox, field, download, fileName, debounce, makeFmt, dur, clock, time, dateText } from './ui.js';
import { hikes, photos as photoDB, removeHike, kv, uid, exportBackup, importBackup } from './store.js';
import { newHike, cleanHike, routeLine, routeFromLine, hasRoute, hasTrack, hikeLength, mainLine, TYPES, WATER, today, forSharing, packLink, unpackLink } from './model.js';
import { length, trackLength, trackTimes, walkTime, cumulative, nearest, positionAtTime, sun, corridorTiles, simplify, bounds } from './geo.js';
import { TrailMap, RouteEditor, LAYERS, COLOR, layerFor, tileURL } from './map.js';
import { groundProfile, groundTrack, trackProfile, elevationAt } from './elevation.js';
import { profileChart } from './profile.js';
import { readExif } from './exif.js';
import { readGPX, writeGPX } from './gpx.js';
import { Recorder } from './record.js';
import { sortedWaypoints } from './report.js';

const S = { list: [], cur: null, photos: [], tab: 'overview', prefer: null, mode: null, shared: false, filter: '' };
const prefs = { units: 'mi', kmh: 4, layer: 'usgs' };
let fmt = makeFmt('mi');
const content = $('#content'), bar = $('#bar'), hud = $('#hud');
const phone = () => matchMedia('(max-width:800px)').matches;
const fail = e => { console.error(e); toast(e?.message || 'Something went wrong.'); };
const nameOf = k => k.name || 'Untitled hike';

// ---------- map ----------
const tm = new TrailMap($('#map'), {
  onClick: p => { if (S.mode === 'draw') ed.add(p); else if (S.mode === 'place') { const f = S.placing; endPlace(); f(p); } else $('#results').hidden = true; },
  onLong: p => { if (S.cur && !S.mode && !S.shared) waypointDialog({ lat: p[0], lng: p[1] }); },
  onWaypoint: w => { if (S.mode !== 'draw') S.shared ? toast([w.name || TYPES[w.type][0], w.note].filter(Boolean).join(': ')) : waypointDialog(w); },
  onPhoto: p => photoDialog(p),
});
const ed = new RouteEditor(tm, { onMessage: toast, onChange: () => { S.cur.routeProfile = null; drawStats(); saveSoon(); profileSoon(); } });
tm.onTileError = () => { if (navigator.onLine === false) return; tm.errs = (tm.errs || 0) + 1; if (tm.errs === 12) toast('The map background is not loading. Try another map from the layers button.'); };

const drawMap = () => tm.show(S.cur, { photos: S.photos, editing: S.mode === 'draw', prefer: side(), units: fmt.unitD, trim: S.trim });
const side = () => !S.cur ? null : S.prefer === 'route' && hasRoute(S.cur) ? 'route' : hasTrack(S.cur) ? 'track' : 'route';
const fitHike = () => { const k = S.cur, p = [...routeLine(k.route), ...(k.track?.segs.flat() || []), ...k.waypoints.map(w => [w.lat, w.lng])]; if (p.length) tm.fit(p); return p.length; };
function autoLayer() {
  const c = tm.map.getCenter().wrap(), want = layerFor(prefs.layer, c.lat, c.lng);
  if (want !== tm.layerId && tm.map.getZoom() > 5) { tm.setLayer(want); tm.errs = 0; if (want !== prefs.layer) toast('USGS maps cover only the US, so the map switched to OpenTopoMap.'); }
}
tm.map.on('moveend', () => { autoLayer(); const c = tm.map.getCenter(); localStorage.view = JSON.stringify([c.lat, c.lng, tm.map.getZoom()]); });

// ---------- saving and elevation ----------
const save = async k => { if (S.shared) return; k.updated = Date.now(); try { await hikes.put(k); } catch (e) { fail(new Error('Could not save. This device may be out of storage.')); } };
const saveSoon = debounce(() => S.cur && save(S.cur), 400);
const profileSoon = debounce(() => S.cur && fillProfiles(S.cur), 700);
async function fillProfiles(k) {
  let changed = false;
  try {
    if (hasRoute(k) && !k.routeProfile && !k.route.legs.some(l => l.pending)) {
      const sig = JSON.stringify(k.route.legs.map(l => l.id)), p = await groundProfile(routeLine(k.route));
      if (sig === JSON.stringify(k.route.legs.map(l => l.id))) { k.routeProfile = p; changed = true; }
    }
    if (hasTrack(k) && (!k.trackProfile || k.trackProfile.source === 'gps') && R.hike !== k) {
      const own = k.track.source === 'import' && k.track.segs.every(s => s.every(p => p[2] != null));
      if (own) k.trackProfile = trackProfile(k.track.segs, 'file');
      else { k.trackProfile ??= trackProfile(k.track.segs, 'gps'); await groundTrack(k.track.segs); k.trackProfile = trackProfile(k.track.segs, 'ground'); }
      changed = true;
    }
    for (const w of k.waypoints) if (w.ele == null) { w.ele = Math.round(await elevationAt(w.lat, w.lng)); changed = true; }
  } catch (e) { console.warn('elevation', e); S.noEle = true; }
  if (changed) { S.noEle = false; if (S.list.includes(k) || S.cur === k) await save(k); }
  if (S.cur === k) { if (S.mode === 'draw') drawStats(); else if (!S.mode && S.tab === 'overview' && !content.contains(document.activeElement?.closest?.('input'))) renderPanel(); }
}

// ---------- panel ----------
const panel = $('#panel');
function size(s) { panel.dataset.size = s; document.documentElement.style.setProperty('--sheet', s === 'peek' ? '116px' : '52dvh'); }
{ let y = null, moved = false; const g = $('#grip');
  g.addEventListener('pointerdown', e => { y = e.clientY; moved = false; g.setPointerCapture(e.pointerId); });
  g.addEventListener('pointerup', e => { const d = e.clientY - y, o = ['peek', 'half', 'full'], i = o.indexOf(panel.dataset.size); if (Math.abs(d) > 20) { moved = true; size(o[Math.max(0, Math.min(2, i + (d < 0 ? 1 : -1) * (Math.abs(d) > innerHeight * .4 ? 2 : 1)))]); } });
  g.addEventListener('click', () => { if (!moved) size({ peek: 'half', half: 'full', full: 'half' }[panel.dataset.size]); moved = false; }); }

function renderPanel(top) { const y = content.scrollTop; content.replaceChildren(...(S.cur ? hikeView() : libraryView())); content.scrollTop = top ? 0 : y; }
function sketch(k) {
  const l = mainLine(k), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 56 56'); svg.setAttribute('aria-hidden', 'true');
  if (l.length > 1) {
    const b = bounds(l), c = Math.cos(b[0][0] * Math.PI / 180), w = (b[1][1] - b[0][1]) * c, t = b[1][0] - b[0][0], s = 40 / Math.max(w, t, 1e-9);
    const p = document.createElementNS(svg.namespaceURI, 'path'), pts = simplify(l, length(l) / 250).map(i => l[i]);
    p.setAttribute('d', pts.map((q, i) => `${i ? 'L' : 'M'}${(28 + ((q[1] - b[0][1]) * c - w / 2) * s).toFixed(1)},${(28 - (q[0] - b[0][0] - t / 2) * s).toFixed(1)}`).join(''));
    for (const [a, v] of [['fill', 'none'], ['stroke', hasTrack(k) ? 'light-dark(#0b57d0,#8ab4ff)' : 'light-dark(#c2136b,#ff8ac0)'], ['stroke-width', '2.5'], ['stroke-linejoin', 'round'], ['stroke-linecap', 'round']]) a === 'stroke' ? p.style.stroke = v : p.setAttribute(a, v);
    svg.append(p);
  }
  return svg;
}
function libraryView() {
  const done = S.list.filter(hasTrack);
  const rows = () => {
    const q = S.filter.toLowerCase(), hit = S.list.filter(k => !q || [k.name, k.journal.notes, k.journal.companions, ...k.waypoints.map(w => w.name)].join(' ').toLowerCase().includes(q));
    if (!hit.length && q) return [h('p.pad', 'No hikes match.')];
    return hit.map(k => {
      const d = hikeLength(k), p = hasTrack(k) ? k.trackProfile : k.routeProfile;
      return h('button.hike', { type: 'button', onclick: () => openHike(k) }, sketch(k), h('span', h('b', nameOf(k)), h('small', [k.date && dateText(k.date), hasTrack(k) ? 'Hiked' : 'Planned'].filter(Boolean).join(', ')), h('small', d ? [fmt.dist(d), p?.gain != null && `${fmt.ele(p.gain)} climb`].filter(Boolean).join(', ') : 'No route yet')));
    });
  };
  const list = h('div', rows());
  const gain = done.reduce((s, k) => s + (k.trackProfile?.gain || 0), 0);
  return [
    h('div.sign', h('div.row', h('h1', 'Trail Journal'), btn('iconbtn', 'settings', null, settingsDialog, { 'aria-label': 'Settings and backup' })),
      h('p', done.length ? `${done.length} ${done.length === 1 ? 'hike' : 'hikes'}, ${fmt.dist(done.reduce((s, k) => s + hikeLength(k), 0))}, ${fmt.ele(gain)} climbed` : 'Plan a route, record the walk, keep the story.')),
    h('div.pad.start', btn('btn.primary', 'route', 'Plan a route', () => createHike('draw')), btn('btn', 'navigation', 'Record now', () => createHike('record')), btn('btn', 'upload', 'Import GPX', importGPX)),
    S.list.length > 4 && h('div.pad', { }, h('input.input', { type: 'search', placeholder: 'Search your hikes', 'aria-label': 'Search your hikes', value: S.filter, oninput: e => { S.filter = e.target.value; list.replaceChildren(...rows()); } })),
    list,
    !S.list.length && h('div.pad.stack', h('div.note', ic('map-pin'), h('span', 'Zoom to your area or search for a trailhead, then choose Plan a route and tap along the trail. Each leg follows mapped paths where they exist.'))),
  ].filter(Boolean);
}

function hikeView() {
  const k = S.cur, ro = S.shared, tabs = { overview: 'Overview', places: `Places${k.waypoints.length + S.photos.length ? ` (${k.waypoints.length + S.photos.length})` : ''}`, journal: 'Journal' };
  const head = h('div.sign', h('div.row', btn('iconbtn', 'arrow-left', null, () => closeHike(), { 'aria-label': 'All hikes' }), h('div.row', !ro && btn('iconbtn', 'share-2', null, shareDialog, { 'aria-label': 'Share this hike' }), !ro && btn('iconbtn', 'trash-2', null, deleteHike, { 'aria-label': 'Delete this hike' }))),
    h('input.title', { type: 'text', value: k.name, placeholder: 'Name this hike', 'aria-label': 'Hike name', maxlength: 200, readOnly: ro, oninput: e => { k.name = e.target.value; saveSoon(); } }),
    (k.date || !ro) && h('input', { type: 'date', value: k.date, 'aria-label': 'Hike date', readOnly: ro, onchange: e => { k.date = e.target.value; save(k).then(() => renderPanel()); } }));
  return [head, ro && h('div.pad.stack', h('div.note', ic('share-2'), h('span', 'Someone shared this hike with you.')), btn('btn.primary.wide', 'download', 'Save to my journal', saveShared)),
    h('div.tabs', { role: 'tablist' }, Object.entries(tabs).map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.tab === id), onclick: () => { S.tab = id; renderPanel(); } }, t))),
    h('div.pad.stack', { overview, places, journal }[S.tab](k, ro))].filter(Boolean);
}

function overview(k, ro) {
  const r = hasRoute(k), t = hasTrack(k), sd = side(), p = sd === 'track' ? k.trackProfile : k.routeProfile;
  const d = sd === 'track' ? trackLength(k.track.segs) : length(routeLine(k.route)), est = walkTime(length(routeLine(k.route)), k.routeProfile?.gain ?? 0, k.routeProfile?.loss ?? 0, prefs.kmh);
  const tt = sd === 'track' && trackTimes(k.track.segs), out = [];
  if (r && t) out.push(h('div.seg', [['track', 'Hiked', '--track'], ['route', 'Planned', '--route']].map(([id, n, c]) => { const i = h('i'); i.style.background = `var(${c})`; return h('button', { type: 'button', 'aria-pressed': String(sd === id), onclick: () => { S.prefer = id; renderPanel(); drawMap(); } }, i, n); })));
  if (r || t) {
    const st = [['Distance', fmt.dist(d)], ['Climb', p ? fmt.ele(p.gain) : '…'], ['Descent', p ? fmt.ele(p.loss) : '…'], ...(tt ? [['Moving', dur(tt.moving)], ['Total time', dur(tt.elapsed)], ['Moving pace', fmt.pace(d, tt.moving)]] : sd === 'route' ? [['Est. time', k.routeProfile ? dur(est) : '…'], ['High point', p ? fmt.ele(p.max) : '…'], ['Low point', p ? fmt.ele(p.min) : '…']] : [['High point', p ? fmt.ele(p.max) : '…']])];
    out.push(h('dl.stats', st.map(([a, b]) => h('div', h('dt', a), h('dd', b)))));
    if (p?.gain != null) out.push(profileChart(p, { fmt, color: sd === 'track' ? 'light-dark(#0b57d0,#8ab4ff)' : 'light-dark(#c2136b,#ff8ac0)', marks: sortedWaypoints(k, sd).filter(w => w.onRoute).map(w => ({ along: w.along, name: w.name || TYPES[w.type][0] })), onScrub: ll => tm.scrub(ll) }));
    else if (S.noEle) out.push(h('div.note', ic('wifi-off'), h('span', 'Elevation needs a connection the first time. It fills in when you open this hike online.')));
  } else if (!ro) out.push(h('div.note', ic('route'), h('span', 'No route yet. Draw one on the map, or record it as you walk.')));
  if (!ro) {
    out.push(h('div.start', t ? btn('btn.primary', 'navigation', 'Hike this again', againHike) : btn('btn.primary', 'navigation', 'Start recording', () => startRecording(k)), btn('btn', 'pencil', r ? 'Edit route' : 'Draw route', startDraw), t ? btn('btn', 'scissors', 'Trim recording', startTrim) : btn('btn', 'map-pin', 'Add a place', addPlace)));
    if (r && !t) out.push(...planner(k, est));
  }
  const line = mainLine(k); if (line.length) out.push(h('a.link', { href: `https://www.google.com/maps/dir/?api=1&destination=${line[0][0].toFixed(5)},${line[0][1].toFixed(5)}`, target: '_blank', rel: 'noopener' }, ic('car'), 'Driving directions to the start'));
  return out;
}
function planner(k, est) {
  const s = routeLine(k.route)[0], su = k.date && sun(k.date, s[0], s[1]), out = [], hrs = est / 3600;
  const go = su && su.set - est * 1250 - 3600e3, advice = !su ? '' : go >= su.rise ? `Start by ${time(go)} to finish an hour before sunset with 25% spare time.` : 'This is a long day: starting at sunrise leaves less than 25% spare time plus an hour before sunset. Start in the dark with a headlamp, or shorten it.';
  if (su && k.routeProfile) out.push(h('div.note', ic('sunset'), h('span', `Sunrise ${time(su.rise)}, sunset ${time(su.set)} on ${dateText(k.date, { month: 'short', day: 'numeric' })} (your device's time zone). ${advice}`)));
  if (k.routeProfile) out.push(h('div.note', ic('droplets'), h('span', `Water per person: about ${fmt.vol(Math.max(.5, hrs * .5))} in mild weather, ${fmt.vol(Math.max(1, hrs))} in heat. A planning guide only: check water sources and heat warnings before you go.`)));
  const has = S.packs?.[k.id];
  if (S.sw) out.push(h('div.note', ic('wifi-off'), h('div', h('p', has ? `Offline map saved (${has.length} tiles).` : 'Save the topo map along this route before you lose signal.'), h('div.row', btn('link', 'download', has ? 'Update' : 'Save offline map', e => savePack(k, e.currentTarget)), has && btn('link.red', null, 'Remove', () => dropPack(k.id).then(() => renderPanel()))))));
  return out;
}

function places(k, ro) {
  const ws = sortedWaypoints(k, side()), line = mainLine(k).length > 1, loose = S.photos.filter(p => !k.waypoints.some(w => w.id === p.waypointId));
  return [!ro && h('div.start', btn('btn.primary', 'map-pin', 'Add a place on the map', addPlace), btn('btn', 'camera', 'Add photos', () => pickPhotos()), btn('btn', 'locate-fixed', 'Mark here', markHere)),
    ws.length > 0 && h('div', ws.map(w => { const ph = S.photos.find(p => p.waypointId === w.id);
      return h('button.place', { type: 'button', onclick: () => { tm.map.setView([w.lat, w.lng], Math.max(15, tm.map.getZoom())); if (!ro) waypointDialog(k.waypoints.find(x => x.id === w.id)); } }, h('span.dotic.t-' + w.type, ic(TYPES[w.type][1], 19)),
        h('span', h('b', w.name || TYPES[w.type][0]), h('small', [line && (w.onRoute ? fmt.dist(w.along) : 'Off the route'), w.ele != null && fmt.ele(w.ele), w.water && WATER[w.water]].filter(Boolean).join(', ')), w.note && h('p', w.note)), ph && h('img', { src: ph.url, alt: '' })); })),
    loose.length > 0 && h('h3', 'Photos'), loose.length > 0 && h('div.grid', loose.map(p => h('button', { type: 'button', 'aria-label': p.caption || 'Open photo', onclick: () => photoDialog(p) }, h('img', { src: p.url, alt: '' })))),
    !ws.length && !loose.length && h('p', ro ? 'No places in this hike.' : 'Mark trailheads, junctions, water, viewpoints and hazards. Photos with location data go on the map by themselves.')].filter(Boolean);
}

function journal(k, ro) {
  const j = k.journal, set = (f, v) => { j[f] = v; saveSoon(); };
  if (ro) return [['Notes', j.notes], ['Difficulty', j.difficulty], ['Weather', j.weather], ['Trail conditions', j.conditions], ['Hiked with', j.companions]].filter(x => x[1]).map(([a, b]) => { const p = h('p', b); p.style.whiteSpace = 'pre-wrap'; return h('div', h('h3', a), p); }).concat(Object.values(j).some(Boolean) ? [] : h('p', 'No journal entry.'));
  const txt = (f, ph) => h('input', { type: 'text', value: j[f] || '', placeholder: ph, maxlength: 300, oninput: e => set(f, e.target.value) });
  const stars = h('div.stars.row', { role: 'group', 'aria-label': 'Rating' }), draw = () => stars.replaceChildren(...[1, 2, 3, 4, 5].map(n => h('button' + (n <= (j.rating || 0) ? '.lit' : ''), { type: 'button', 'aria-label': `${n} out of 5`, 'aria-pressed': String(n === j.rating), onclick: () => { set('rating', j.rating === n ? null : n); draw(); } }, ic('star', 26)))); draw();
  const diff = h('select', { onchange: e => set('difficulty', e.target.value) }, ['', 'Easy', 'Moderate', 'Hard', 'Very hard'].map(v => h('option', { value: v, selected: v === (j.difficulty || '') }, v || 'Not set')));
  return [field('Notes', h('textarea', { value: j.notes || '', rows: 8, placeholder: 'What was the trail like? What would you do differently?', oninput: e => set('notes', e.target.value) })),
    h('div', h('b', 'Rating'), stars), field('Difficulty', diff), field('Weather', txt('weather', 'Clear, 72°F, breezy on the ridge')), field('Trail conditions', txt('conditions', 'Dry, loose rock near the saddle')), field('Hiked with', txt('companions', 'Names')),
    btn('btn.primary.wide', 'share-2', 'Create trip report', shareDialog)];
}

// ---------- opening, creating, deleting ----------
async function loadPhotos(k) { S.photos.forEach(p => URL.revokeObjectURL(p.url)); S.photos = k ? (await photoDB.of(k.id)).sort((a, b) => (a.t || 0) - (b.t || 0)).map(p => ({ ...p, url: URL.createObjectURL(p.blob) })) : []; }
async function openHike(k, { fit = true } = {}) {
  S.cur = k; S.tab = 'overview'; S.prefer = null; S.noEle = false; S.shared = false; await loadPhotos(k); if (S.cur !== k) return;
  drawMap(); renderPanel(true); if (phone()) size('half'); if (fit) fitHike(); fillProfiles(k);
}
async function closeHike() {
  const k = S.cur; S.cur = null; S.shared = false; tm.scrub(null);
  if (k && S.list.includes(k) && !k.name && !hasRoute(k) && !hasTrack(k) && !k.waypoints.length && !S.photos.length && !Object.values(k.journal).some(Boolean)) { S.list = S.list.filter(x => x !== k); await removeHike(k.id); }
  await loadPhotos(null); S.list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created); drawMap(); renderPanel(true);
}
async function createHike(then) {
  const k = newHike(); S.list.unshift(k); await save(k); await openHike(k, { fit: false });
  if (then === 'draw') startDraw(); else startRecording(k);
}
async function deleteHike() {
  const k = S.cur; if (!await confirmBox(`Delete ${nameOf(k)}?`, 'This removes the route, recording, places, photos and notes from this device. It cannot be undone.', 'Delete hike')) return;
  await removeHike(k.id); await dropPack(k.id); S.list = S.list.filter(x => x !== k); S.cur = null; await loadPhotos(null); drawMap(); renderPanel(true); toast('Hike deleted.');
}
async function againHike() {
  const o = S.cur, k = newHike({ name: o.name, route: hasRoute(o) ? structuredClone(o.route) : routeFromLine(o.track.segs.flat()), routeProfile: hasRoute(o) ? o.routeProfile : null, waypoints: o.waypoints.map(w => ({ ...w, id: uid(), t: null })) });
  S.list.unshift(k); await save(k); await openHike(k); toast('This is a new hike along the same route. Tap Start recording when you set off.');
}
async function saveShared() { const k = S.cur; S.shared = false; S.list.unshift(k); await save(k); toast('Saved to your journal.'); await openHike(k, { fit: false }); }

// ---------- modes ----------
function setMode(m) { S.mode = m; document.body.classList.toggle('aim', m === 'draw' || m === 'place'); document.body.classList.toggle('busy', !!m || R.state !== 'off'); bar.hidden = !m; hud.hidden = !!m || R.state === 'off'; if (!m) bar.replaceChildren(); }
const act = (i, t, f, p) => btn('btn', i, t, f, p);

let dStats;
function startDraw() {
  setMode('draw'); S.prefer = 'route'; drawMap(); ed.start(S.cur.route); if (tm.map.getZoom() < 11 && !ed.route.pts.length) toast('Zoom in to your trail, then tap the map to place points.');
  dStats = h('div.barstats');
  const snap = h('input', { type: 'checkbox', checked: ed.snap, onchange: e => { ed.snap = e.target.checked; } });
  bar.replaceChildren(dStats, h('div.row', h('label.check.grow', snap, 'Follow mapped trails'), btn('btn.primary', 'check', 'Done', endDraw)),
    h('div.acts', act('undo-2', 'Undo', () => ed.undo(), { id: 'undo' }), act('redo-2', 'Redo', () => ed.redo(), { id: 'redo' }), act('arrow-left-right', 'Reverse', () => ed.reverse()), act('repeat', 'Out and back', () => ed.outAndBack()), act('trash-2', 'Clear', () => ed.clear()))); drawStats();
}
function drawStats() {
  if (S.mode !== 'draw') return; const k = S.cur, p = k.routeProfile, d = length(routeLine(k.route));
  dStats.replaceChildren(...(d ? [h('b', fmt.dist(d)), h('span', p ? `${fmt.ele(p.gain)} up, ${fmt.ele(p.loss)} down, ${dur(walkTime(d, p.gain ?? 0, p.loss ?? 0, prefs.kmh))}` : ed.busy ? 'Finding the trail…' : 'Measuring climb…')] : [h('span', k.route.pts.length ? 'Tap the next point along the trail.' : 'Tap the map where the hike starts.')]));
  $('#undo').disabled = !ed.undoS.length; $('#redo').disabled = !ed.redoS.length;
}
async function endDraw() { ed.stop(); setMode(null); await save(S.cur); drawMap(); renderPanel(true); if (hasRoute(S.cur)) fitHike(); fillProfiles(S.cur); }

function place(text, fn) { setMode('place'); S.placing = fn; bar.replaceChildren(h('div.row', h('b.grow', text), btn('btn', null, 'Cancel', () => { endPlace(); drawMap(); }))); }
function endPlace() { S.placing = null; setMode(null); }
const addPlace = () => place('Tap the map where this place is.', p => waypointDialog({ lat: p[0], lng: p[1] }));
function here() {
  return new Promise((res, rej) => { if (R.fix && Date.now() - R.fix.t < 30000) return res(R.fix); if (!navigator.geolocation) return rej(new Error('This browser has no GPS access.'));
    navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: p.timestamp }), e => rej(new Error(e.code === 1 ? 'Location access is off. Allow it for this site in your browser settings.' : 'No GPS signal yet. Try again in the open.')), { enableHighAccuracy: true, timeout: 20000 }); });
}
async function markHere() { try { const f = await here(); tm.position(f); waypointDialog({ lat: f.lat, lng: f.lng, t: Date.now() }); } catch (e) { fail(e); } }

function startTrim() {
  const k = S.cur, n = k.track.segs.flat().length; let a = 0, b = n - 1; if (n < 3) return toast('This recording is too short to trim.');
  setMode('trim'); const info = h('div.barstats');
  const upd = () => { S.trim = [a, b]; drawMap(); info.replaceChildren(h('b', fmt.dist(trackLength(cut(k.track.segs, a, b)))), h('span', 'The yellow part is kept.')); };
  const rng = (v, f) => h('input', { type: 'range', min: 0, max: n - 1, value: String(v), oninput: e => { f(+e.target.value, e.target); upd(); } });
  const s = rng(0, (v, el) => { a = Math.min(v, b - 1); el.value = a; }), e = rng(n - 1, (v, el) => { b = Math.max(v, a + 1); el.value = b; });
  bar.replaceChildren(info, field('Start', s), field('End', e), h('div.row.end', btn('btn', null, 'Cancel', () => { S.trim = null; setMode(null); drawMap(); }), btn('btn.primary', 'scissors', 'Trim', async () => {
    S.trim = null; setMode(null); const old = k.track.segs; k.track.segs = cut(old, a, b).filter(g => g.length > 1); k.trackProfile = null; await save(k); drawMap(); renderPanel(); fillProfiles(k);
    toast('Recording trimmed.', { label: 'Undo', fn: async () => { k.track = { ...(k.track || { source: 'gps' }), segs: old }; k.trackProfile = null; await save(k); if (S.cur === k) { drawMap(); renderPanel(); } fillProfiles(k); } });
  }))); upd();
}
function cut(segs, a, b) { let i = 0; return segs.map(s => s.filter(() => { const j = i++; return j >= a && j <= b; })); }

// ---------- places and photos ----------
async function waypointDialog(w) {
  const k = S.cur, isNew = !w.id, d = { type: 'other', name: '', note: '', water: '', ele: null, t: null, ...w, id: w.id || uid() };
  let files = [];
  const r = await dialog(isNew ? 'Add a place' : 'Edit place', close => {
    const water = field('Water when you saw it', h('select', { onchange: e => { d.water = e.target.value; } }, Object.entries(WATER).map(([v, t]) => h('option', { value: v, selected: v === d.water }, t)))); water.hidden = d.type !== 'water';
    const types = h('div.types', Object.entries(TYPES).map(([id, [n, i]]) => h('button.btn' + (id === d.type ? '.on' : ''), { type: 'button', 'aria-pressed': String(id === d.type), onclick: e => { d.type = id; for (const b of types.children) { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); } water.hidden = id !== 'water'; } }, ic(i, 19), h('span', n))));
    const fi = h('input', { type: 'file', accept: 'image/*', multiple: true, onchange: e => { files = [...e.target.files]; } }), mine = S.photos.filter(p => p.waypointId === d.id);
    return [types, field('Name', h('input', { type: 'text', value: d.name, maxlength: 200, placeholder: 'Optional', oninput: e => { d.name = e.target.value; } })), water, field('Notes', h('textarea', { value: d.note, oninput: e => { d.note = e.target.value; } })), field('Photos', fi),
      mine.length > 0 && h('div.grid', mine.map(p => h('button', { type: 'button', onclick: () => { close('save'); setTimeout(() => photoDialog(p), 100); }, 'aria-label': p.caption || 'Open photo' }, h('img', { src: p.url, alt: '' })))),
      h('small', `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}${d.ele != null ? `, ${fmt.ele(d.ele)}` : ''}`),
      h('div.row', !isNew && btn('link.red', 'trash-2', 'Delete', () => close('del')), !isNew && btn('link', 'map-pin', 'Move', () => close('move')), h('span.grow'), btn('btn.primary', null, 'Save', () => close('save')))].filter(Boolean);
  });
  if (!r) return drawMap();
  const i = k.waypoints.findIndex(x => x.id === d.id);
  if (r === 'del') { k.waypoints.splice(i, 1); for (const p of S.photos) if (p.waypointId === d.id) await putPhoto({ ...p, waypointId: null }); }
  else { if (d.type !== 'water') d.water = ''; if (i < 0) k.waypoints.push(d); else k.waypoints[i] = d; }
  await save(k); if (files.length) await addPhotos(files, d); await refreshPhotos(k); fillProfiles(k);
  if (r === 'move') place('Tap the new position.', async p => { d.lat = p[0]; d.lng = p[1]; d.ele = null; for (const q of S.photos) if (q.waypointId === d.id) await putPhoto({ ...q, lat: p[0], lng: p[1] }); await save(k); await refreshPhotos(k); fillProfiles(k); });
}
const putPhoto = p => { const { url, ...r } = p; return photoDB.put(r); };
async function refreshPhotos(k) { if (S.cur !== k) return; await loadPhotos(k); drawMap(); if (R.state !== 'off' && R.seg?.length) tm.extendLive(R.seg); if (S.mode !== 'draw') renderPanel(); }

function pickPhotos(at) { const i = $('#photoInput'); i.value = ''; i.onchange = async () => { const k = S.cur, f = [...i.files]; if (f.length) { await addPhotos(f, null, at); await refreshPhotos(k); } }; i.click(); }
async function addPhotos(files, wp, at) {
  const k = S.cur; let placed = 0, bad = 0, n = 0; toast(`Adding ${files.length === 1 ? 'photo' : files.length + ' photos'}…`);
  for (const f of files) {
    try {
      const ex = readExif(await f.slice(0, 262144).arrayBuffer()), bmp = await createImageBitmap(f), s = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
      const c = h('canvas', { width: Math.round(bmp.width * s), height: Math.round(bmp.height * s) }); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .84)); if (!blob) throw new Error('encode');
      const t = ex.time || f.lastModified || Date.now(), byTime = ex.time && k.track ? positionAtTime(k.track.segs, t) : null;
      const pos = wp ? [wp.lat, wp.lng] : ex.lat != null ? [ex.lat, ex.lng] : at ? [at.lat, at.lng] : byTime;
      await photoDB.put({ id: uid(), hikeId: k.id, waypointId: wp?.id || null, caption: '', lat: pos?.[0] ?? null, lng: pos?.[1] ?? null, t, blob }); n++; if (pos) placed++;
    } catch (e) { console.warn(e); bad++; }
  }
  toast(bad ? `${n} added. ${bad} could not be read (try JPEG or PNG).` : wp || placed === n ? `${n === 1 ? 'Photo' : n + ' photos'} added to the map.` : `${n} added, ${placed} placed on the map. Open the others to place them by hand.`);
}
async function photoDialog(p) {
  const k = S.cur, ro = S.shared; let cap = p.caption;
  const r = await dialog('Photo', close => [h('img', { src: p.url, alt: p.caption || 'Photo from the hike' }), field('Caption', h('input', { type: 'text', value: cap, maxlength: 2000, readOnly: ro, oninput: e => { cap = e.target.value; } })),
    h('div.row', btn('link.red', 'trash-2', 'Delete', () => close('del')), btn('link', 'map-pin', p.lat == null ? 'Place on map' : 'Move', () => close('move')), h('span.grow'), btn('btn.primary', null, 'Save', () => close('save')))], { wide: true });
  if (r === 'del') { if (!await confirmBox('Delete this photo?', 'The copy in this journal is removed. The original in your photo library stays.', 'Delete photo')) return; await photoDB.del(p.id); }
  else if (r || cap !== p.caption) await putPhoto({ ...p, caption: cap });
  await refreshPhotos(k);
  if (r === 'move') place('Tap where this photo was taken.', async q => { await putPhoto({ ...p, caption: cap, waypointId: null, lat: q[0], lng: q[1] }); await refreshPhotos(k); });
}

// ---------- recording ----------
let H = {}, guide = null, follow = true, off = false;
const R = new Recorder({
  onPoint: seg => tm.extendLive(seg),
  onFix: f => { tm.position(f, follow && !S.mode); H.gps.textContent = `GPS accuracy ${fmt.short(f.acc).replace(/^0 /, '10 ')}${f.acc > 50 ? ' (too weak to record)' : ''}`; updateHud(f); },
  onError: (m, hard) => { if (H.gps) H.gps.textContent = m; if (hard) { R.pause(); drawHud(); toast(m); } },
});
tm.map.on('dragstart', () => { follow = false; if (H.center) H.center.hidden = R.state === 'off'; });
async function startRecording(k, resume) {
  if (R.state !== 'off') return toast('A recording is already running.');
  if (!window.isSecureContext && !resume) return toast('GPS works only when the app is opened over https.');
  if (!resume) { k.date = today(); k.track = null; }
  const line = hasRoute(k) ? routeLine(k.route) : null; guide = line && { line, cum: cumulative(line), along: 0 }; follow = true; off = false; S.prefer = 'track';
  await R.start(k, resume); navigator.storage?.persist?.(); setMode(null); drawMap(); drawHud(); renderPanel(); if (!resume && tm.map.getZoom() < 15) tm.map.setZoom(15);
}
function drawHud() {
  const cell = (k, n) => h('div', h('dt', n), H[k] = h('dd', '–')), on = R.state === 'on';
  H = {}; H.warn = h('div.warn', { hidden: true }); H.gps = h('span', 'Waiting for GPS…'); H.center = btn('link', 'locate-fixed', 'Recenter', () => { follow = true; H.center.hidden = true; if (R.fix) tm.map.panTo([R.fix.lat, R.fix.lng]); }, { hidden: follow });
  const det = btn('link', 'file-text', 'Details', () => { document.body.classList.add('peekin'); content.prepend(btn('btn.primary.wide', 'navigation', 'Back to recording', () => { document.body.classList.remove('peekin'); renderPanel(); })); size('full'); }); det.hidden = !phone();
  hud.replaceChildren(H.warn, h('dl', cell('time', 'Time'), cell('dist', 'Distance'), cell('ele', 'Elevation'), cell('togo', guide ? 'To go' : 'Pace')), h('div.gps', H.gps, h('div.row', H.center, det)),
    h('div.acts', on ? act('pause', 'Pause', () => { R.pause(); drawHud(); }) : act('play', 'Resume', () => { R.resume(); drawHud(); }), act('map-pin', 'Mark place', markHere), act('camera', 'Photo', () => pickPhotos(R.fix)), act('square', 'Finish', finish)));
  if (!on) { H.warn.hidden = false; H.warn.textContent = 'Recording is paused.'; }
  hud.hidden = !!S.mode; updateHud(R.fix);
}
async function updateHud(f) {
  if (R.state === 'off' || !H.time) return; H.time.textContent = clock(R.elapsed()); H.dist.textContent = fmt.dist(R.total);
  if (guide && f) {
    const n = nearest([f.lat, f.lng], guide.line, guide.cum, guide.along), far = n.dist > 50 + Math.min(f.acc, 50); if (!far) guide.along = n.along;
    H.togo.textContent = far ? '–' : fmt.dist(guide.cum.at(-1) - n.along);
    if (R.state === 'on') { H.warn.hidden = !far; H.warn.textContent = `Off the planned route by ${fmt.short(n.dist)}.`; if (far && !off) navigator.vibrate?.([300, 150, 300]); off = far; }
  } else if (!guide) H.togo.textContent = fmt.pace(R.total, R.elapsed());
  if (f) { const e = await elevationAt(f.lat, f.lng).catch(() => f.alt); if (H.ele && e != null) H.ele.textContent = fmt.ele(e); }
}
setInterval(() => { if (R.state === 'on' && H.time) H.time.textContent = clock(R.elapsed()); }, 1000);
async function finish() {
  if (!await confirmBox('Finish this hike?', 'Recording stops and the hike is saved.', 'Finish', false)) return;
  const k = await R.stop(); guide = null; H = {}; tm.position(null); document.body.classList.remove('peekin'); setMode(null); S.cur = k; drawMap(); S.tab = 'overview'; renderPanel(true); if (phone()) size('half'); fitHike(); fillProfiles(k);
  toast(k.track ? 'Hike saved. Add notes in the Journal tab.' : 'No GPS points were recorded.');
}

// ---------- import, share, backup ----------
function pickFile(accept, fn) { const i = $('#fileInput'); i.accept = accept; i.value = ''; i.onchange = () => i.files[0] && Promise.resolve(fn(i.files[0])).catch(fail); i.click(); }
function importGPX() {
  pickFile('.gpx,application/gpx+xml,application/xml,text/xml', async f => {
    const g = readGPX(await f.text()), rec = g.tracks.filter(t => t.recorded), plan = g.tracks.filter(t => !t.recorded), made = [];
    if (!g.tracks.length && !g.waypoints.length) throw new Error('This GPX file has no tracks, routes or waypoints.');
    const mk = (name, r, p) => { const t0 = r?.segs[0][0][3]; made.push(newHike({ name: name || f.name.replace(/\.gpx$/i, ''), date: t0 ? today(new Date(t0)) : today(), track: r ? { segs: r.segs, source: 'import' } : null, route: p ? routeFromLine(p.segs.flat()) : { pts: [], legs: [] } })); };
    if (rec.length <= 1 && plan.length <= 1) mk(g.name, rec[0], plan[0]); else { rec.forEach(t => mk(t.name, t)); plan.forEach(t => mk(t.name, null, t)); }
    made[0].waypoints = g.waypoints.map(w => ({ id: uid(), water: '', ...w, type: Object.keys(TYPES).find(t => w.type.toLowerCase().includes(t)) || 'other' }));
    for (const k of made) { const c = cleanHike(k); S.list.unshift(c); await save(c); }
    await openHike(S.list[0]); toast(made.length > 1 ? `Imported ${made.length} hikes.` : 'Imported.');
  });
}
function shareDialog() {
  const k = S.cur, o = { photos: true, journal: true, times: true, trim: false };
  if (!hikeLength(k) && !k.waypoints.length) return toast('Add a route or a place before sharing.');
  dialog('Share this hike', () => {
    const out = h('div.stack'), chk = (f, t) => h('label.check', h('input', { type: 'checkbox', checked: o[f], onchange: e => { o[f] = e.target.checked; out.replaceChildren(); } }), h('span', t));
    const get = () => { const r = forSharing(k, { ...o, trim: o.trim ? 300 : 0 }); return { ...r, pics: o.photos ? S.photos.filter(p => p.lat == null || r.keep(p.lat, p.lng)).map(p => ({ ...p, waypointId: r.hike.waypoints.some(w => w.id === p.waypointId) ? p.waypointId : null })) : [] }; };
    const offer = (blob, name, type) => { const file = new File([blob], name, { type }), can = navigator.canShare?.({ files: [file] });
      out.replaceChildren(h('div.row', can && btn('btn.primary', 'share-2', 'Send', () => navigator.share({ files: [file], title: nameOf(k) }).catch(e => { if (e.name !== 'AbortError') fail(new Error('Sharing failed. Use Save file instead.')); })), btn('btn', 'download', 'Save file', () => download(blob, name)), type === 'text/html' && h('a.link', { href: URL.createObjectURL(blob), target: '_blank', rel: 'noopener' }, 'Open to view or print')), h('small', `${name}, ${(blob.size / 1048576).toFixed(1)} MB`)); };
    const make = fn => async e => { const b = e.currentTarget; b.disabled = true; out.replaceChildren(h('p', 'Preparing…')); try { await fn(); } catch (x) { out.replaceChildren(); fail(x); } b.disabled = false; };
    const report = make(async () => { const { hike, pics } = get(), { buildReport } = await import('./report.js'); let prof = hasTrack(hike) ? hike.trackProfile : hike.routeProfile; if (!prof && hikeLength(hike)) prof = hasTrack(hike) ? trackProfile(hike.track.segs, '') : await groundProfile(routeLine(hike.route)).catch(() => null);
      offer(new Blob([await buildReport(hike, pics, { fmt, layer: prefs.layer, kmh: prefs.kmh, profile: prof })], { type: 'text/html' }), fileName(k.name, 'html'), 'text/html'); });
    const gpx = make(async () => { const { hike } = get(); offer(new Blob([writeGPX({ name: nameOf(hike), desc: hike.journal.notes, waypoints: hike.waypoints, planned: hasRoute(hike) ? routeLine(hike.route) : null, segs: hike.track?.segs, times: o.times })], { type: 'application/gpx+xml' }), fileName(k.name, 'gpx'), 'application/gpx+xml'); });
    const link = make(async () => { const url = location.origin + location.pathname + '#hike=' + await packLink(get().hike), inp = h('input.input', { readOnly: true, value: url, 'aria-label': 'Share link', onfocus: e => e.target.select() });
      out.replaceChildren(inp, h('div.row', navigator.share && btn('btn.primary', 'share-2', 'Send', () => navigator.share({ title: nameOf(k), url }).catch(() => {})), btn('btn', null, 'Copy link', async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { inp.select(); } })), h('small', url.length > 8000 ? 'This link is long, and some message apps may cut it off. The trip report file is safer.' : 'The map, places and notes are inside the link itself. Photos are not.')); });
    return [h('div.stack', btn('btn.primary.wide', 'book-open', 'Trip report with map and photos', report), h('small', 'One file that opens in any browser. No app or account needed.'), h('div.start', location.protocol.startsWith('http') && btn('btn', 'link', 'Link to the interactive map', link), btn('btn', 'route', 'GPX for other apps', gpx))), out,
      h('div', chk('photos', 'Include photos'), chk('journal', 'Include notes and names'), chk('times', 'Include date and times'), chk('trim', `Hide the first and last ${fmt.mi ? '1,000 ft' : '300 m'}`))];
  });
}
function settingsDialog() {
  dialog('Settings', close => {
    const sel = (v, opts, fn) => h('select', { onchange: e => fn(e.target.value) }, opts.map(([x, t]) => h('option', { value: x, selected: String(x) === String(v) }, t)));
    const set = async (k, v) => { prefs[k] = v; fmt = makeFmt(prefs.units); await kv.set('prefs', prefs); drawMap(); renderPanel(); };
    return [field('Units', sel(prefs.units, [['mi', 'Miles and feet'], ['km', 'Kilometers and meters']], v => set('units', v))), field('Walking speed on flat ground', sel(prefs.kmh, [[3, 'Relaxed: 1.9 mph (3 km/h)'], [4, 'Steady: 2.5 mph (4 km/h)'], [5, 'Brisk: 3.1 mph (5 km/h)']], v => set('kmh', +v)), 'Used for time estimates. Climb is added on top.'),
      h('h3', 'Backup'), h('p', 'Your hikes are stored only in this browser. Save a backup after each trip, and use it to move to another device.'),
      h('div.row', btn('btn.primary', 'download', 'Save backup', async () => { try { download(await exportBackup(), `trail-journal-${today()}.backup`); } catch (e) { fail(e); } }), btn('btn', 'upload', 'Restore backup', () => pickFile('', async f => { const n = await importBackup(f, cleanHike); S.list = await hikes.all(); close(); await closeHike(); toast(`Restored ${n} ${n === 1 ? 'hike' : 'hikes'}.`); }))),
      h('small', 'Trail data and maps come from public sources and can be wrong or out of date. Carry a second way to navigate.')];
  });
}

// ---------- offline maps (US topo only: other providers do not allow bulk downloads) ----------
async function savePack(k, b) {
  const line = mainLine(k), mid = line[line.length >> 1]; if (layerFor('usgs', ...mid) !== 'usgs') return toast('Bulk saving works only with US topo maps. Elsewhere, pan along the route at the zoom you need and those tiles are kept.');
  const tiles = corridorTiles(line, [10, 11, 12, 13, 14, 15, 16]); if (tiles.length > 3000) return toast('This route is too long to save in one go. Split it into day hikes.');
  b.disabled = true; const c = await caches.open('offline-1'), urls = tiles.map(([z, x, y]) => tileURL('usgs', z, x, y)); let i = 0, ok = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < urls.length) { const u = urls[i++]; try { if (await c.match(u)) ok++; else { const r = await fetch(u); if (r.ok) { await c.put(u, r); ok++; } } } catch { /* counted below */ } b.lastChild.textContent = `Saving ${Math.round(i / urls.length * 100)}%`; } }));
  S.packs[k.id] = urls; await kv.set('packs', S.packs); navigator.storage?.persist?.(); renderPanel(); toast(ok === urls.length ? 'Offline map saved.' : `${ok} of ${urls.length} tiles saved. Tap Update to get the rest.`);
}
async function dropPack(id) { const mine = S.packs?.[id]; if (!mine) return; delete S.packs[id]; const keep = new Set(Object.values(S.packs).flat()), c = await caches.open('offline-1'); await Promise.all(mine.filter(u => !keep.has(u)).map(u => c.delete(u))); await kv.set('packs', S.packs); }

// ---------- map tools and search ----------
$('#search button').append(ic('search'));
$('#search').addEventListener('submit', async e => {
  e.preventDefault(); const q = $('#q').value.trim(), box = $('#results'); if (!q) return; $('#q').blur();
  const m = q.match(/^(-?\d+(?:\.\d+)?)[°\s,]+(-?\d+(?:\.\d+)?)°?$/); if (m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180) { box.hidden = true; return tm.map.setView([+m[1], +m[2]], 15); }
  box.hidden = false; box.replaceChildren(h('p', 'Searching…'));
  // Prefer results near the map view. The area is never smaller than about 60 miles across: the service rejects an empty box.
  const v = tm.map.getBounds(), c = v.getCenter().wrap(), dy = Math.max(.5, (v.getNorth() - v.getSouth()) / 2), dx = Math.max(.5, (v.getEast() - v.getWest()) / 2);
  const view = [Math.max(-180, c.lng - dx), Math.min(90, c.lat + dy), Math.min(180, c.lng + dx), Math.max(-90, c.lat - dy)].map(x => x.toFixed(1)).join(',');
  const ask = extra => fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=' + encodeURIComponent(q) + extra, { signal: AbortSignal.timeout(15000) });
  let r;
  try { r = await ask('&viewbox=' + view); if (r.status === 400) r = await ask(''); } catch { return box.replaceChildren(h('p', 'Search is not reachable. Check your connection, or enter coordinates.')); }
  if (!r.ok) return box.replaceChildren(h('p', `The search service refused the request (code ${r.status}). Wait a minute and try again, or enter coordinates.`));
  const a = await r.json();
  box.replaceChildren(...(a.length ? a.map(p => h('button', { type: 'button', onclick: () => { box.hidden = true; const b = p.boundingbox?.map(Number); b ? tm.map.fitBounds([[b[0], b[2]], [b[1], b[3]]], { maxZoom: 15 }) : tm.map.setView([+p.lat, +p.lon], 15); } }, p.display_name)) : [h('p', 'Nothing found. Try the town or the park name.')]));
});
$('#tools').append(
  btn('', 'layers', null, () => dialog('Map', close => Object.entries(LAYERS).filter(([, l]) => !l.web || location.protocol.startsWith('http')).map(([id, l]) => h('button.btn.wide' + (id === tm.layerId ? '.on' : ''), { type: 'button', onclick: () => { prefs.layer = id; kv.set('prefs', prefs); tm.errs = 0; tm.setLayer(id); autoLayer(); close(); } }, h('span', h('b', l.name), h('br'), h('small', l.note))))), { 'aria-label': 'Choose map' }),
  btn('', 'locate-fixed', null, async () => { try { const f = await here(); tm.position(f); tm.map.setView([f.lat, f.lng], Math.max(15, tm.map.getZoom())); } catch (e) { fail(e); } }, { 'aria-label': 'Show my position' }),
  btn('', 'route', null, () => { if (!S.cur || !fitHike()) toast('Open a hike first.'); }, { 'aria-label': 'Fit the hike on screen' }));
addEventListener('keydown', e => { if (S.mode === 'draw' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? ed.redo() : ed.undo(); } if (e.key === 'Escape' && S.mode === 'place' && !document.querySelector('dialog')) { endPlace(); drawMap(); } });
addEventListener('pagehide', () => { if (S.cur) save(S.cur); });

// Keeps the map credit and scale above whatever bar is open on a phone.
{ const dock = new ResizeObserver(() => document.documentElement.style.setProperty('--dock', `${Math.max(bar.offsetHeight, hud.offsetHeight) + 14}px`)); dock.observe(bar); dock.observe(hud); }

// ---------- start ----------
async function openShared() {
  const m = location.hash.match(/^#hike=([\w-]+)$/); if (!m) return false; history.replaceState(null, '', location.pathname);
  try { const k = await unpackLink(m[1]); S.cur = k; S.shared = true; S.tab = 'overview'; S.prefer = null; await loadPhotos(null); drawMap(); renderPanel(true); fitHike(); fillProfiles(k); return true; } catch (e) { console.warn(e); toast('That share link is incomplete or damaged. Ask for it again.'); return false; }
}
addEventListener('hashchange', () => { if (R.state === 'off' && !S.mode) openShared(); });
(async () => {
  try { const v = JSON.parse(localStorage.view); if (v.every(Number.isFinite)) tm.map.setView([v[0], v[1]], v[2], { animate: false }); } catch { /* first run: Arizona */ }
  try { Object.assign(prefs, await kv.get('prefs')); S.packs = await kv.get('packs') || {}; S.list = await hikes.all(); } catch (e) { console.error(e); toast('This browser is blocking storage, so hikes will not be saved. Private windows often do this.'); }
  fmt = makeFmt(prefs.units); S.list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created); tm.setLayer(LAYERS[prefs.layer] ? prefs.layer : 'usgs'); size('half');
  if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { if (R.state === 'off') toast('A new version is ready.', { label: 'Reload', fn: () => location.reload() }); });
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').then(() => { S.sw = true; }, e => console.warn(e));
  if (await openShared()) return; renderPanel(true);
  const id = await kv.get('live').catch(() => null), k = id && S.list.find(x => x.id === id); if (k?.track) resumeLive(k);
})();
async function resumeLive(k) { await openHike(k); await startRecording(k, true); toast('Your recording was interrupted. Tap Resume to carry on, or Finish to save it.'); }
