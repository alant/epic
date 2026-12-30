// A hold at a pair of checkpoints covers just the stretch between them, against Caltrans' district 3 chain controls
// saved on 2026-12-29 at 10:50 PM: US-50 held eastbound at "Echo Summit (Holding only)" and westbound at "Chiapa
// (Holding only)" and Meyers, R2 from Fred's Place to Twin Bridges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const { data } = page;
page.setRoutes(routes());
Object.assign(data, { cc: fixture('cc-d3-2026-12-29-us50.json'), lcs: [], cctv: [], cms: [], road: null, drive: null });
page.matchRoads();
const r = data.routes.find(r => r.id === 'heavenly');
const MI = 1609.344, HELD = 4;
const at = (segs, m) => segs.find(g => m >= g.a && m < g.b)?.s;
const held = segs => Array.from(segs.filter(g => g.s === HELD), g => [g.a, g.b]);
const span = segs => { const h = held(segs); return [h[0][0], h.at(-1)[1]]; };

test('US-50 is held from Echo Summit to Meyers both ways, not on to Heavenly', () => {
  const [a, b] = span(r.upSegs);
  assert.deepEqual(span(r.homeSegs), [a, b]);
  assert.ok(b < r.len - 5 * MI, 'held going up stops at Meyers');
  // Past Meyers going up there's no eastbound station (the map drew Held through South Lake Tahoe to the resort).
  assert.equal(at(r.upSegs, r.len - 1 * MI), null);
  assert.equal(at(r.segs, r.len - 1 * MI), null);
  // Coming home, Meyers' hold doesn't run back over Echo Summit: below it the eastbound R2 is the level there.
  assert.equal(at(r.homeSegs, a - 2 * MI), 2);
  // Both directions still have no drive time.
  assert.equal(r.worst, HELD);
  assert.equal(r.worstHome, HELD);
});
