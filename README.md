# Trail Journal

Map a hike in detail, record it by GPS, and document it. Works worldwide; opens on Arizona with USGS topo maps.

## Use it

- **Computer, right away:** run `npm install` and `npm run build`, then open `dist/trail-journal.html` in Chrome, Edge or Firefox. Good for planning, journaling and reports.
- **Phone, on the trail:** the `trail-journal` folder must be on an https web address (any static host, such as GitHub Pages, Netlify or Cloudflare Pages). Open that address on the phone and choose Add to Home Screen. GPS recording, offline maps and share links need this.
- **iPhone:** open the web address in Safari, tap Share, then Add to Home Screen, and always start the app from that icon. The icon keeps its own storage, separate from the Safari tab. Needs iOS 17.5 or later.
- **For development:** `npm start`, then http://localhost:8080. There is no build step for the hosted version.

Each address keeps its own hikes. To move them (say, from the computer file to the phone), use Settings, Save backup, then Restore backup.

## What it does

- Draw a route that follows mapped trails, or straight legs. Drag, insert and delete points; undo, reverse, out and back.
- Distance, climb, elevation profile, estimated time, sunset and water guidance.
- GPS recording with pause, distance to go and an off-route alert. An interrupted recording is recovered.
- Places (water, junctions, hazards and so on), photos placed by their own GPS data, and a journal.
- Share as a one-file trip report, an interactive link, or GPX. Options leave out photos, notes, times, or the ends of the route.
- Import GPX from other apps and watches.

## Limits

- **Recording needs the screen on.** Browsers stop GPS when the phone is locked or another app is in front. The app keeps the screen awake, which uses battery; carry a power bank. For all-day hikes, recording on a watch and importing the GPX is more dependable.
- **Hikes live only in the browser.** Clearing site data deletes them. Save a backup after each trip.
- **Bulk offline maps are US only** (USGS). Other providers forbid bulk downloads; elsewhere, tiles you have viewed are kept.
- Trail snapping and place search need a connection. Trail data is volunteer-made and can be wrong.

## What leaves the device

Map areas you view, route points sent for trail snapping and elevation, and search text. No hikes, photos or notes, unless you share them.

## Sources

Maps: U.S. Geological Survey, OpenTopoMap, OpenStreetMap. Routing: BRouter. Elevation: Terrain Tiles on AWS. Search: Nominatim. These are free public services for light personal use.
Code: Leaflet (BSD-2), Lucide icons (ISC), National Park typeface (OFL).

## Tests

`npm test` (maths and parsing) and `npm run e2e` (browser flows, needs Playwright). `npm run build` makes `dist/trail-journal.html`. Change `VERSION` in `sw.js` with each release.
