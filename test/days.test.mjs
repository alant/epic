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

// 2026-12-30: all three resorts closed for the storm, and today's button said "⛔ blackout" (the holiday blackout)
// once Kirkwood took its closure slide down. Every resort closed says so instead.
test('the day picker says which resorts are closed', () => {
  // On 12/30 itself: the holiday blackout this checks ended 12/31.
  const page = loadPage({ elements: ['days'], now: Date.parse('2026-12-30T12:00:00-08:00') });
  page.data.wx = null;
  const [today] = Array.from(page.availableDays());
  const closed = ids => { page.data.resorts = Object.fromEntries(page.RESORTS.map(r => [r.id, { closed: ids.includes(r.id) ? [{ date: today, title: `${r.name} Closed`, text: '' }] : [] }])); };
  const button = () => page.el.days.innerHTML.split('</button>')[0];
  closed(page.RESORTS.map(r => r.id));
  page.renderAll();
  assert.match(button(), /🚫 closed/);
  assert.doesNotMatch(button(), /⛔/);
  // Some closed: 🚫 and their badges, like a partial blackout, which then names only the resorts still open (12/30 is a
  // holiday blackout for the local passes, so Kirkwood's ⛔ follows).
  closed(['northstar', 'heavenly']);
  page.renderAll();
  assert.doesNotMatch(button(), /🚫 closed/);
  assert.match(button(), /title="Closed at Northstar, Heavenly">🚫/);
  assert.match(button(), /title="Blackout at Kirkwood">⛔/);
  closed([]);
  page.renderAll();
  assert.doesNotMatch(button(), /🚫/);
  assert.match(button(), /⛔ blackout/);
});

// 2026-12-30, closed for the storm: Kirkwood's site said it would try to open 12/31 with significant delays. Tomorrow's
// card says so, with the blackout flag still under it; today's and other days' don't.
test("the card for the day a resort plans to open says so", () => {
  const page = loadPage({ elements: ['days', 'cards'] });
  page.data.wx = null;
  const [today, tomorrow] = Array.from(page.availableDays());
  page.data.resorts = Object.fromEntries(page.RESORTS.map(r => [r.id, { closed: [] }]));
  page.data.resorts.kirkwood.opening = { date: tomorrow, title: '27" of snow and counting',
    text: 'Kirkwood will be working tirelessly in an attempt to open 12/31. Expect significant delays as teams work to get dug out and operational.' };
  const card = id => page.el.cards.innerHTML.split('<article').find(a => a.includes(`--${id})`));
  page.state.day = tomorrow;
  page.renderAll();
  assert.match(card('kirkwood'), /⏳ Kirkwood plans to open \w+</);
  assert.match(card('kirkwood'), /Expect significant delays/);
  assert.doesNotMatch(card('northstar'), /plans to open/);
  page.state.day = today;
  page.renderAll();
  assert.doesNotMatch(card('kirkwood'), /plans to open/);
});

// 2026-12-31: on the day itself, Northstar's dated notice ("delays are expected") and Heavenly's undated one ("anticipate
// delayed openings") go on today's card; Heavenly's isn't on tomorrow's.
test("today's card shows the resort's delay notice", () => {
  const page = loadPage({ elements: ['days', 'cards'] });
  page.data.wx = null;
  const [today, tomorrow] = Array.from(page.availableDays());
  page.data.resorts = Object.fromEntries(page.RESORTS.map(r => [r.id, { closed: [] }]));
  page.data.resorts.northstar.opening = { date: today, title: 'Thursday, December 31', text: 'Northstar will open for skiing & riding on Thursday, December 31. … delays are expected.', delays: true };
  page.data.resorts.heavenly.opening = { date: null, title: 'Getting the Mountain Ready for You!', text: 'Please anticipate delayed openings as our teams continue their work.', delays: true };
  const card = id => page.el.cards.innerHTML.split('<article').find(a => a.includes(`--${id})`));
  page.state.day = today;
  page.renderAll();
  assert.match(card('northstar'), /⏳ Northstar plans to open Today, with delays/);
  assert.match(card('heavenly'), /⏳ Heavenly expects a delayed opening Today/);
  assert.match(card('heavenly'), /anticipate delayed openings/);
  page.state.day = tomorrow;
  page.renderAll();
  assert.doesNotMatch(card('heavenly'), /delayed opening/);
  assert.doesNotMatch(card('northstar'), /plans to open/);
});
