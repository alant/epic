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

// The fallback above was in place, but renderAll() still drew the picker only with a forecast, so it stayed empty.
test('renderAll() draws the day picker without a forecast', () => {
  const page = loadPage({ elements: ['days'] });
  page.data.wx = null;
  page.renderAll();
  const html = page.el.days.innerHTML;
  assert.equal(typeof html, 'string');
  assert.equal((html.match(/<button /g) || []).length, 10);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
});

// Without a forecast the 10-day grid says why instead of vanishing.
test('the 10-day grid says why it is empty', () => {
  const page = loadPage({ elements: ['grid'] });
  page.data.wx = null;
  page.renderAll();
  assert.match(page.el.grid.innerHTML, /Loading…/);
  page.setWx(true);
  page.renderAll();
  assert.match(page.el.grid.innerHTML, /Open-Meteo didn&#39;t answer\. Trying again every minute\./);
  page.setWx(true, Date.now() + 3600e3);
  page.renderAll();
  assert.match(page.el.grid.innerHTML, /free limit for this network is used up \(HTTP 429\)\. Trying again at \d/);
});
