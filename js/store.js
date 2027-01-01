// IndexedDB storage: hikes, photos (blobs) and small key/value settings. Nothing leaves the device.
let dbp;
const open = () => dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open('trail-journal', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('hikes', { keyPath: 'id' });
    r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('hikeId', 'hikeId');
    r.result.createObjectStore('kv');
  };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(stores, mode); let out;
    const r = fn(tx); if (r) r.onsuccess = () => { out = r.result; };
    tx.oncomplete = () => res(out); tx.onerror = tx.onabort = () => rej(tx.error || new Error('Storage failed'));
  });
}
const S = (n, mode, fn) => run([n], mode, tx => fn(tx.objectStore(n)));
export const uid = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

export const hikes = { all: () => S('hikes', 'readonly', s => s.getAll()), put: h => S('hikes', 'readwrite', s => { s.put(h); }) };
export const removeHike = id => run(['hikes', 'photos'], 'readwrite', tx => {
  tx.objectStore('hikes').delete(id);
  const c = tx.objectStore('photos').index('hikeId').openKeyCursor(IDBKeyRange.only(id));
  c.onsuccess = () => { if (c.result) { tx.objectStore('photos').delete(c.result.primaryKey); c.result.continue(); } };
});
export const photos = {
  of: id => S('photos', 'readonly', s => s.index('hikeId').getAll(id)),
  put: p => S('photos', 'readwrite', s => { s.put(p); }),
  del: id => S('photos', 'readwrite', s => { s.delete(id); }),
};
export const kv = { get: k => S('kv', 'readonly', s => s.get(k)), set: (k, v) => S('kv', 'readwrite', s => { v === undefined ? s.delete(k) : s.put(v, k); }) };

// ---- backup: one JSON record per line, so a large library never has to fit in one string ----
export const toDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
export async function exportBackup() {
  const parts = [JSON.stringify({ kind: 'trail-journal-backup', version: 1, exported: new Date().toISOString() }) + '\n'];
  for (const h of await hikes.all()) {
    parts.push(JSON.stringify({ hike: h }) + '\n');
    for (const p of await photos.of(h.id)) parts.push(new Blob([JSON.stringify({ photo: { ...p, blob: await toDataURL(p.blob) } }) + '\n']));
  }
  return new Blob(parts, { type: 'application/x-ndjson' });
}
export async function importBackup(file, clean) {
  const rd = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let buf = '', n = 0, head = false; const ids = new Set();
  const line = async s => {
    if (!s.trim()) return;
    const r = JSON.parse(s);
    if (!head) { if (r.kind !== 'trail-journal-backup') throw new Error('This is not a Trail Journal backup.'); head = true; return; }
    if (r.hike) { const h = clean(r.hike); ids.add(h.id); await hikes.put(h); n++; }
    else if (r.photo && ids.has(r.photo.hikeId) && /^data:image\/(jpeg|png|webp);base64,/.test(r.photo.blob)) {
      const [m, b64] = r.photo.blob.split(','), raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const q = r.photo, f = (v, m) => typeof v === 'number' && Math.abs(v) <= m ? v : null, lat = f(q.lat, 90), lng = f(q.lng, 180);
      await photos.put({ id: String(q.id), hikeId: q.hikeId, waypointId: q.waypointId ? String(q.waypointId) : null, caption: String(q.caption ?? '').slice(0, 2000), lat: lng === null ? null : lat, lng: lat === null ? null : lng, t: f(q.t, 1e15), blob: new Blob([raw], { type: m.slice(5, -7) }) });
    }
  };
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    const bits = (buf + value).split('\n'); buf = bits.pop();
    for (const b of bits) await line(b);
  }
  await line(buf);
  if (!head) throw new Error('This file is empty.');
  return n;
}
