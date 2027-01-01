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

// From PR-Agent's review of #30: an abbreviated month ending a "sentence", words starting like a month, and times.
test('abbreviated months, month-like words and times', () => {
  const slide = Title => ({ Slides: [{ Title, IsActive: true }] });
  assert.deepEqual(closures(slide('Northstar closed Dec. 30 due to storm'), 'Northstar', NOW).map(x => x.date), ['2026-12-30']);
  assert.deepEqual(datesIn('The mountain will be closed, maybe 2 days', NOW), []);
  assert.deepEqual(datesIn('closed marking 3 lanes', NOW), []);
  assert.deepEqual(datesIn('closed 12/31 to 4 pm', NOW), ['2026-12-31']);
  assert.deepEqual(datesIn('closed 12/31 to 9:00 AM', NOW), ['2026-12-31']);
  // Real month names still count (each in the year nearest the 2026-12-29 read).
  assert.deepEqual(datesIn('closed Sept 3 and May 2', NOW), ['2026-09-03', '2027-05-02']);
});

test('a reopening date in the same sentence stays open', () => {
  const slide = Title => ({ Slides: [{ Title, IsActive: true }] });
  assert.deepEqual(closures(slide('Northstar will be closed 12/30, reopening Thursday 12/31.'), 'Northstar', NOW).map(x => x.date), ['2026-12-30']);
  assert.deepEqual(closures(slide('Heavenly is closed 12/30 and will open 12/31'), 'Heavenly', NOW).map(x => x.date), ['2026-12-30']);
});

test('"through" counts from today in Pacific time, PDT included', () => {
  // 12:30 AM PDT on 4/1 is 7:30 UTC; a fixed UTC−8 made it still 3/31 and added that day.
  assert.deepEqual(datesIn('closed through 4/2', Date.parse('2027-04-01T00:30:00-07:00')), ['2027-04-01', '2027-04-02']);
});

test('an explicit year is kept', () => {
  assert.deepEqual(datesIn('Northstar closed 12/30/2025', NOW), ['2025-12-30']);
  assert.deepEqual(datesIn('Northstar closed 12/30/25', NOW), ['2025-12-30']);
  assert.deepEqual(datesIn('closed 2/30/2027', NOW), []);
  assert.deepEqual(datesIn('Northstar closed December 30, 2025', NOW), ['2025-12-30']);
  assert.deepEqual(datesIn('Northstar closed Dec. 30, 2025', NOW), ['2025-12-30']);
  assert.deepEqual(datesIn('closed Dec 30 1500 hrs', NOW), ['2026-12-30']);
  // No year: a day the month doesn't have is dropped, not rolled over.
  assert.deepEqual(datesIn('closed 4/31', NOW), []);
  assert.deepEqual(datesIn('closed 2/30', NOW), []);
  assert.deepEqual(datesIn('closed 4/30–31', NOW), ['2027-04-30']);
  // 2/29 only in a leap year: none of 2025–2027 has one, while in February 2028 it's that week.
  assert.deepEqual(datesIn('closed 2/29', NOW), []);
  assert.deepEqual(datesIn('closed 2/29', Date.parse('2028-02-20T12:00:00-08:00')), ['2028-02-29']);
  assert.deepEqual(datesIn('closed 12/31/2026 - 1/1/2027', NOW), ['2026-12-31', '2027-01-01']);
});

