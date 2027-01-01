// Builds a tiny JPEG header with EXIF position and time.
export function makeExifJpeg(lat, lng) { // little-endian TIFF: IFD0 -> GPS IFD + Exif IFD
  const b = new ArrayBuffer(300), v = new DataView(b), T = 12;
  v.setUint16(0, 0xFFD8); v.setUint16(2, 0xFFE1); v.setUint16(4, 280); v.setUint32(6, 0x45786966);
  v.setUint16(T, 0x4949); v.setUint16(T + 2, 42, true); v.setUint32(T + 4, 8, true);
  const ent = (o, tag, type, n, val) => { v.setUint16(T + o, tag, true); v.setUint16(T + o + 2, type, true); v.setUint32(T + o + 4, n, true); typeof val === 'string' ? v.setUint8(T + o + 8, val.charCodeAt(0)) : v.setUint32(T + o + 8, val, true); };
  v.setUint16(T + 8, 2, true); ent(10, 0x8769, 4, 1, 40); ent(22, 0x8825, 4, 1, 60);
  v.setUint16(T + 40, 1, true); ent(42, 0x9003, 2, 20, 180);
  v.setUint16(T + 60, 4, true); ent(62, 1, 2, 2, lat < 0 ? 'S' : 'N'); ent(74, 2, 5, 3, 120); ent(86, 3, 2, 2, lng < 0 ? 'W' : 'E'); ent(98, 4, 5, 3, 144);
  const dms = (o, x) => { x = Math.abs(x); const d = Math.floor(x), m = Math.floor((x - d) * 60), s = Math.round(((x - d) * 60 - m) * 6000); [d, 1, m, 1, s, 100].forEach((n, i) => v.setUint32(T + o + i * 4, n, true)); };
  dms(120, lat); dms(144, lng);
  [...'2026:03:14 09:30:00'].forEach((c, i) => v.setUint8(T + 180 + i, c.charCodeAt(0)));
  return b;
}
