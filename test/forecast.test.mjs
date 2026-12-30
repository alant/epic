import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadPage } from './harness.mjs';

// The Worker fetches the forecast with its own copy of the page's query (FORECAST_QUERY) and sends it back with the
// answer; the page uses the answer only if it's for its own query, and otherwise calls Open-Meteo itself. So a change
// to the points or variables on one side only would quietly send every visitor to Open-Meteo directly.
test("the Worker's FORECAST_QUERY is the page's forecast request", () => {
  const worker = readFileSync(new URL('../worker/src/index.js', import.meta.url), 'utf8');
  const m = worker.match(/^const FORECAST_QUERY = '([^']*)';$/m);
  assert.ok(m, 'FORECAST_QUERY not found in worker/src/index.js');
  assert.equal(m[1], loadPage().wxQuery());
});

// A copy the Worker kept after Open-Meteo failed is hours old by its own time (loaded.wx), but the page just got it:
// tick() mustn't reload the weather every minute because of that (it once scheduled on loaded.wx).
test('tick() schedules the weather on when the page got it, not how old the forecast is', () => {
  const page = loadPage();
  page.busy.wx = false;
  page.loaded.wx = Date.now() - 3 * 3600e3;
  page.setWxOkAt(Date.now());
  page.tick();
  assert.equal(page.busy.wx, false);
  page.setWxOkAt(Date.now() - 16 * 60e3);
  page.tick();
  assert.ok(page.busy.wx, 'a forecast the page got 16 minutes ago is refreshed');
});

// A kept copy is used, but reported, so the Refresh button doesn't call it up to date.
test('a forecast the Worker kept after a failure is used and reported', async () => {
  let page;
  const answer = () => ({ query: page.wxQuery(), res: [], fetched: 1, errors: ['Open-Meteo: HTTP 429 (Daily API request limit exceeded.)'] });
  page = loadPage({ fetch: url => String(url).includes('/v1/forecast') ? Promise.resolve({ ok: true, json: async () => answer() }) : new Promise(() => {}) });
  // The page's own first load asks too (and reports this answer's empty `res`): let it finish first.
  await new Promise(r => setImmediate(r));
  const before = page.lastFailAt();
  await new Promise(r => setTimeout(r, 2));
  const { at } = await page.workerWx(page.wxQuery(), false);
  assert.equal(at, 1);
  assert.ok(page.lastFailAt() > before);
});

// While Open-Meteo has this visitor waiting (a 429), a stale forecast is still retried every minute through the Worker,
// which doesn't use the visitor's quota, without re-running NWS and SNOTEL (they keep their 15-minute round).
test('during the 429 wait, the minute retry asks the Worker only', async () => {
  const asked = [];
  const page = loadPage({ fetch: url => { asked.push(String(url)); return new Promise(() => {}); } });
  await new Promise(r => setImmediate(r));
  asked.length = 0;
  page.busy.wx = false;
  page.setWx(true, Date.now() + 3600e3);
  page.setWxOkAt(Date.now() - 20 * 60e3);
  page.setWxRoundAt(Date.now() - 60e3);
  page.tick();
  await new Promise(r => setImmediate(r));
  assert.ok(asked.some(u => u.includes('/v1/forecast')), 'the Worker is asked');
  assert.ok(!asked.some(u => /weather\.gov|wcc\.sc\.egov/.test(u)), 'NWS and SNOTEL wait for their round');
});
