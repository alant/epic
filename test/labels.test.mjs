// The other ski areas' labels (placeOtherLabels()), on boxes measured in headless Chrome on the camera map, Heavenly picked, 390 px wide, 2026-12-30 (map-relative px).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './harness.mjs';

const page = loadPage();
const box = (l, t, r, b) => ({ getBoundingClientRect: () => ({ left: l, top: t, right: r, bottom: b }) });
const marker = ([l, r, t, b], pill) => ({ ...box(l, t, r, b), classList: { contains: () => false }, querySelector: s => s === '.resortpin' && pill ? box(l, t, r, b) : null });
const other = ([l, r, t, b], w, h) => {
  const span = { offsetWidth: w, offsetHeight: h, style: {}, on: false, classList: { toggle(_, on) { span.on = on; } } };
  const el = { ...box(l, t, r, b), querySelector: s => s === 'i' ? box(l, t, r, b) : s === 'span' ? span : null };
  return { k: { getElement: () => el }, span, at: () => ({ l: l + parseFloat(span.style.left), t: t + parseFloat(span.style.top), w, h }) };
};
const fakeMap = markers => ({ getContainer: () => box(0, 0, 358, 360), getPane: () => ({ children: markers }) });
const PILLS = { Heavenly: [274, 340, 127, 147], Kirkwood: [242, 308, 209, 229] };
const PINS = [[283, 307, 203, 227], [186, 204, 204, 222], [160, 182, 178, 200], [166, 188, 180, 202], [227, 249, 174, 196],
  [249, 271, 166, 188], [261, 283, 163, 185], [273, 295, 165, 187], [275, 297, 152, 174], [278, 300, 150, 172]];
const overlaps = (a, [l, r, t, b]) => a.l < r && l < a.l + a.w && a.t < b && t < a.t + a.h;

test("Sierra-at-Tahoe's label fits between the camera pins and Kirkwood's pill (2026-12-30)", () => {
  // Its one spot, 3 px below the dot running right, touches the box corners of camera pin 24 and of a 🚧 sticking out
  // above Kirkwood's pill, but not the round markers themselves.
  const sierra = other([265, 277, 174, 186], 83, 13);
  page.placeOtherLabels(fakeMap([...Object.values(PILLS).map(p => marker(p, true)), ...PINS.map(p => marker(p))]), [sierra.k]);
  assert.ok(sierra.span.on);
  const at = sierra.at();
  assert.ok(at.t >= 186 && at.t <= 190, `just below the dot, at ${at.t}`);
  assert.ok(!Object.values(PILLS).some(p => overlaps(at, p)));
});

test('a label with no room but off the right edge is cut off there: "Diamond Pe" (2026-12-30)', () => {
  // Northstar's pill on the left, Mt. Rose's dot above, Palisades Tahoe's label below.
  const diamond = other([306, 318, 24, 36], 75, 13);
  page.placeOtherLabels(fakeMap([marker([227, 295, 14, 34], true), marker([316, 328, -1, 11]), marker([241, 325, 43, 55])]), [diamond.k]);
  assert.ok(diamond.span.on);
  assert.equal(diamond.at().l, 321);
  // Too little of it would show past the dot's left edge: left out.
  const tight = other([340, 352, 24, 36], 75, 13);
  page.placeOtherLabels(fakeMap([marker([227, 338, 14, 34], true), marker([241, 357, 43, 55]), marker([260, 357, 0, 22])]), [tight.k]);
  assert.ok(!tight.span.on);
});

test("Sierra-at-Tahoe's label touches but clears pin 24 and the 🚧 over Kirkwood's pill (2026-12-31)", () => {
  // Measured at 393 px wide: the only room is just below the dot running right, between camera pin 24 above and a 🚧
  // above Kirkwood's pill below, 1 px short with a 1 px margin round them.
  const pills = [[275, 341, 127, 147], [243, 309, 209, 229]];
  const pins = [[228, 250, 174, 196], [250, 272, 166, 188], [262, 284, 163, 185], [274, 296, 165, 187], [276, 298, 152, 174],
    [279, 301, 150, 172], [252, 276, 118, 142], [291, 315, 201, 225], [236, 260, 224, 248], [187, 205, 204, 222]];
  const sierra = other([266, 278, 174, 186], 83, 13);
  page.placeOtherLabels(fakeMap([...pills.map(p => marker(p, true)), ...pins.map(p => marker(p))]), [sierra.k]);
  assert.ok(sierra.span.on);
  const at = sierra.at();
  assert.ok(at.t >= 186 && at.t <= 189, `just below the dot, at ${at.t}`);
  assert.ok(!pills.some(p => overlaps(at, p)));
});
