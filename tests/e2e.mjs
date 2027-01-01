// Browser test of the main flows. Map, elevation, routing and search servers are simulated.
// Needs Playwright with Chromium. SHOTS=dir saves screenshots.
import { createRequire } from 'node:module'; import assert from 'node:assert/strict'; import zlib from 'node:zlib'; import fs from 'node:fs';
import { serve } from '../tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS, srv = await serve(+process.env.PORT || 8123), URL0 = `http://localhost:${srv.address().port}/`;
const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xEDB88320 : 0); } return ~c >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), b = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]); };
const png = f => { const raw = Buffer.alloc(256 * 769); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const c = f(x, y); raw.set(c, y * 769 + 1 + x * 3); } const h = Buffer.alloc(13); h.writeUInt32BE(256, 0); h.writeUInt32BE(256, 4); h[8] = 8; h[9] = 2; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); };
const elev = (gx, gy) => 1400 + 300 * Math.sin(gx / 90) * Math.cos(gy / 110);
const dem = (x, y) => png((i, j) => { const e = elev(x * 256 + i, y * 256 + j) + 32768; return [e >> 8, e & 255, Math.floor(e % 1 * 256)]; });
const ground = png((i, j) => (i % 64 === 0 || j % 64 === 0) ? [205, 190, 160] : [236, 229, 211]), demC = {}, cors = { 'access-control-allow-origin': '*' };
const net = { brouter: 'ok', down: false, tiles: 0 };
async function context(b, o = {}) {
  const c = await b.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['geolocation'], geolocation: { latitude: 34.8, longitude: -111.76, accuracy: 6 }, acceptDownloads: true, timezoneId: 'America/Phoenix', ...o });
  await c.route(u => !/^(localhost|)$/.test(u.hostname), r => {
    const u = new URL(r.request().url()); if (net.down) return r.abort();
    if (u.hostname === 's3.amazonaws.com') { const [, , , , x, y] = u.pathname.split('/'); const k = x + '/' + parseInt(y); demC[k] ??= dem(+x, parseInt(y)); return r.fulfill({ body: demC[k], contentType: 'image/png', headers: cors }); }
    if (u.hostname === 'brouter.de') {
      if (net.brouter === 'fail') return r.fulfill({ status: 400, body: 'from-position not mapped', headers: cors });
      const [a, z] = u.searchParams.get('lonlats').split('|').map(s => s.split(',').map(Number)), n = 24;
      return r.fulfill({ json: { features: [{ geometry: { coordinates: Array.from({ length: n + 1 }, (_, i) => [a[0] + (z[0] - a[0]) * i / n + .0006 * Math.sin(i * 1.1), a[1] + (z[1] - a[1]) * i / n + .0004 * Math.sin(i * .8), 1]) } }] }, headers: cors });
    }
    if (u.hostname.startsWith('nominatim')) { const [w, n, e, t] = (u.searchParams.get('viewbox') || '0,1,1,0').split(',').map(Number); net.search = w < e && t < n; if (!net.search) return r.fulfill({ status: 400, json: { error: { code: 400 } }, headers: cors }); }
    if (u.hostname.startsWith('nominatim')) return r.fulfill({ json: [{ display_name: '<b>Sedona</b>, Arizona', lat: '34.87', lon: '-111.76', boundingbox: ['34.82', '34.91', '-111.84', '-111.72'] }], headers: cors });
    if (/nationalmap|opentopomap|openstreetmap/.test(u.hostname)) { net.tiles++; return r.fulfill({ body: ground, contentType: 'image/png', headers: cors }); }
    return r.abort();
  });
  c.setDefaultTimeout(8000); return c;
}
const errs = [], page = async c => { const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); }); return p; };
const step = async (n, f) => { await f(); console.log('ok  ' + n); };
const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
const B = await chromium.launch(), C = await context(B), p = await page(C);
const btn = (q, n, exact = true) => q.getByRole('button', { name: n, exact }), hikesIn = q => q.evaluate(() => new Promise(r => { const o = indexedDB.open('trail-journal'); o.onsuccess = () => { const g = o.result.transaction('hikes').objectStore('hikes').getAll(); g.onsuccess = () => r(g.result); }; }));
const wait = ms => new Promise(r => setTimeout(r, ms));

