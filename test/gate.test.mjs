// Closed checkpoints and closures at one spot, against Caltrans data saved on 2026-12-29 at 6:44 PM: SR-88 closed over
// the Carson Spur ("2 MILES WO KIRKWOOD - CARSON SPUR" eastbound, "KIRKWOOD - CARSON SPUR" westbound), and eastbound at
// the Dew Drop gate ("Dew Drop Road (East)", a lane closure whose begin and end are the same point).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const { data } = page;
function roads(lcs = fixture('lcs-d10-2026-12-29.json')) {
  page.setRoutes(routes());
  Object.assign(data, { cc: fixture('cc-d10-2026-12-29.json'), lcs, cctv: [], cms: [], road: null, drive: null });
  page.matchRoads();
  return { kirkwood: data.routes.find(r => r.id === 'kirkwood'), east: data.alts.find(r => r.id === 'kirkwood-east') };
}
const at = (segs, m) => segs.find(g => m >= g.a && m < g.b)?.s;
const MI = 1609.344;

test("the way in from the east isn't closed by the checkpoint at Kirkwood's turnoff", () => {
  // Westbound "KIRKWOOD - CARSON SPUR" stops traffic heading on over the Carson Spur; the east way turns off there.
  const { east } = roads();
  assert.equal(east.closedUp, false);
  assert.ok(east.worst < page.CLOSED);
  assert.ok(at(east.upSegs, east.len - 500) < page.CLOSED);
  assert.ok(!east.controls.some(c => /KIRKWOOD - CARSON SPUR/.test(c.name)));
  // Coming home it still counts: everyone leaving passes it (eastbound it's R2).
  assert.ok(east.homeControls.some(c => /^KIRKWOOD/.test(c.name)));
});

test('a closure at one spot closes the road from there on, not just 1 m of the strip', () => {
  // Before the Carson Spur pair closed (5:48 PM), the Dew Drop gate was the only closure going up.
  const cc = fixture('cc-d10-2026-12-29.json').filter(c => !/CARSON SPUR/.test(c.location.locationName));
  page.setRoutes(routes());
  Object.assign(data, { cc, lcs: fixture('lcs-d10-2026-12-29.json'), cctv: [], cms: [], road: null, drive: null });
  page.matchRoads();
  const k = data.routes.find(r => r.id === 'kirkwood');
  assert.equal(k.closedUp, true);
  assert.equal(at(k.upSegs, 30 * MI), page.CLOSED);
  assert.equal(at(k.upSegs, k.len - 100), page.CLOSED);
  assert.deepEqual(Array.from(k.controls.filter(c => c.s === page.CLOSED), c => c.name), ['Dew Drop Road (East)', 'Kirkwood']);
  // Coming home is untouched: R2 at most, with a drive time.
  assert.equal(k.closedHome, false);
});

test('with the Carson Spur closed too, the gate closes the road up to that closure', () => {
  const { kirkwood: k } = roads();
  assert.equal(at(k.upSegs, 30 * MI), page.CLOSED);
  const closed = k.controls.filter(c => c.s === page.CLOSED).map(c => c.name);
  assert.equal(closed[0], 'Dew Drop Road (East)');
  assert.ok(closed.some(n => /2 MILES WO KIRKWOOD/.test(n)));
  // The pair closes the Carson Spur coming home too.
  assert.equal(k.closedHome, true);
});
