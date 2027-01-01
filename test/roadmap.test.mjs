// The road map puts each item of "What Caltrans says" at the first Caltrans chain station it names (textSpot()).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const CC = fixture('cc-d10-2026-12-26.json');
const ROAD = fixture('road-sr88-2026-12-27.json');
const route = id => {
  const { data } = page;
  page.setRoutes(routes());
  Object.assign(data, { cc: structuredClone(CC), lcs: [], cctv: [], cms: [], road: structuredClone(ROAD), drive: null });
  page.matchRoads();
  return data.routes.find(r => r.id === id);
};
const mile = m => Math.round(m / 1609.34 * 10) / 10;

test("a Caltrans text item goes at the first station it names, measured along the route (2026-12-27)", () => {
  const kirkwood = route('kirkwood'), [spur, chains] = ROAD.highways['SR-88'][0].items;
  // "Is closed from 3.5 mi east of Silver Lake to Kirkwood": 3.5 mi past Silver Lake's station, not at it.
  const silver = CC.find(c => c.location.locationName === 'SILVER LAKE').location;
  const at = page.textSpot(kirkwood, spur), base = page.locate(kirkwood, +silver.latitude, +silver.longitude).along;
  assert.ok(at);
  assert.equal(mile(page.locate(kirkwood, ...at).along - base), 3.5);
  // "Chains are required … from Dew Drop …": at Dew Drop.
  const dew = CC.find(c => c.location.locationName === 'DEW DROP').location;
  assert.deepEqual(Array.from(page.textSpot(kirkwood, chains)), [+dew.latitude, +dew.longitude]);
});

test('a text item that names no station stays off the map', () => {
  assert.equal(page.textSpot(route('kirkwood'), 'Is closed from 7 pm to 6 am nightly (Amador Co) - Due to construction'), null);
});

// Pins on one spot or a few pixels apart are spread so each can be read and clicked (2026-12-29: Northstar's three
// Caltrans items naming Nyack sat on one spot with a message sign and a CHP call).
test('pins that overlap are spread apart; one with room stays put', () => {
  const pts = [{ x: 100, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 100 }, { x: 105, y: 102 }, { x: 300, y: 300 }];
  const out = page.spreadPins(pts, 20);
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++)
    assert.ok(Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y) >= 19, `${i}/${j} still overlap`);
  for (let i = 0; i < 4; i++) assert.ok(Math.hypot(out[i].x - 100, out[i].y - 100) < 30, `${i} wandered off`);
  assert.deepEqual({ ...out[4] }, { x: 300, y: 300 });
});

// Truck-only items are muted in the list, so they stay off the map too: on 2027-01-01 the I-80 truck closure from
// Applegate, the Nyack brake check and SR-267's truck closure had numbers, while the Mogul truck items (in Nevada) didn't.
test('truck-only Caltrans items get no map pin (2027-01-01, live)', () => {
  const { data } = page;
  page.setRoutes(routes());
  Object.assign(data, { cc: fixture('cc-d3-2026-12-29-i80.json'), lcs: [], cctv: [], cms: [], road: fixture('road-i80-sr267-2027-01-01.json'), drive: null });
  page.matchRoads();
  const text = page.roadItems(data.routes.find(r => r.id === 'northstar')).text;
  const pinned = Array.from(text.filter(e => e.n), e => e.li.replace(/<[^>]+>/g, '').slice(0, 40));
  assert.deepEqual(pinned, ['I-80 For Eastbound Traffic: Chains are r', 'I-80 Chains are required on all vehicles', 'SR-267 Chains are required on all vehicl']);
  assert.ok(text.filter(e => !e.n).every(e => e.truck));
  // "Westbound single drive axle tractor-semitrailers towing double trailers Are being held … at Mogul" binds trucks only.
  assert.equal(page.truckOnly(data.road.highways['I-80'][0].items.find(it => /single drive axle/.test(it))), true);
});

// Caltrans' text says "Peddler Hill (Summit)" where its chain station is PEDDLER VISTA (2027-01-01, ROAD CLOSED); the
// East Jct of SR 89 is Woodfords, past Kirkwood and off the route, so that one stays list-only.
test('"Peddler Hill Summit" goes at the PEDDLER VISTA station (2027-01-01, live)', () => {
  const { data } = page;
  page.setRoutes(routes());
  Object.assign(data, { cc: fixture('cc-d10-2027-01-01.json'), lcs: [], cctv: [], cms: [], road: fixture('road-sr88-2027-01-01.json'), drive: null });
  page.matchRoads();
  const kirkwood = data.routes.find(r => r.id === 'kirkwood'), items = data.road.highways['SR-88'][0].items;
  const vista = data.cc.find(c => c.location.locationName === 'PEDDLER VISTA').location;
  assert.deepEqual(Array.from(page.textSpot(kirkwood, items.find(it => /Peddler Hill Summit/.test(it)))), [+vista.latitude, +vista.longitude]);
  assert.equal(page.textSpot(kirkwood, items.find(it => /East Jct of SR 89/.test(it))), null);
});
