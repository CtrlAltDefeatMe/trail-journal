// Offline support. The app itself is cached on install; map and elevation tiles are kept as you view them.
// Change VERSION on every release so installed copies update.
const VERSION = 'app-1', TILES = 'tiles-1', OFFLINE = 'offline-1', MAX_TILES = 4000;
const SHELL = ['./', 'app.css', 'manifest.webmanifest', 'fonts/national-park.woff2', 'icons/icon-192.png', 'icons/icon-180.png', 'icons/icon-512.png', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/leaflet-src.esm.js',
  ...['main', 'ui', 'icons', 'geo', 'exif', 'gpx', 'store', 'model', 'elevation', 'router', 'map', 'profile', 'record', 'report'].map(n => `js/${n}.js`)];
const isTile = u => ['basemap.nationalmap.gov', 'a.tile.opentopomap.org', 'tile.openstreetmap.org'].includes(u.hostname) || u.pathname.startsWith('/elevation-tiles-prod/');
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (![VERSION, TILES, OFFLINE].includes(k)) await caches.delete(k); await self.clients.claim(); })()));
let puts = 0;
async function tile(req) {
  const saved = await (await caches.open(OFFLINE)).match(req.url); if (saved) return saved;
  const c = await caches.open(TILES), hit = await c.match(req.url); if (hit) return hit;
  const r = await fetch(req);
  if (r.ok && r.type === 'cors') { c.put(req.url, r.clone()).catch(() => {}); if (++puts % 200 === 0) c.keys().then(k => Promise.all(k.slice(0, Math.max(0, k.length - MAX_TILES)).map(x => c.delete(x)))); }
  return r;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  if (isTile(u)) e.respondWith(tile(e.request));
  else if (u.origin === location.origin) e.respondWith(caches.open(VERSION).then(c => c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
