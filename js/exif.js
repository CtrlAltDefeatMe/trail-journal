// Minimal JPEG EXIF reader: GPS position and capture time only. Returns {} for anything it cannot read.
export function readExif(buf) {
  const out = {};
  try {
    const v = new DataView(buf);
    if (v.getUint16(0) !== 0xFFD8) return out;
    let p = 2;
    while (p + 4 < v.byteLength) {
      const m = v.getUint16(p), len = v.getUint16(p + 2);
      if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) break;
      if (m === 0xFFE1 && v.getUint32(p + 4) === 0x45786966) { tiff(v, p + 10, out); break; }
      p += 2 + len;
    }
  } catch { /* damaged metadata: treat as absent */ }
  return out;
}
function tiff(v, base, out) {
  const le = v.getUint16(base) === 0x4949;
  const u16 = o => v.getUint16(base + o, le), u32 = o => v.getUint32(base + o, le);
  const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 };
  const ifd = o => {
    const tags = {};
    for (let i = 0, n = u16(o); i < n; i++) {
      const e = o + 2 + i * 12, type = u16(e + 2), count = u32(e + 4), at = (size[type] || 1) * count > 4 ? u32(e + 8) : e + 8;
      tags[u16(e)] = { type, count, at };
    }
    return tags;
  };
  const text = t => { let s = ''; for (let i = 0; i < t.count - 1; i++) s += String.fromCharCode(v.getUint8(base + t.at + i)); return s; };
  const rats = t => Array.from({ length: t.count }, (_, i) => u32(t.at + i * 8) / u32(t.at + i * 8 + 4));
  const root = ifd(u32(4));
  if (root[0x8769]) {
    const ex = ifd(u32(root[0x8769].at));
    if (ex[0x9003]) {
      const m = text(ex[0x9003]).match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/), off = ex[0x9011] && text(ex[0x9011]);
      if (m) { const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}${/^[+-]\d\d:\d\d$/.test(off) ? off : ''}`); if (t) out.time = t; }
    }
  }
  if (root[0x8825]) {
    const g = ifd(u32(root[0x8825].at));
    if (g[1] && g[2] && g[3] && g[4]) {
      const deg = (t, ref, neg) => { const [d, m, s] = rats(t); return (d + m / 60 + s / 3600) * (text({ ...ref, count: 2 })[0] === neg ? -1 : 1); };
      const lat = deg(g[2], g[1], 'S'), lng = deg(g[4], g[3], 'W');
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)) { out.lat = lat; out.lng = lng; }
    }
  }
}
