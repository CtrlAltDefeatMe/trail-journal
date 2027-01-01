// GPS recording. Points are saved to storage as they arrive, so a crash or a dead battery loses at most a few seconds.
import { acceptFix, dist } from './geo.js';
import { hikes, kv } from './store.js';

export class Recorder {
  constructor({ onFix, onPoint, onError }) { Object.assign(this, { onFix, onPoint, onError }); this.reset(); }
  reset() { this.hike = null; this.state = 'off'; this.total = 0; this.last = null; this.fix = null; }
  get seg() { return this.hike?.track.segs.at(-1); }
  async start(hike, resume) {
    this.reset(); this.hike = hike;
    if (!resume) { hike.track = { segs: [[]], source: 'gps', started: Date.now(), paused: 0 }; hike.trackProfile = null; }
    else { if (this.seg?.length) hike.track.segs.push([]); for (const s of hike.track.segs) for (let i = 1; i < s.length; i++) this.total += dist(s[i - 1], s[i]); }
    this.state = resume ? 'paused' : 'on'; this.pausedAt = resume ? (hike.track.segs.flat().at(-1)?.[3] ?? Date.now()) : null;
    await kv.set('live', hike.id); await this.save();
    this.watch(); this.wake();
    this.vis = () => { if (document.hidden) this.save(); else this.wake(); };
    document.addEventListener('visibilitychange', this.vis); addEventListener('pagehide', this.vis);
  }
  watch() {
    if (!navigator.geolocation) return this.onError('This browser has no GPS access.');
    this.id = navigator.geolocation.watchPosition(p => this.take(p), e => this.onError(e.code === 1 ? 'Location access is off. Allow it for this site in your browser settings, then tap Resume.' : 'Waiting for a GPS signal.', e.code === 1), { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 });
  }
  take(p) {
    const c = p.coords, f = this.fix = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, alt: c.altitude, t: Math.round(p.timestamp) };
    if (this.state === 'on') {
      const last = this.seg.at(-1);
      if (acceptFix(last, f) === 'ok') {
        if (last) this.total += dist(last, [f.lat, f.lng]);
        this.seg.push([+f.lat.toFixed(6), +f.lng.toFixed(6), f.alt == null ? null : Math.round(f.alt * 10) / 10, f.t]);
        this.onPoint(this.seg); if (!this.saved || Date.now() - this.saved > 8000) this.save();
      }
    }
    this.onFix(f);
  }
  async save() { if (!this.hike) return; this.saved = Date.now(); this.hike.updated = Date.now(); try { await hikes.put(this.hike); } catch { this.onError('Storage is full, so new points are not being saved. Free some space on this device.'); } }
  async wake() { try { if (this.state !== 'off') this.lock = await navigator.wakeLock?.request('screen'); } catch { /* low battery mode refuses this */ } }
  pause() { if (this.state !== 'on') return; this.state = 'paused'; this.pausedAt = Date.now(); this.save(); }
  resume() {
    if (this.state !== 'paused') return; this.hike.track.paused += Date.now() - this.pausedAt; this.state = 'on';
    if (this.seg.length) this.hike.track.segs.push([]);
    navigator.geolocation?.clearWatch(this.id); this.watch(); this.wake();
  }
  elapsed() { const t = this.hike?.track; return t ? ((this.state === 'paused' ? this.pausedAt : Date.now()) - t.started - t.paused) / 1000 : 0; }
  async stop() {
    navigator.geolocation?.clearWatch(this.id); this.lock?.release?.().catch(() => {});
    document.removeEventListener('visibilitychange', this.vis); removeEventListener('pagehide', this.vis);
    const h = this.hike; h.track.segs = h.track.segs.filter(s => s.length > 1);
    if (!h.track.segs.length) h.track = null;
    await this.save(); await kv.set('live', undefined); this.reset(); return h;
  }
}
