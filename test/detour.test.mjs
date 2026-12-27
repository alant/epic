// Detours and Caltrans closures: matchRoads() and detourHits() against Caltrans data saved on 2026-12-26, when SR-88
// was closed from Dew Drop to Red Lake Road and TomTom sent Heavenly's drive up over it, joining SR-88 near Cook's
// Station.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const CC = fixture('cc-d10-2026-12-26.json');
const LCS = fixture('lcs-d10-2026-12-26.json');
const DETOUR = fixture('drive-heavenly-up-2026-12-26.json');  // 103 mi via SR-88 → SR-89, against the route's 71
// Without the Dew Drop checkpoint (closed eastbound, 3 km before the detour joins), so the only closed one left on its
// way is Red Lake Creek, closed westbound.
const CC_NO_DEW_DROP = CC.filter(c => c.location.locationName !== 'DEW DROP');

// Loads routes.json and the given Caltrans feeds, the way loadRoads() leaves them, and matches them to the routes.
function roads({ cc = CC, lcs = LCS } = {}) {
  const { data } = page;
  data.routes = routes();
  data.routes.forEach(page.prepRoute);
  Object.assign(data, { cc: structuredClone(cc), lcs: structuredClone(lcs), cctv: [], cms: [] });
  page.matchRoads();
  return Object.fromEntries(data.routes.map(r => [r.id, r]));
}
// The saved SR-88 closure, in other directions.
const closure = ({ dir }) => {
  const c = structuredClone(LCS[0]);
  c.location.travelFlowDirection = dir;
  return c;
};
// Arrays made inside the page's vm context have its own Array prototype, which deepStrictEqual tells apart: copy them.
const hitRoutes = d => Array.from(page.detourHits(structuredClone(d)), h => h.name).sort();
const names = list => Array.from(list, c => c.name);

test('the SR-88 closure closes Kirkwood both ways, from Dew Drop to the resort', () => {
  const { kirkwood } = roads();
  assert.equal(kirkwood.closedUp, true);
  assert.equal(kirkwood.closedHome, true);
  const closed = kirkwood.upSegs.filter(g => g.s === page.CLOSED);
  assert.ok(closed.some(g => g.b - g.a > 40000), 'a long closed stretch going up');
  assert.deepEqual(names(kirkwood.controls.filter(c => c.s === page.CLOSED)), ['Dew Drop Road (East)', 'Kirkwood']);
});

test("Heavenly's detour onto SR-88 inside the closure is blocked (2026-12-26)", () => {
  roads();
  // It joins SR-88 near Cook's Station, past the eastbound Dew Drop checkpoint, and leaves past Red Lake Creek, closed
  // westbound only, so no checkpoint in its direction matches: the closed stretches the routes show have to.
  assert.deepEqual(hitRoutes(DETOUR), ['kirkwood', 'kirkwood-east']);
  page.data.drive = { heavenly: { up: structuredClone(DETOUR) } };
  const d = page.drv('heavenly', 'up');
  assert.equal(d.detour, true);
  assert.equal(page.detourBlocked(d), true);
});

test('a checkpoint closed only the other way does not block the detour', () => {
  // Red Lake Creek is closed westbound; the detour drives east past it.
  roads({ cc: CC_NO_DEW_DROP, lcs: [] });
  assert.deepEqual(hitRoutes(DETOUR), []);
});

test('a closure only coming home is drawn going up but does not block a detour going up', () => {
  // West is coming home for Kirkwood (and going up for kirkwood-east, which the eastbound detour drives the other way).
  const { kirkwood } = roads({ cc: CC_NO_DEW_DROP, lcs: [closure({ dir: 'West' })] });
  assert.equal(kirkwood.closedHome, true);
  assert.ok(kirkwood.segs.some(g => g.s === page.CLOSED && g.b - g.a > 40000), 'still drawn closed on the strip and map');
  assert.ok(!kirkwood.upSegs.some(g => g.s === page.CLOSED && g.b - g.a > 40000), 'but open going up');
  assert.deepEqual(hitRoutes(DETOUR), []);
});

test('a real closure going up still blocks where a coming-home-only one overlaps it', () => {
  roads({ cc: CC_NO_DEW_DROP, lcs: [closure({ dir: 'West' }), closure({ dir: 'East' })] });
  assert.ok(hitRoutes(DETOUR).includes('kirkwood'));
});

test('a detour driving the Kirkwood route up through the closed Dew Drop checkpoint is blocked', () => {
  const { kirkwood } = roads({ lcs: [] });
  const d = { minutes: 200, miles: 90, roads: ['SR-88'], shape: kirkwood.line };
  const hits = page.detourHits(d);
  assert.ok(hits.some(h => h.name === 'DEW DROP' && h.s === page.CLOSED), JSON.stringify(hits));
  assert.equal(hits.worst, 2, 'its chain level is the worst open one (R2)');
});

test('a detour that only crosses a closed stretch is not blocked', () => {
  roads();
  // West to east across SR-88 at Silver Lake, where it runs north: a few hundred meters near it, never a kilometer.
  const d = { minutes: 200, miles: 90, roads: [], shape: [[38.68, -120.17], [38.68, -120.07]] };
  assert.deepEqual(Array.from(page.detourHits(d)).filter(h => h.s >= 4), []);
});
