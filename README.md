# epic.ahtang.com

**Epic Tahoe Conditions**: one page for Bay Area skiers deciding which Epic resort at Tahoe to drive to on a given day: Northstar, Heavenly or Kirkwood.

- Pick a ski day (today through 10 days out). Each resort card shows the resort's own report (base depth, season total, new snow, trails and lifts open, lifts on wind hold, and a live snow-stake camera at Northstar and Kirkwood), measured new snow (SNOTEL), fresh snow forecast for that day, summit gusts during lift hours (wind-hold risk), weather, rain at the base, NWS alerts and forecast text, and the live chain-control level on the drive.
- A 10-day grid and hourly snow and summit-gust charts compare the three resorts side by side.
- Roads, for the route you pick (I-80 → SR-267, US-50, SR-88, or US-50 → Luther Pass → SR-88): chain controls going up and coming home, weather at the passes, CHP incidents, closures, Caltrans' highway text and message signs, live drive time, and a Google Maps directions link.
- Cameras: every Caltrans camera along the selected route, numbered in driving order, on a map with the route colored by chain-control level. Click one to open a larger view and replay the last 3 hours.
- Pass blackout dates for 2026–27: pick your pass (Epic, Epic Local, Tahoe Local, Tahoe Value, Epic Day…) and blacked-out days are flagged on the day picker, the cards and the 10-day grid, with a season calendar.
- Posts on X from the resorts, Caltrans District 3 and 10, CHP Truckee and NWS Reno/Sacramento, with help signing in to X (X only shows embedded posts to signed-in viewers).
- Share this view as a link, a one-screen image or an extended image. The images include a QR code back to the same live view, for when there's no reception.
- English and Simplified Chinese (follows the browser; the EN/中文 switch saves an override).

Static page with no build step, served by GitHub Pages, plus a small Cloudflare Worker in `worker/` (epic-api.ahtang.com) for CHP incidents, Caltrans highway text, drive times and the resort reports (read from each resort's site).

## Run locally

```sh
node dev.mjs          # or: node dev.mjs 8788 for another port
```

Then open http://localhost:8787/. No install is needed. The page reloads itself whenever you save a file.

`node tools/routes.mjs` regenerates `routes.json` (route shapes from OSRM). Run it only when a route changes.
