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

// Caltrans' highway text closes a road at one point as well: "Is closed 0.2 mi west of Silverlake" and "Is closed at
// Peddler Hill Summit" (2027-01-01) were only list entries, with R2 and a drive time across them. Each is a gate now,
// like a lone closed checkpoint; a closure to trucks only ("Is closed to all tractor-semitrailer combinations from
// Applegate …") leaves the road open.
function textRoads(road) {
  page.setRoutes(routes());
  Object.assign(data, { cc: [...fixture('cc-d10-2027-01-01.json'), ...fixture('cc-d3-2026-12-29-i80.json')], lcs: [], cctv: [], cms: [], road: fixture(road), drive: null });
  page.matchRoads();
  return id => data.routes.find(r => r.id === id);
}
test('"Is closed 0.2 mi west of Silverlake" closes SR-88 from there, both ways (2027-01-01, live)', () => {
  const kirkwood = textRoads('road-sr88-2027-01-01-pm.json')('kirkwood');
  const gate = Array.from(kirkwood.closures).find(x => /Silverlake/.test(x.c.location.begin.beginLocationName));
  assert.ok(gate && gate.b - gate.a < 400);
  assert.ok(kirkwood.closedUp && kirkwood.closedHome);
  // Going up: closed from the gate on to the Carson Spur closure, with the gate in the chain list.
  for (const m of [51, 53, 55]) assert.equal(at(kirkwood.upSegs, m * MI), page.CLOSED, `mi ${m}`);
  assert.ok(Array.from(kirkwood.controls).some(c => /Silverlake/.test(c.name) && c.s === page.CLOSED));
  // Below it, chains as Caltrans reports them.
  assert.equal(at(kirkwood.upSegs, 30 * MI), 2);
});
test('"Is closed at Peddler Hill Summit" closes SR-88 at the PEDDLER VISTA station (2027-01-01, live)', () => {
  const kirkwood = textRoads('road-sr88-2027-01-01.json')('kirkwood');
  assert.ok(kirkwood.closedHome);
  assert.ok(Array.from(kirkwood.homeControls).some(c => c.name === 'Peddler Hill Summit' && c.s === page.CLOSED));
});
test('truck closures and a junction off the route close nothing (2027-01-01, live)', () => {
  // The chain feed (2026-12-29) has I-80 held at Truckee coming home; the truck closures add nothing to it.
  const bare = textRoads('road-i80-sr267-2027-01-01.json')('northstar'), closed = r => [r.closedUp, r.closedHome, Array.from(r.controls, c => c.s), Array.from(r.homeControls, c => c.s)];
  const before = closed(bare);
  assert.equal(bare.closures.length, 0);
  data.road = null;
  page.matchRoads();
  assert.deepEqual(before, closed(data.routes.find(r => r.id === 'northstar')));
  // "Is closed to westbound traffic at the East Jct of SR 89" is Woodfords, past Kirkwood: a pin, not a closure.
  const kirkwood = textRoads('road-sr88-2027-01-01-pm.json')('kirkwood');
  assert.ok(!Array.from(kirkwood.closures).some(x => /Jct/.test(x.c.location.begin.beginLocationName)));
});

// Only the highway itself: the item has to start with "Is closed" (after any "For Eastbound Traffic:", whose direction
// counts), so a lane, ramp or vista point closed at a station leaves the road open.
test('a lane, ramp or vista point closed at a station is no road closure', () => {
  const closures = items => {
    const road = fixture('road-sr88-2027-01-01-pm.json');
    road.highways['SR-88'][0].items = items;
    page.setRoutes(routes());
    Object.assign(data, { cc: fixture('cc-d10-2027-01-01.json'), lcs: [], cctv: [], cms: [], road, drive: null });
    page.matchRoads();
    return Array.from(data.routes.find(r => r.id === 'kirkwood').closures, x => [x.c.location.begin.beginLocationName, x.c.location.travelFlowDirection]);
  };
  assert.deepEqual(closures(['1 lane is closed at Silver Lake (Amador Co) - Due to construction',
    'The vista point is closed at Peddler Hill Summit (Amador Co) - Due to snow',
    'The #1 lane is closed from Cooks Station to Silver Lake (Amador Co) - Due to construction']), []);
  assert.deepEqual(closures(['**For Eastbound Traffic: Is closed at Silver Lake (Amador Co) - Due to snow']), [['Silver Lake', 'East']]);
  assert.deepEqual(closures(['**For Westbound Traffic: Is closed from Silver Lake to Cooks Station (Amador Co) - Due to snow']), [['Silver Lake', 'West']]);
});
