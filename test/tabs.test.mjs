import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes } from './harness.mjs';

// The route tabs are a pick-one list: a radiogroup whose picked route is checked and the only tab stop, each led by a
// radio circle (2027-01-01: on phones the old toggle-button chips didn't read as a switch for the card below).
test('the route tabs render as radios, one checked', () => {
  const page = loadPage({ elements: ['tabs'] });
  page.setRoutes(routes());
  page.state.route = 'heavenly';
  page.renderTabs();
  const html = page.el.tabs.innerHTML;
  const btns = html.match(/<button [^>]*>/g);
  assert.equal(btns.length, 3);
  assert.ok(btns.every(b => /role="radio"/.test(b)));
  assert.equal((html.match(/<span class="radio" aria-hidden="true"><\/span>/g) || []).length, 3);
  assert.deepEqual(btns.filter(b => /aria-checked="true"/.test(b)).map(b => b.match(/data-route="([^"]+)"/)[1]), ['heavenly']);
  assert.deepEqual(btns.map(b => b.match(/tabindex="(-?\d)"/)[1]), ['-1', '0', '-1']);
  assert.doesNotMatch(html, /aria-pressed/);
});
