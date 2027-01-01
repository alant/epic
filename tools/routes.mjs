// Regenerates routes.json: the mountain stretch of each drive, used to place chain controls, cameras and
// message signs along a route, and tahoe-roads.json: the roads around the lake that no route takes (Northstar to
// Heavenly either shore, SR-89 down to I-80 at Truckee, I-80 and SR-88 out to Nevada), which the maps color by chain level too. Not used by the site
// at runtime; run it only when a route or road changes.
//
// Usage: node tools/routes.mjs [routes|area]   (both when neither is given)
// Route shapes come from the public OSRM demo server (OpenStreetMap data), simplified to about 15 m.

import { writeFile } from 'node:fs/promises';

// Each route starts where the mountain driving begins (lon,lat waypoints). `highways` are the Caltrans route
// names (as in the CWWP2 feeds) whose chain controls, cameras and signs belong to the route.
const ROUTES = [
  { id: 'northstar', resort: 'northstar', name: 'I-80 → SR-267', from: 'Auburn', highways: ['I-80', 'SR-267'],
    via: [[-121.0769, 38.8966], [-120.1206, 39.2747]] },
  { id: 'heavenly', resort: 'heavenly', name: 'US-50', from: 'Shingle Springs', highways: ['US-50'],
    via: [[-120.9300, 38.6650], [-119.9400, 38.9353]] },
  { id: 'kirkwood', resort: 'kirkwood', name: 'SR-88 (Carson Spur)', from: 'Jackson', highways: ['SR-88'],
    via: [[-120.7740, 38.3488], [-120.0667, 38.6847]] },
  // Kirkwood's other way in, from the east, for when the Carson Spur is closed: not a tab of its own (`alt` names the
  // route it stands in for), shown on that route's card when its way is closed, held or blocked.
  { id: 'kirkwood-east', resort: 'kirkwood', alt: 'kirkwood', name: 'US-50 → SR-89 Luther Pass → SR-88', from: 'Shingle Springs',
    highways: ['US-50', 'SR-89', 'SR-88'],
    via: [[-120.9300, 38.6650], [-119.9397, 38.7879], [-120.0667, 38.6847]] },
];

// Lake Tahoe roads off the routes, each between two junctions (lon,lat). `highways` as above; the Nevada side has no
// Caltrans data, so it has none and is drawn as "no chain-control data".
const AREA = [
  { id: 'sr89-truckee', name: 'SR-89 Truckee → Tahoe City', from: 'Truckee', to: 'Tahoe City', highways: ['SR-89'],
    via: [[-120.2077, 39.3225], [-120.1449, 39.1665]] },
  { id: 'sr89-west', name: 'SR-89 West Shore', from: 'Tahoe City', to: 'South Lake Tahoe', highways: ['SR-89'],
    via: [[-120.1449, 39.1665], [-120.0050, 38.9190]] },
  { id: 'sr28', name: 'SR-28 North Shore', from: 'Tahoe City', to: 'Nevada state line', highways: ['SR-28'],
    via: [[-120.1434, 39.1690], [-120.0034, 39.2270]] },
  { id: 'sr267-south', name: 'SR-267 Brockway Summit', from: 'Northstar', to: 'Kings Beach', highways: ['SR-267'],
    via: [[-120.1041, 39.2860], [-120.0263, 39.2385]] },
  { id: 'luther-carson', name: 'SR-89 Luther Pass → SR-88 Carson Pass', from: 'Meyers', to: 'Kirkwood', highways: ['SR-89', 'SR-88'],
    via: [[-120.02026, 38.84837], [-119.9397, 38.7879], [-120.07746, 38.70072]] },
  // Out of the Sierra to the Nevada line, where Caltrans' chain controls end: for Reno (I-80 from the SR-267 exit to
  // Gold Ranch, "End of Control") and Carson Valley (SR-88 from Pickett's Junction past Woodfords to Paynesville).
  { id: 'i80-east', name: 'I-80 Truckee → Nevada state line', from: 'Truckee', to: 'Nevada state line', highways: ['I-80'],
    via: [[-120.1676, 39.3374], [-119.99836, 39.49985]] },
  { id: 'sr88-east', name: 'SR-88 Pickett\'s Junction → Nevada state line', from: 'Pickett\'s Junction', to: 'Nevada state line',
    highways: ['SR-88', 'SR-89'], via: [[-119.9235, 38.7762], [-119.7790, 38.8468]] },
  { id: 'nv431',name: 'NV-431 Mt Rose Highway', from: 'Incline Village', to: 'I-580 (Reno)', highways: [],
    via: [[-119.9727, 39.2508], [-119.7790, 39.4180]] },
  { id: 'nv-east', name: 'NV-28 → US-50 East Shore', from: 'Nevada state line', to: 'Stateline', highways: [],
    via: [[-120.0034, 39.2270], [-119.9147, 39.1040], [-119.94018, 38.9355]] },
  // Roads beside a route that navigation apps can send people onto when it backs up, but that are no way around it in
  // winter (`avoid`): the maps draw them dotted, with a 🚫 and the reason (AVOID in index.html), and no chain data.
  { id: 'old40', avoid: true, name: 'Donner Pass Road (old US-40)', from: 'Soda Springs', to: 'Donner Lake', highways: [],
    via: [[-120.3800, 39.3230], [-120.3181, 39.3171], [-120.2595, 39.3283], [-120.2329, 39.3248]] },
  { id: 'met', avoid: true, name: 'Mormon Emigrant Trail', from: 'Sly Park', to: 'SR-88', highways: [],
    via: [[-120.5744, 38.7200], [-120.2087, 38.6281]] },
];

const toXY = ([lon, lat], lat0) => [lon * 111320 * Math.cos(lat0 * Math.PI / 180), lat * 110540];

// Douglas-Peucker on projected meters.
function simplify(pts, tol) {
  const lat0 = pts[0][1];
  const xy = pts.map(p => toXY(p, lat0));
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a], [bx, by] = xy[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / len2));
      const d = Math.hypot(xy[i][0] - ax - t * dx, xy[i][1] - ay - t * dy);
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

async function shape(r) {
  const url = `https://router.project-osrm.org/route/v1/driving/${r.via.map(p => p.join(',')).join(';')}?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: { 'user-agent': 'epic.ahtang.com route generator' } });
  if (!res.ok) throw new Error(`OSRM: HTTP ${res.status} for ${r.id}`);
  const route = (await res.json()).routes?.[0];
  if (!route) throw new Error(`OSRM: no route for ${r.id}`);
  const line = simplify(route.geometry.coordinates, 15).map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]);
  console.log(`${r.id}: ${route.geometry.coordinates.length} → ${line.length} points, ${Math.round(route.distance / 1609.34)} mi`);
  return { route, line };
}

const only = process.argv[2];
if (only !== 'area') {
  const out = [];
  for (const r of ROUTES) {
    const { route, line } = await shape(r);
    out.push({ id: r.id, resort: r.resort, ...(r.alt && { alt: r.alt }), name: r.name, from: r.from, highways: r.highways,
      miles: Math.round(route.distance / 1609.34), minutes: Math.round(route.duration / 60), line });
  }
  await writeFile(new URL('../routes.json', import.meta.url), JSON.stringify(out) + '\n');
}
if (only !== 'routes') {
  const out = [];
  for (const r of AREA) out.push({ id: r.id, ...(r.avoid && { avoid: true }), name: r.name, from: r.from, to: r.to, highways: r.highways, line: (await shape(r)).line });
  await writeFile(new URL('../tahoe-roads.json', import.meta.url), JSON.stringify(out) + '\n');
}
