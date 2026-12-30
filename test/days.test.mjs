import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './harness.mjs';

// 2026-12-30: Open-Meteo answered 429 (daily limit) and the ski-day picker vanished, since its days came only from the
// forecast. Without one it offers the next 10 days.
test('the day picker has 10 days without a forecast', () => {
  const page = loadPage();
  page.data.wx = null;
  const days = Array.from(page.availableDays());
  assert.equal(days.length, 10);
  assert.equal(new Set(days).size, 10);
  assert.deepEqual(days, [...days].sort());
});
