// Resort closures from the hero slides on each resort's home page (worker/src/notices.js), against the slides all
// three posted on 2026-12-29 for the next day, which neither the snow report nor the terrain page carried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closures, datesIn } from '../worker/src/notices.js';
import { fixture } from './harness.mjs';

const NOW = Date.parse('2026-12-29T18:00:00-08:00');

test('all three closed on 2026-12-30', () => {
  for (const [id, name, title] of [['northstar', 'Northstar', 'Northstar Closed Wednesday 12/30'], ['heavenly', 'Heavenly', 'Heavenly Closed 12/30 Due to Winter Storm'],
    ['kirkwood', 'Kirkwood', 'Kirkwood Mountain Closed 12/30']]) {
    const c = closures(fixture(`hero-${id}-2026-12-29.json`), name, NOW);
    assert.deepEqual(c.map(x => x.date), ['2026-12-30'], id);
    assert.equal(c[0].title, title);
  }
  // The pass slides ("BUY EARLY & SAVE") and Kirkwood's "Fresh Snow making for Soft Turns!!!" add nothing.
});

test('only the resort itself being closed, and only with a date', () => {
  const slide = (Title, Body = '') => ({ Slides: [{ Title, Body, IsActive: true }] });
  assert.deepEqual(closures(slide('Heavenly is closed tomorrow due to high winds'), 'Heavenly', NOW), []);
  assert.deepEqual(closures(slide('Gondola closed 12/30 for maintenance'), 'Heavenly', NOW), []);
  assert.deepEqual(closures(slide('Storm update', '<p>The mountain will remain closed through 1/1.</p>'), 'Heavenly', NOW).map(x => x.date), ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']);
  assert.deepEqual(closures(slide('Northstar will be closed December 30–31'), 'Northstar', NOW).map(x => x.date), ['2026-12-30', '2026-12-31']);
  assert.deepEqual(closures({ Slides: [{ Title: 'Kirkwood Closed 12/30', IsActive: false }] }, 'Kirkwood', NOW), []);
});

test('dates', () => {
  assert.deepEqual(datesIn('closed 12/30 - 1/1', NOW), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assert.deepEqual(datesIn('closed on Wednesday, December 30', NOW), ['2026-12-30']);
  // Read on 1/2, 12/30 is the year before.
  assert.deepEqual(datesIn('closed 12/30', Date.parse('2027-01-02T08:00:00-08:00')), ['2026-12-30']);
});

test("the card's flag, for that day only", async () => {
  const { loadPage } = await import('./harness.mjs');
  const page = loadPage(), r = page.RESORTS.find(x => x.id === 'northstar');
  page.data.resorts = { northstar: { closed: closures(fixture('hero-northstar-2026-12-29.json'), 'Northstar', NOW) } };
  assert.match(page.closedFlag(r, '2026-12-30'), /🚫 Northstar closed .*Northstar Closed Wednesday 12\/30<\/b> Northstar will be closed on Wednesday/s);
  assert.match(page.closedFlag(r, '2026-12-30'), /href="https:\/\/www\.northstarcalifornia\.com\/"/);
  assert.equal(page.closedFlag(r, '2026-12-31'), '');
  // An answer from before the Worker read home pages has no `closed`.
  page.data.resorts = { northstar: {} };
  assert.equal(page.closedOn('northstar', '2026-12-30'), null);
});
