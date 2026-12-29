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
