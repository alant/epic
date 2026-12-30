// Kirkwood's other way in (kirkwood-east, `alt` in routes.json): no tab of its own, shown on Kirkwood's card only while
// SR-88 is shut. Against Caltrans data saved on 2026-12-26, when SR-88 was closed from Dew Drop to Red Lake Road.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const { data } = page;
// The 2026-12-26 chain controls, without its closed checkpoints unless `closed`, plus a closure from Caltrans' text
// (`road`) or the lane closure feed (`lcs`).
const OPEN = c => !/CLOSED|^RC$|^HT$/.test(c.statusData?.status);
function roads(road, lcs = [], closed = !!lcs.length) {
  page.setRoutes(routes());
  const cc = fixture('cc-d10-2026-12-26.json').filter(c => closed || OPEN(c));
  Object.assign(data, { cc, lcs, cctv: [], cms: [], road, drive: null });
  page.matchRoads();
  return data.routes.find(r => r.id === 'kirkwood');
}

test('the other way in has no tab', () => {
  page.setRoutes(routes());
  assert.deepEqual(Array.from(data.routes, r => r.id), ['northstar', 'heavenly', 'kirkwood']);
  assert.deepEqual(Array.from(data.alts, r => r.id), ['kirkwood-east']);
});

test("Kirkwood's card offers the way in from the east while the Carson Spur is closed", () => {
  // 2026-12-27: Caltrans' text had SR-88 closed from 3.5 mi east of Silver Lake to Kirkwood, west of the resort only.
  const kirkwood = roads(fixture('road-sr88-2026-12-27.json'));
  assert.equal(kirkwood.closedUp, true);
  assert.equal(page.altShown(kirkwood)?.id, 'kirkwood-east');
  // It gets its own chain levels and drive time, like a route, and that closure doesn't touch it.
  const alt = data.alts[0];
  assert.ok(alt.controls.length > 0);
  assert.equal(alt.closedUp, false);
  data.drive = { 'kirkwood-east': { up: { minutes: 160, typical: 150, miles: 89 } } };
  assert.match(page.driveHtml(alt, 'up'), /2 h 40 min/);
});

test('on 2026-12-26 the closure ran past Kirkwood over Carson Pass, so the way in from the east was closed too and is not offered', () => {
  const kirkwood = roads(null, fixture('lcs-d10-2026-12-26.json'));
  assert.equal(kirkwood.closedUp, true);
  assert.equal(data.alts[0].closedUp, true);
  assert.equal(page.altShown(kirkwood), null);
});

test('and only then', () => {
  // Without the closure and the closed checkpoints, SR-88 is open both ways.
  const kirkwood = roads(null);
  assert.equal(page.altShown(kirkwood), null);
  // TomTom finding no route counts too.
  data.drive = { kirkwood: { up: { error: 'TomTom: no route found (road closed?)', noRoute: true } } };
  assert.equal(page.altShown(kirkwood)?.id, 'kirkwood-east');
});
