// Chain levels on the Northstar route against Caltrans' district 3 chain controls saved on 2026-12-29 (trimmed to I-80
// and SR-267 between Auburn and Northstar), when I-80 west was held at Truckee and R2 over the summit both ways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const { data } = page;
page.setRoutes(routes());
Object.assign(data, { cc: fixture('cc-d3-2026-12-29-i80.json'), lcs: [], cctv: [], cms: [], road: null, drive: null });
page.matchRoads();
const r = data.routes.find(r => r.id === 'northstar');
const mi = m => Math.round(m / 1609.34);
const miles = segs => Array.from(segs, g => [mi(g.a), mi(g.b), g.s]);

test("a holding-only station's R0 doesn't break the chain level over the summit", () => {
  // Castle Peak, (@ DRA Holding only) was R-0 while Caltrans' text had chains required from Baxter to Truckee.
  assert.ok(!Array.from(r.controls).some(c => /holding only/i.test(c.name)));
  const summit = Array.from(r.upSegs).filter(g => g.b > 52 * 1609.34 && g.a < 61 * 1609.34);
  assert.deepEqual(summit.map(g => g.s), [2]);
});

test('a stretch held only coming home is drawn held, and going up keeps its real level', () => {
  assert.equal(r.worst, 2);
  assert.equal(r.worstHome, 4);
  assert.ok(r.heldHome && !r.heldUp);
  // Westbound held at Truckee (mi 65): held back to DLI, the previous station coming home.
  assert.deepEqual(miles(r.segs).filter(g => g[2] === 4), [[62, 65, 4]]);
  assert.ok(Array.from(r.upSegs).every(g => g.s !== 4));
});

test("a detour over Donner Pass Road (old US-40) isn't shown (2026-12-29)", async () => {
  // TomTom's drive up that day: SR-49 → SR-20 → I-80, then off I-80 at Soda Springs onto Donner Pass Road to Donner
  // Lake, which is no way around I-80 in winter. The Worker's roads (numbered highways from TomTom's turns) left it out.
  const { readFileSync } = await import('node:fs');
  data.areaRoads = JSON.parse(readFileSync(new URL('../tahoe-roads.json', import.meta.url), 'utf8'));
  data.areaRoads.forEach(r => { r.area = true; page.prepRoute(r); });
  page.matchRoads();
  data.drive = { northstar: { up: fixture('drive-northstar-up-2026-12-29.json') } };
  const d = page.drv('northstar', 'up');
  assert.equal(d.detour, true);
  assert.deepEqual(Array.from(d.hits.avoid), ['old40']);
  assert.equal(page.detourBlocked(d), true);
  // The card keeps the usual way's time, with no detour after it.
  const html = page.driveHtml(r, 'up');
  assert.match(html, /2 h 44 min/);
  assert.doesNotMatch(html, /detour via/);
  data.areaRoads = null;  // as the other tests here had it
  data.drive = null;
});
