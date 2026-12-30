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