test('dash entities in the slide HTML', () => {
  const slide = Body => ({ Slides: [{ Title: 'Storm update', Body, IsActive: true }] });
  assert.deepEqual(closures(slide('<p>Northstar will be closed December 30&ndash;31.</p>'), 'Northstar', NOW).map(x => x.date), ['2026-12-30', '2026-12-31']);
  assert.deepEqual(closures(slide('<p>Northstar will be closed 12/30&#8211;1/1.</p>'), 'Northstar', NOW).map(x => x.date), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assert.deepEqual(closures(slide('<p>Northstar will be closed 12/30&#x2014;12/31.</p>'), 'Northstar', NOW).map(x => x.date), ['2026-12-30', '2026-12-31']);
  // A malformed entity stays as it is instead of throwing.
  assert.deepEqual(closures(slide('<p>Northstar will be closed 12/30 &#99999999;</p>'), 'Northstar', NOW).map(x => x.date), ['2026-12-30']);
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

// 2026-12-30: during the closure Kirkwood replaced "Kirkwood Mountain Closed 12/30" with "27in and counting … in an
// attempt to open 12/31", and the Worker dropped today's closure. One read earlier holds until the day is over.
test('a closure for today stays after its slide comes down', async () => {
  const { keepToday, openings } = await import('../worker/src/notices.js');
  const before = closures(fixture('hero-kirkwood-2026-12-29.json'), 'Kirkwood', NOW);
  const DAY = Date.parse('2026-12-30T12:30:00-08:00'), hero = fixture('hero-kirkwood-2026-12-30.json');
  const now = closures(hero, 'Kirkwood', DAY);
  assert.deepEqual(now, []);
  const opens = openings(hero, DAY);
  assert.deepEqual(opens, ['2026-12-31']);
  // 0 of 13 lifts open that day; a failed terrain read (null) keeps it too.
  assert.deepEqual(keepToday(now, before, opens, 0, DAY).map(c => c.date), ['2026-12-30']);
  assert.deepEqual(keepToday(now, before, opens, null, DAY).map(c => c.date), ['2026-12-30']);
  // Let go once a lift opens or a slide says it opens today, and gone the next day.
  assert.deepEqual(keepToday(now, before, opens, 2, DAY), []);
  const reopen = { Slides: [{ Title: 'Kirkwood is open today!', IsActive: true }] };
  assert.deepEqual(keepToday([], before, openings(reopen, DAY), 0, DAY), []);
  assert.deepEqual(keepToday(now, before, opens, 0, Date.parse('2026-12-31T08:00:00-08:00')), []);
  // A closure ahead isn't kept once its slide is gone (it can be called off), and a failed read stays null.
  assert.deepEqual(keepToday([], before, [], 0, NOW), []);
  assert.equal(keepToday(null, before, [], 0, DAY), null);
});

// The same day with no earlier read to keep: the slide says Kirkwood opens 12/31, lift hours (9–4) started, 0 lifts open.
test('closed today when the resort says it opens a later day and no lift is open', async () => {
  const { openingNotice, closedToday } = await import('../worker/src/notices.js');
  const hero = fixture('hero-kirkwood-2026-12-30.json'), at = t => Date.parse(`2026-12-30T${t}:00-08:00`);
  const later = openingNotice(hero, 'Kirkwood', at('12:30'));
  assert.equal(later.date, '2026-12-31');
  assert.equal(later.title, '27" of snow and counting');
  assert.deepEqual(closedToday([], later, 0, ['09:00', '16:00'], at('12:30')).map(c => c.date), ['2026-12-30']);
  // Not before an hour into lift hours (a storm delay), with a lift open, or without the resort's word.
  assert.deepEqual(closedToday([], later, 0, ['09:00', '16:00'], at('09:45')), []);
  assert.deepEqual(closedToday([], later, 1, ['09:00', '16:00'], at('12:30')), []);
  assert.deepEqual(closedToday([], null, 0, ['09:00', '16:00'], at('12:30')), []);
  // "Timber Creek beginner terrain … is open" and the 12/29 slides (closed 12/30, no opening) aren't one.
  assert.equal(openingNotice({ Slides: [{ Title: 'New lodge opening 12/31', IsActive: true }] }, 'Kirkwood', at('12:30')), null);
  assert.equal(openingNotice(fixture('hero-northstar-2026-12-29.json'), 'Northstar', NOW)?.date ?? null, null);
  // An opening today doesn't make today closed.
  assert.deepEqual(closedToday([], { ...later, date: '2026-12-30' }, 0, ['09:00', '16:00'], at('12:30')), []);
});

// 2026-12-31, the day after the storm closure: all three posted what the day would be like, and the notices for the day
// itself had gone missing (only later days counted). Northstar and Kirkwood name the day; Heavenly's has no date, so it's
// about today.
test("each resort's opening notice on the day it's about", async () => {
  const { openingNotice } = await import('../worker/src/notices.js');
  const DAY = Date.parse('2026-12-31T08:00:00-08:00'), read = (id, name) => openingNotice(fixture(`hero-${id}-2026-12-31.json`), name, DAY);
  const n = read('northstar', 'Northstar'), h = read('heavenly', 'Heavenly'), k = read('kirkwood', 'Kirkwood');
  assert.deepEqual([n.date, n.delays], ['2026-12-31', true]);
  assert.match(n.text, /delays are expected/);
  assert.deepEqual([h.date, h.delays], [null, true]);
  assert.match(h.text, /anticipate delayed openings/);
  assert.deepEqual([k.date, k.delays], ['2026-12-31', true]);
  // Gone the next day; a past date isn't today's notice.
  assert.equal(openingNotice(fixture('hero-kirkwood-2026-12-31.json'), 'Kirkwood', Date.parse('2027-01-01T08:00:00-08:00')), null);
});

// 2026-12-31 evening: Northstar's "Happy New Year!" slide expects delays from its operations teams' storm recovery,
// like Heavenly's, but never says "open", which the undated rule needed; only Heavenly's card had the flag.
test("an undated delay notice counts at every resort, with or without the words open or delay", async () => {
  const { openingNotice } = await import('../worker/src/notices.js');
  const DAY = Date.parse('2026-12-31T17:00:00-08:00'), slide = (Title, Body) => ({ Slides: [{ Title, Body, IsActive: true }] });
  const n = openingNotice(fixture('hero-northstar-2026-12-31-pm.json'), 'Northstar', DAY);
  assert.deepEqual([n.date, n.delays, n.title], [null, true, 'Happy New Year!']);
  assert.match(n.text, /expect some delays as our operations teams/);
  // The same words count for any resort's name.
  for (const name of ['Northstar', 'Heavenly', 'Kirkwood'])
    assert.equal(openingNotice(slide('Happy New Year!', `Celebrate at ${name}! Please expect some delays as our operations teams continue their storm recovery work.`), name, DAY)?.delays, true, name);
  // Kirkwood's the same evening asks for patience instead of saying "delays", which means the same.
  const k = openingNotice(fixture('hero-kirkwood-2026-12-31-pm.json'), 'Kirkwood', DAY);
  assert.deepEqual([k.date, k.delays], [null, true]);
  assert.match(k.text, /Be patient with us/);
  for (const body of ['Please bear with us as our teams open lifts.', 'Thank you for your patience while we open terrain.'])
    assert.equal(openingNotice(slide('Storm update', body), 'Heavenly', DAY)?.delays, true, body);
  // Delays on the roads aren't the mountain's, lift tickets or not (review of the PR).
  assert.equal(openingNotice(slide('Drive safe', 'Expect delays on I-80 and chain controls over Donner Summit.'), 'Northstar', DAY), null);
  assert.equal(openingNotice(slide('Drive safe', 'Expect delays on I-80. Buy lift tickets in advance and save.'), 'Northstar', DAY), null);
  // Patience is only a delay when it's asked for now, in a slide that doesn't deny delays.
  for (const body of ['Thank you for your patience during the storm. All lifts are open with no delays expected.',
    'Ski with patience on open terrain.', 'Be patient in lift lines; no delays are expected.'])
    assert.equal(openingNotice(slide('Storm update', body), 'Heavenly', DAY), null, body);
});

test('no delayed-opening flag for denied delays or a closed resort (review of 2026-12-31)', async () => {
  const { openingNotice } = await import('../worker/src/notices.js');
  const DAY = Date.parse('2026-12-31T08:00:00-08:00'), slide = (Title, Body) => ({ Slides: [{ Title, Body, IsActive: true }] });
  assert.equal(openingNotice(slide('Lifts open on time', 'No delays expected this morning, the mountain is open.'), 'Heavenly', DAY), null);
  assert.equal(openingNotice(slide('Storm update', "Delays aren't expected. We open at 9."), 'Heavenly', DAY), null);
  assert.equal(openingNotice(slide('Storm update', 'Heavenly is closed today. Expect delayed openings once we reopen.'), 'Heavenly', DAY), null);
  for (const body of ["Heavenly won't be delayed. We open at 9.", "We don't expect any delays. We open at 9.", 'Lifts will not be delayed. We open at 9.'])
    assert.equal(openingNotice(slide('Storm update', body), 'Heavenly', DAY), null, body);
  // Other negations beside a real delay still count.
  for (const body of ['Some lifts will not open on time, so expect delays.', "Upper terrain isn't ready; expect delayed openings.",
    'No upper-mountain access yet, expect significant delays.', 'Expect delays as not all lifts are ready.',
    'Expect delays and not full terrain yet.', 'Lifts are delayed and not yet open.', 'Terrain is not ready yet delays are likely.'])
    assert.equal(openingNotice(slide('Opening update', body), 'Heavenly', DAY)?.delays, true, body);
  // A dated opening keeps its date but says no delays.
  const n = openingNotice(slide('Northstar will open 12/31', 'Delays are not expected.'), 'Northstar', DAY);
  assert.deepEqual([n.date, n.delays], ['2026-12-31', false]);
});
