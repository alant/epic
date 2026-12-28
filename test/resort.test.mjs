import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './harness.mjs';

// Before opening (2026-12-28, 6:47 AM) no lift runs: the card still shows the count, with the lift hours, so a 0
// reads as outside hours rather than the row going missing.
test('lift count and hours show when no lift is open', () => {
  const page = loadPage(), r = page.RESORTS.find(r => r.id === 'kirkwood');
  page.data.resorts = { kirkwood: { terrain: { lifts: [0, 13], trails: [0, 84], open: 0, hold: [], areas: [], hours: ['09:00', '16:00'] } } };
  assert.match(page.resortHtml(r), /Lifts 0\/13 open<\/span> · <span>lift hours 9am–4pm/);
  page.data.resorts.kirkwood.terrain.hours = ['08:30', '16:00'];
  assert.match(page.resortHtml(r), /lift hours 8:30am–4pm/);
  // Too few lifts listed their times (Heavenly, Dec 2026): just the count.
  page.data.resorts.kirkwood.terrain.hours = null;
  assert.match(page.resortHtml(r), /<span>Lifts 0\/13 open<\/span><\/div>/);
});

test('lift spans for the # note', () => {
  const page = loadPage();
  assert.equal(page.liftSpan(['07:45', '20:00']), '7:45am–8pm');
  assert.equal(page.liftSpan(['10:00', '15:30']), '10am–3:30pm');
  assert.equal(page.liftSpan(['', '16:00']), null);
});

// What Caltrans says opens by itself only for items that bind cars too (2026-12-28: the I-80 brake check binds trucks).
test('truck-only Caltrans items', () => {
  const { truckOnly } = loadPage();
  assert.equal(truckOnly('All westbound trucks are required to stop at the brake check area 0.5 mi west of Nyack (Placer Co) - To reduced the risk of brake fires'), true);
  assert.equal(truckOnly('**Trucks are advised to use an alternate route'), true);
  assert.equal(truckOnly('Chains are required on all vehicles except 4-wheel-drive vehicles with snow tires on all 4 wheels from Bliss State Park to Sierraville'), false);
  assert.equal(truckOnly('Is closed from 3.5 mi east of Silver Lake to Kirkwood /Carson Spur/'), false);
});

// A district feed that never loaded makes that route's lists "unavailable", not "(0)" or "No chain controls right
// now": SR-88 is district 10, the other highways district 3.
test('feed gaps by district', () => {
  const { feedGap, feedCache } = loadPage();
  feedCache.lcs3 = [];
  assert.deepStrictEqual(Array.from(feedGap({ highways: ['US-50', 'SR-89', 'SR-88'] }, 'lcs')), ['SR-88']);
  assert.deepStrictEqual(Array.from(feedGap({ highways: ['I-80', 'SR-267'] }, 'lcs')), []);
  assert.deepStrictEqual(Array.from(feedGap({ highways: ['I-80', 'SR-267'] }, 'cc')), ['I-80', 'SR-267']);
});