try {
  await p.goto(URL0); let reportFile, link, backup;
  await step('opens on Arizona with USGS topo', async () => { await btn(p, 'Plan a route').waitFor(); assert.match(await p.locator('.leaflet-tile').first().getAttribute('src'), /USGSTopo/); await shot(p, '01-empty'); });
  await step('search shows results as text, and accepts coordinates', async () => {
    await p.fill('#q', 'Sedona'); await p.press('#q', 'Enter'); await p.getByText('<b>Sedona</b>, Arizona').click(); await p.fill('#q', '34.80, -111.76'); await p.press('#q', 'Enter'); await p.waitForFunction(() => JSON.parse(localStorage.view)[2] === 15);
  });
  await step('draws a snapped route with undo and redo', async () => {
    await btn(p, 'Plan a route').click(); await btn(p, 'Done').waitFor();
    for (const [x, y] of [[600, 650], [760, 480], [940, 420]]) { await p.mouse.click(x, y); await wait(350); }
    await p.waitForFunction(() => / up, /.test(document.querySelector('.barstats')?.textContent)); assert.equal(await p.locator('.vx').count(), 3);
    await btn(p, 'Undo').click(); assert.equal(await p.locator('.vx').count(), 2); await btn(p, 'Redo').click(); assert.equal(await p.locator('.vx').count(), 3);
    await shot(p, '02-draw');
  });
  await step('drag moves a point; midpoint adds one; popup deletes one', async () => {
    const box = await p.locator('.vx').nth(2).boundingBox(); await p.mouse.move(box.x + 16, box.y + 16); await p.mouse.down(); await p.mouse.move(1000, 330, { steps: 6 }); await p.mouse.up(); await wait(400);
    const nb = await p.locator('.vx').nth(2).boundingBox(); assert.ok(Math.abs(nb.y + 16 - 330) < 25, `moved to ${nb.y}`);
    await p.locator('.mid').first().click(); await wait(400); assert.equal(await p.locator('.vx').count(), 4);
    await p.locator('.vx').nth(1).click(); await btn(p, 'Delete point').click(); await wait(400); assert.equal(await p.locator('.vx').count(), 3);
  });
  await step('falls back to a straight leg when no trail is mapped', async () => {
    net.brouter = 'fail'; await p.mouse.click(1120, 300); await p.getByText('straight line', { exact: false }).waitFor(); net.brouter = 'ok'; assert.equal(await p.locator('.vx').count(), 4);
  });
  await step('finishes the route; stats and profile appear; saved', async () => {
    await btn(p, 'Done').click(); await p.fill('input.title', 'West Fork <script>x</script>'); await p.locator('.plot svg').waitFor(); await wait(600);
    const [k] = await hikesIn(p); assert.equal(k.name, 'West Fork <script>x</script>'); assert.ok(k.routeProfile.gain > 0); assert.equal(k.route.legs.length, 3);
    for (let i = 1; i < k.route.legs.length; i++) assert.deepEqual(k.route.legs[i].line[0], k.route.legs[i - 1].line.at(-1), 'legs join');
    await p.locator('.plot').hover(); await p.locator('.tip:visible').waitFor(); await shot(p, '03-overview');
  });
  await step('adds a water source and a photo with EXIF position', async () => {
    await p.getByRole('tab', { name: 'Places' }).click(); await btn(p, 'Add a place on the map').click(); await p.mouse.click(760, 480);
    await btn(p, 'Water').click(); await p.getByLabel('Name', { exact: true }).fill('Creek crossing'); await p.getByLabel('Water when you saw it').selectOption('flowing'); await shot(p, '04-place'); await btn(p, 'Save').click();
    await p.getByText('Flowing').waitFor();
    const jpg = Buffer.from(await p.evaluate(async () => { const c = document.createElement('canvas'); c.width = 900; c.height = 600; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 600); gr.addColorStop(0, '#7fb2dc'); gr.addColorStop(.5, '#e9b489'); gr.addColorStop(.51, '#a34a28'); gr.addColorStop(1, '#5c2a18'); g.fillStyle = gr; g.fillRect(0, 0, 900, 600); return [...new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg'))).arrayBuffer())]; }));
    const at = await p.evaluate(() => JSON.parse(localStorage.view)), { makeExifJpeg } = await import('./exif-sample.mjs'), ex = Buffer.from(makeExifJpeg(at[0], at[1])).subarray(2, 284);
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), btn(p, 'Add photos').click()]); await fc.setFiles([{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([jpg.subarray(0, 2), ex, jpg.subarray(2)]) }, { name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('nope') }]);
    await p.getByText('1 could not be read').waitFor(); await p.locator('.mk.ph').waitFor();
  });
  await step('journal saves', async () => {
    await p.getByRole('tab', { name: 'Journal' }).click(); await p.getByLabel('Notes', { exact: true }).fill('Cool canyon.\n\n<img src=x onerror=alert(1)>'); await btn(p, '4 out of 5').click(); await p.getByLabel('Difficulty').selectOption('Moderate'); await p.getByLabel('Hiked with').fill('Sam'); await wait(600);
    const [k] = await hikesIn(p); assert.equal(k.journal.rating, 4); assert.equal(k.journal.difficulty, 'Moderate'); await shot(p, '05-journal');
  });
  await step('saves the offline map', async () => { await p.getByRole('tab', { name: 'Overview' }).click(); await btn(p, 'Save offline map').click(); await p.getByText('Offline map saved (', { exact: false }).waitFor(); });

  await step('records a hike with pause, crash recovery and finish', async () => {
    const [k] = await hikesIn(p), line = k.route.legs.flatMap(l => l.line);
    await btn(p, 'Start recording').click(); await btn(p, 'Pause').waitFor();
    const walk = async (a, b) => { for (let i = a; i < b; i++) { const q = line[i % line.length]; await C.setGeolocation({ latitude: q[0], longitude: q[1], accuracy: 6 }); await wait(5600 / 8); } };
    await p.evaluate(() => { const o = Date.now, t0 = o(), W = Geolocation.prototype.watchPosition; Geolocation.prototype.watchPosition = function (ok, no, op) { return W.call(this, q => ok({ coords: q.coords, timestamp: t0 + (o() - t0) * 200 }), no, op); }; });
    await btn(p, 'Pause').click(); await btn(p, 'Resume').click(); await walk(1, 12); await shot(p, '06-record');
    assert.ok(parseFloat(await p.locator('#hud dd').nth(1).textContent()) > 0); assert.match(await p.locator('#hud dd').nth(3).textContent(), /\d mi/);
    await C.setGeolocation({ latitude: 34.83, longitude: -111.76, accuracy: 6 }); await p.getByText('Off the planned route', { exact: false }).waitFor();
    await btn(p, 'Pause').click(); await wait(300); await p.reload(); await p.getByText('Your recording was interrupted', { exact: false }).waitFor();
    const before = (await hikesIn(p))[0].track.segs.filter(s => s.length > 1).flat().length; assert.ok(before >= 8, `kept ${before} points`);
    await btn(p, 'Finish').click(); await p.locator('dialog').getByRole('button', { name: 'Finish' }).click(); await p.getByText('Hike saved', { exact: false }).waitFor(); await wait(800);
    const [d] = await hikesIn(p); assert.equal(d.track.segs.flat().length, before); assert.equal(d.trackProfile.source, 'ground'); await shot(p, '07-hiked');
  });
  await step('trims a recording and undoes it', async () => {
    const n = (await hikesIn(p))[0].track.segs.flat().length; await btn(p, 'Trim recording').click(); await p.getByLabel('End', { exact: true }).fill(String(n - 4)); await p.locator('#bar').getByRole('button', { name: 'Trim' }).click(); await wait(500); assert.equal((await hikesIn(p))[0].track.segs.flat().length, n - 3);
    await btn(p, 'Undo').click(); await wait(500); assert.equal((await hikesIn(p))[0].track.segs.flat().length, n);
  });
  await step('builds a trip report with the map, photo and safe text', async () => {
    await btn(p, 'Share this hike').click(); await shot(p, '08-share'); await btn(p, 'Trip report with map and photos').click(); await btn(p, 'Save file').waitFor();
    const [d] = await Promise.all([p.waitForEvent('download'), btn(p, 'Save file').click()]); reportFile = await d.path(); const t = fs.readFileSync(reportFile, 'utf8');
    assert.ok(!t.includes('<script>') && !t.includes('<img src=x')); assert.equal((t.match(/<figure>/g) || []).length, 1); assert.match(t, /Creek crossing/); assert.match(t, /<small>Water, water: flowing/, 'no mileage for places off the track'); assert.match(t, /U\.S\. Geological Survey/);
    const q = await page(C); await q.setContent(t); await wait(300); if (shots) { await q.screenshot({ path: `${shots}/09-report.png`, fullPage: true }); fs.copyFileSync(reportFile, `${shots}/report.html`); } await q.close();
  });
  await step('exports GPX and leaves out times when asked', async () => {
    await p.getByLabel('Include date and times').uncheck(); await btn(p, 'GPX for other apps').click(); const [d] = await Promise.all([p.waitForEvent('download'), btn(p, 'Save file').click()]); const t = fs.readFileSync(await d.path(), 'utf8'); assert.ok(t.includes('<trkseg>') && !t.includes('<time>')); fs.writeFileSync('/tmp/tj-test.gpx', t);
    await p.getByLabel('Include notes and names').uncheck(); await btn(p, 'Link to the interactive map').click(); link = await p.getByLabel('Share link').inputValue(); assert.ok(link.length < 6000, String(link.length));
    await p.getByRole('button', { name: 'Close' }).click();
  });
  await Promise.all([step('share link opens for someone else without notes, and can be saved', async () => {
    const c = await context(B, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), q = await page(c); await q.goto(link); await q.getByText('Someone shared this hike with you.').waitFor(); await q.locator('.plot svg').waitFor(); await wait(400); await shot(q, '10-phone-shared');
    await q.getByRole('tab', { name: 'Journal' }).click(); await q.getByText('No journal entry.').waitFor(); assert.equal((await hikesIn(q)).length, 0);
    await btn(q, 'Save to my journal').click(); await wait(500); assert.equal((await hikesIn(q)).length, 1);
    await q.goto(URL0 + '#hike=junk'); await q.getByText('incomplete or damaged', { exact: false }).waitFor(); await btn(q, 'All hikes').click(); await q.locator('.hike').waitFor(); await shot(q, '11-phone-library');
    for (const at of ['34.87, -111.76', '-16.8, 179.99']) { await q.fill('#q', at); await q.press('#q', 'Enter'); await wait(500); await q.fill('#q', 'Sedona'); await q.press('#q', 'Enter'); await q.locator('#results button').waitFor(); assert.ok(net.search, 'valid search area when zoomed in'); }
    await q.locator('#results button').click(); await wait(500); await q.fill('#q', '34.80, -111.76'); await q.press('#q', 'Enter'); await wait(500);
    await btn(q, 'Plan a route').click(); await btn(q, 'Done').waitFor(); await q.touchscreen.tap(120, 300); await wait(300); await q.touchscreen.tap(250, 420); await wait(900); await shot(q, '12-phone-draw'); assert.equal(await q.locator('.vx').count(), 2); await btn(q, 'Done').click(); await wait(700); await shot(q, '13-phone-overview');
    assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await btn(q, 'Start recording').click(); await wait(900); await shot(q, '14-phone-record'); await c.close();
  }), step('backup restores into a clean browser, photos included', async () => {
    await btn(p, 'All hikes').click(); await btn(p, 'Settings and backup').click(); const [d] = await Promise.all([p.waitForEvent('download'), btn(p, 'Save backup').click()]); backup = await d.path(); await p.getByRole('button', { name: 'Close' }).click();
    const c = await context(B, { colorScheme: 'dark' }), q = await page(c); await q.goto(URL0); await btn(q, 'Settings and backup').click(); let [fc] = await Promise.all([q.waitForEvent('filechooser'), btn(q, 'Restore backup').click()]); await fc.setFiles(backup); await q.getByText('Restored 1 hike').waitFor();
    await q.locator('.hike').click(); await q.locator('.mk.ph').waitFor(); await q.locator('.plot svg').waitFor(); await wait(300); await shot(q, '15-dark'); await btn(q, 'All hikes').click();
    [fc] = await Promise.all([q.waitForEvent('filechooser'), btn(q, 'Import GPX').click()]); await fc.setFiles('/tmp/tj-test.gpx'); await q.getByText('Imported', { exact: false }).waitFor(); assert.equal((await hikesIn(q)).length >= 2, true);
    await c.close();
  })]);
  await step('USGS map switches to a worldwide map outside the US', async () => { await p.fill('#q', '46.85, 9.53'); await p.press('#q', 'Enter'); await p.getByText('switched to OpenTopoMap', { exact: false }).waitFor(); await p.fill('#q', '34.80, -111.76'); await p.press('#q', 'Enter'); await wait(500); });
  await step('works offline after the first visit', async () => { net.down = true; await C.setOffline(true); await p.reload(); await p.locator('.hike').click(); await p.locator('.plot svg').waitFor(); assert.ok(await p.evaluate(() => [...document.querySelectorAll('.leaflet-tile')].some(i => i.complete && i.naturalWidth)), 'offline tiles'); await C.setOffline(false); net.down = false; });
  await step('deletes a hike and its photos', async () => { await btn(p, 'Delete this hike').click(); await btn(p, 'Delete hike').click(); await p.getByText('Hike deleted.').waitFor(); assert.equal((await hikesIn(p)).length, 0); });
  assert.deepEqual(errs, []); console.log('\nAll flows pass, no page errors.');
} catch (e) { console.error(e, '\nPage errors:', errs); await p.screenshot({ path: '/tmp/tj-fail.png' }).catch(() => {}); process.exitCode = 1; }
await B.close(); srv.close();
