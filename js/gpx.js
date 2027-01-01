// GPX 1.1 reading and writing.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
const iso = t => Number.isFinite(t) ? `<time>${new Date(t).toISOString()}</time>` : '';
const ele = e => Number.isFinite(e) ? `<ele>${(+e).toFixed(1)}</ele>` : '';

export function writeGPX({ name, desc, waypoints = [], planned, segs, times = true }) {
  const pt = p => `<trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}">${ele(p[2])}${times ? iso(p[3]) : ''}</trkpt>`;
  const trk = (n, type, gs) => `<trk><name>${esc(n)}</name><type>${type}</type>${gs.map(g => `<trkseg>${g.map(pt).join('')}</trkseg>`).join('')}</trk>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Trail Journal" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${esc(name)}</name>${desc ? `<desc>${esc(desc)}</desc>` : ''}</metadata>
${waypoints.map(w => `<wpt lat="${w.lat.toFixed(6)}" lon="${w.lng.toFixed(6)}">${ele(w.ele)}${times ? iso(w.t) : ''}<name>${esc(w.name)}</name>${w.note ? `<desc>${esc(w.note)}</desc>` : ''}<type>${esc(w.type)}</type></wpt>`).join('\n')}
${planned?.length ? trk(segs?.length ? name + ' (planned)' : name, 'planned', [planned]) : ''}
${segs?.length ? trk(name, 'hiking', segs) : ''}
</gpx>`;
}

export function readGPX(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'gpx') throw new Error('This file is not valid GPX.');
  const kid = (n, k) => [...n.children].find(c => c.localName === k)?.textContent.trim() || '';
  const all = (n, k) => [...n.getElementsByTagNameNS('*', k)];
  const pos = n => {
    const lat = parseFloat(n.getAttribute('lat')), lng = parseFloat(n.getAttribute('lon'));
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
    const e = parseFloat(kid(n, 'ele')), t = Date.parse(kid(n, 'time'));
    return [lat, lng, Number.isFinite(e) ? e : null, Number.isFinite(t) ? t : null];
  };
  const tracks = [
    ...all(doc, 'trk').map(n => ({ name: kid(n, 'name'), type: kid(n, 'type'), segs: all(n, 'trkseg').map(s => all(s, 'trkpt').map(pos).filter(Boolean)).filter(s => s.length > 1) })),
    ...all(doc, 'rte').map(n => ({ name: kid(n, 'name'), type: 'planned', segs: [all(n, 'rtept').map(pos).filter(Boolean)].filter(s => s.length > 1) })),
  ].filter(t => t.segs.length);
  for (const t of tracks) t.recorded = t.type !== 'planned' && t.segs.every(s => s[0][3] && s.at(-1)[3] > s[0][3]);
  const waypoints = all(doc, 'wpt').map(n => { const p = pos(n); return p && { lat: p[0], lng: p[1], ele: p[2], t: p[3], name: kid(n, 'name'), note: kid(n, 'desc') || kid(n, 'cmt'), type: kid(n, 'type') || kid(n, 'sym') }; }).filter(Boolean);
  const meta = [...doc.documentElement.children].find(c => c.localName === 'metadata');
  return { name: (meta && kid(meta, 'name')) || tracks[0]?.name || '', tracks, waypoints };
}
