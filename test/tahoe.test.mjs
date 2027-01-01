// The roads around the lake (tahoe-roads.json), colored on the maps by their worse direction, against Caltrans' district 3
// chain controls saved on 2026-12-29, when SR-89 was "closed from Emerald Bay to Bliss Park" and the rest was R2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const { data } = page;
page.setRoutes(routes());
data.areaRoads = JSON.parse(readFileSync(new URL('../tahoe-roads.json', import.meta.url), 'utf8'));
data.areaRoads.forEach(r => { r.area = true; page.prepRoute(r); });
Object.assign(data, { cc: fixture('cc-d3-2026-12-29.json'), lcs: [], cctv: [], cms: [], road: null, drive: null });
page.matchRoads();
const road = id => data.areaRoads.find(r => r.id === id);
const miles = r => Array.from(page.bothWays(r), g => [Math.round(g.a / 1609.34), Math.round(g.b / 1609.34), g.s]);

test('the West Shore is closed from Bliss State Park to Emerald Bay only', () => {
  const ws = miles(road('sr89-west'));
  assert.deepEqual(ws.filter(g => g[2] === page.CLOSED), [[16, 20, page.CLOSED]]);
  // Past the pair, the closure doesn't carry on to the next southbound station (Ebrights).
  assert.ok(ws.some(g => g[0] === 20 && g[2] !== page.CLOSED));
});

test('the other lake roads show their chain level, and Nevada has no Caltrans data', () => {
  for (const id of ['sr89-truckee', 'sr28', 'sr267-south']) assert.deepEqual(miles(road(id)).map(g => g[2]), [2], id);
  // Luther Pass is R2; going south from Meyers there's no station before Christmas Valley, so that bit has no level.
  assert.deepEqual(miles(road('luther-carson')).map(g => g[2]), [null, 2]);
  for (const id of ['nv-east', 'nv431']) assert.deepEqual(miles(road(id)).map(g => g[2]), [null], id);
});

test("a closed station facing on past the pair keeps its own stretch closed", () => {
  // Emerald Bay closed southbound too: going south past it is then closed in its own right, up to the next station
  // that way (Ebrights), not left to the other direction.
  const cc = fixture('cc-d3-2026-12-29.json'), eb = cc.find(c => c.location.locationName === 'Emerald Bay');
  const south = structuredClone(eb); south.location.direction = 'South';
  Object.assign(data, { cc: [...cc, south] });
  page.matchRoads();
  const closed = miles(road('sr89-west')).filter(g => g[2] === page.CLOSED);
  assert.deepEqual(closed, [[16, 23, page.CLOSED]]);
  Object.assign(data, { cc });
  page.matchRoads();
});

test("roads that are no way around a highway in winter each say why, and take no chain level", () => {
  const avoid = data.areaRoads.filter(r => r.avoid);
  assert.deepEqual(avoid.map(r => r.id), ['old40', 'met']);
  for (const r of avoid) {
    assert.ok(page.AVOID[r.id], `AVOID has no reason for ${r.id}`);
    assert.ok(Array.from(page.bothWays(r)).every(g => g.s == null), `${r.id} took a chain level`);
  }
});

test('I-80 and SR-88 out to the Nevada line take their chain levels from the stations east of the Sierra', () => {
  // 2026-12-28: Boca, Floriston and Gold Ranch (End of Control) all R0. 2027-01-01: Pickett's Junction, Crystal Springs
  // and Paynesville R2 on SR-88, with Woodfords on SR-89, which runs with it to there.
  const levels = (f, id) => {
    Object.assign(data, { cc: fixture(f) });
    page.matchRoads();
    return Array.from(page.bothWays(road(id)), g => g.s);
  };
  assert.deepEqual(levels('cc-d3-2026-12-28.json', 'i80-east'), [0]);
  assert.deepEqual(levels('cc-sr88-89-us50-2027-01-01.json', 'sr88-east'), [2]);
  Object.assign(data, { cc: fixture('cc-d3-2026-12-29.json') });
  page.matchRoads();
});
