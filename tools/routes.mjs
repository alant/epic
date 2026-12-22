// Regenerates routes.json: the mountain stretch of each drive, used to place chain controls, cameras and
// message signs along a route. Not used by the site at runtime; run it only when a route changes.
//
// Usage: node tools/routes.mjs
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
  { id: 'kirkwood-east', resort: 'kirkwood', name: 'US-50 → SR-89 Luther Pass → SR-88', from: 'Shingle Springs',
    highways: ['US-50', 'SR-89', 'SR-88'],
    via: [[-120.9300, 38.6650], [-119.9397, 38.7879], [-120.0667, 38.6847]] },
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

const out = [];
for (const r of ROUTES) {
  const url = `https://router.project-osrm.org/route/v1/driving/${r.via.map(p => p.join(',')).join(';')}?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: { 'user-agent': 'epic.ahtang.com route generator' } });
  if (!res.ok) throw new Error(`OSRM: HTTP ${res.status} for ${r.id}`);
  const route = (await res.json()).routes?.[0];
  if (!route) throw new Error(`OSRM: no route for ${r.id}`);
  const line = simplify(route.geometry.coordinates, 15).map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]);
  out.push({ id: r.id, resort: r.resort, name: r.name, from: r.from, highways: r.highways,
    miles: Math.round(route.distance / 1609.34), minutes: Math.round(route.duration / 60), line });
  console.log(`${r.id}: ${route.geometry.coordinates.length} → ${line.length} points, ${Math.round(route.distance / 1609.34)} mi`);
}
await writeFile(new URL('../routes.json', import.meta.url), JSON.stringify(out) + '\n');
