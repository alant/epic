// The road map puts each item of "What Caltrans says" at the first Caltrans chain station it names (textSpot()).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const CC = fixture('cc-d10-2026-12-26.json');
const ROAD = fixture('road-sr88-2026-12-27.json');
const route = id => {
  const { data } = page;
  data.routes = routes();
  data.routes.forEach(page.prepRoute);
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
