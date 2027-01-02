// Kirkwood's other way in (kirkwood-east, `alt` in routes.json): no tab of its own, shown on Kirkwood's card only while
// SR-88 is shut. Against Caltrans data saved on 2026-12-26, when SR-88 was closed from Dew Drop to Red Lake Road.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const { data } = page;
// The 2026-12-26 chain controls, without its closed checkpoints unless `closed`, plus a closure from Caltrans' text
// (`road`) or the lane closure feed (`lcs`).
const OPEN = c => !/CLOSED|^RC$|^HT$/.test(c.statusData?.status);
function roads(road, lcs = [], closed = !!lcs.length) {
  page.setRoutes(routes());
  const cc = fixture('cc-d10-2026-12-26.json').filter(c => closed || OPEN(c));
  Object.assign(data, { cc, lcs, cctv: [], cms: [], road, drive: null });
  page.matchRoads();
  return data.routes.find(r => r.id === 'kirkwood');
}

test('the other way in has no tab', () => {
  page.setRoutes(routes());
  assert.deepEqual(Array.from(data.routes, r => r.id), ['northstar', 'heavenly', 'kirkwood']);
  assert.deepEqual(Array.from(data.alts, r => r.id), ['kirkwood-east']);
});

test("Kirkwood's card offers the way in from the east while the Carson Spur is closed", () => {
  // 2026-12-27: Caltrans' text had SR-88 closed from 3.5 mi east of Silver Lake to Kirkwood, west of the resort only.
  const kirkwood = roads(fixture('road-sr88-2026-12-27.json'));
  assert.equal(kirkwood.closedUp, true);
  assert.equal(page.altShown(kirkwood)?.id, 'kirkwood-east');
  // It gets its own chain levels and drive time, like a route, and that closure doesn't touch it.
  const alt = data.alts[0];
  assert.ok(alt.controls.length > 0);
  assert.equal(alt.closedUp, false);
  data.drive = { 'kirkwood-east': { up: { minutes: 160, typical: 150, miles: 89 } } };
  assert.match(page.driveHtml(alt, 'up'), /2 h 40 min/);
});

test('on 2026-12-26 the closure ran past Kirkwood over Carson Pass, so the way in from the east was closed too and is not offered', () => {
  const kirkwood = roads(null, fixture('lcs-d10-2026-12-26.json'));
  assert.equal(kirkwood.closedUp, true);
  assert.equal(data.alts[0].closedUp, true);
  assert.equal(page.altShown(kirkwood), null);
});

test('and only then', () => {
  // Without the closure and the closed checkpoints, SR-88 is open both ways.
  const kirkwood = roads(null);
  assert.equal(page.altShown(kirkwood), null);
  // TomTom finding no route counts too.
  data.drive = { kirkwood: { up: { error: 'TomTom: no route found (road closed?)', noRoute: true } } };
  assert.equal(page.altShown(kirkwood)?.id, 'kirkwood-east');
});

// 2027-01-01: SR-88 closed west of Silverlake and over the Carson Spur, and westbound at Woodfords. TomTom had no route
// to Kirkwood from the east either, though every Caltrans station from Luther Pass over Carson Pass was R0–R2 and none
// of those closures was on that way. Caltrans wins over TomTom, so the card offers it.
function jan1(drive = fixture('drive-kirkwood-2027-01-01.json')) {
  page.setRoutes(routes());
  Object.assign(page.feedCache, { lcs3: [], lcs10: [], cc3: [], cc10: [] });
  Object.assign(data, { cc: fixture('cc-sr88-89-us50-2027-01-01.json'), lcs: fixture('lcs-sr88-89-us50-2027-01-01.json'), cctv: [], cms: [],
    road: fixture('road-kirkwood-east-2027-01-01.json'), drive });
  page.matchRoads();
  return data.routes.find(r => r.id === 'kirkwood');
}

test('on 2027-01-01 TomTom found no way in from the east, but Caltrans had it open, so it is offered both ways', () => {
  const kirkwood = jan1(), alt = data.alts[0];
  assert.equal(kirkwood.closedUp, true);
  assert.equal(alt.closedUp, false);
  assert.equal(alt.closedHome, false);
  assert.equal(page.caltransQuiet(alt, 'up'), true);
  assert.deepEqual(Array.from(page.altDirs(kirkwood)), ['up', 'home']);
  // It says Caltrans has it open rather than a bare 🚧.
  assert.match(page.driveHtml(alt, 'up'), /Caltrans reports no closure; TomTom finds no way this way/);
  // SR-88's own closures still count on the way from Jackson.
  assert.equal(page.caltransQuiet(kirkwood, 'up'), false);
});

test("a lane closure ending at Kirkwood's turnoff from the west doesn't close the way home from the east (2027-01-01 evening)", () => {
  // SR-88 eastbound closed from Kit Carson Lodge (Silver Lake) to Kirkwood Meadows Drive: its end is on the way from the
  // east, its begin 1.5 km off it, and clipping it to that way's end closed Kirkwood Meadows Drive coming home.
  const kirkwood = jan1(), kit = fixture('lcs-kit-carson-2027-01-01.json');
  data.lcs = [...data.lcs, ...kit];
  page.matchRoads();
  const alt = data.alts[0];
  assert.ok(!alt.closures.some(x => kit.includes(x.c)));
  assert.equal(alt.closedHome, false);
  assert.deepEqual(Array.from(page.altDirs(kirkwood)), ['up', 'home']);
  // It's still Kirkwood's own, from Jackson, where both ends are on the route.
  assert.ok(kirkwood.closures.some(x => kit.includes(x.c)));
});

test('a Caltrans item on the way in from the east keeps it shut when TomTom finds no route', () => {
  const road = fixture('road-kirkwood-east-2027-01-01.json');
  road.highways['SR-89'][0].items.push('Traffic is being held at Luther Pass (Alpine Co) - Due to a spinout');
  jan1();
  data.road = road;
  assert.equal(page.caltransQuiet(data.alts[0], 'up'), false);
  assert.equal(page.altShown(data.routes.find(r => r.id === 'kirkwood')), null);
});

test('both maps draw the other way in, over a blue glow and under the picked route, only while it is offered', () => {
  // A Leaflet stand-in that records each line drawn.
  const lines = [], any = () => new Proxy(function () {}, { get: (_, k) => k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : any(), apply: () => any(), construct: () => any() });
  const L = new Proxy({}, { get: (_, k) => k === 'polyline' ? (pts, o) => { const l = { pts, o, addTo: () => l, bindTooltip: () => l }; lines.push(l); return l; } : any() });
  const p = loadPage({ L });
  p.setRoutes(routes());
  Object.assign(p.feedCache, { lcs3: [], lcs10: [], cc3: [], cc10: [] });
  Object.assign(p.data, { cc: fixture('cc-sr88-89-us50-2027-01-01.json'), lcs: fixture('lcs-sr88-89-us50-2027-01-01.json'), cctv: [], cms: [],
    road: fixture('road-kirkwood-east-2027-01-01.json'), drive: fixture('drive-kirkwood-2027-01-01.json') });
  p.matchRoads();
  const kirkwood = p.data.routes.find(r => r.id === 'kirkwood'), alt = p.data.alts[0];
  p.drawRoutes({}, kirkwood, []);
  const glow = lines.findIndex(l => l.pts === alt.line && l.o.weight === 14);
  assert.ok(glow >= 0, 'a glow along the whole way in from the east');
  const own = lines.filter(l => l.o.weight === 4);
  assert.ok(own.length > 0);
  // The picked route's casing comes after, so Kirkwood's own line stays on top.
  assert.ok(lines.findIndex(l => l.pts === kirkwood.line && l.o.weight === 10) > glow);
  // With SR-88 open, there is nothing to draw.
  lines.length = 0;
  p.data.drive = null;
  Object.assign(p.data, { cc: fixture('cc-sr88-89-us50-2027-01-01.json').filter(c => !/CLOSED|^RC$|^HT$/.test(c.statusData?.status)), lcs: [], road: { highways: {}, chp: [] } });
  p.matchRoads();
  assert.equal(p.mapAlt(kirkwood), null);
  p.drawRoutes({}, kirkwood, []);
  assert.ok(!lines.some(l => l.pts === alt.line));
});

test("going up, the last station's level stops at the resort's turnoff (2027-01-01)", () => {
  jan1();
  const alt = data.alts[0], last = alt.upSegs.at(-1), prev = alt.upSegs.at(-2);
  // Red Lake Creek's R2 runs over Carson Pass to the Kirkwood turnoff, not on along Kirkwood Meadows Drive.
  assert.equal(prev.s, 2);
  assert.equal(last.s, null);
  assert.equal(last.b, alt.len);
  assert.ok(alt.len - last.a > 1500 && alt.len - last.a < 4000);
  // It ends where coming home starts from, the same checkpoint.
  assert.ok(Math.abs(last.a - alt.homeSegs.at(-1).a) < 400);
});

test("a shut route's tab says its other way is open, only while it is offered (2027-01-01)", () => {
  const kirkwood = jan1();
  assert.match(page.altTab(kirkwood), /althint.*↪/);
  assert.match(page.altTab(kirkwood), /title="Other way in and home: US-50/);
  assert.equal(page.altTab(data.routes.find(r => r.id === 'heavenly')), '');
  // With SR-88 open, nothing.
  data.drive = null;
  Object.assign(data, { cc: data.cc.filter(c => !/CLOSED|^RC$|^HT$/.test(c.statusData?.status)), lcs: [], road: { highways: {}, chp: [] } });
  page.matchRoads();
  assert.equal(page.altTab(kirkwood), '');
});

test('the other way is offered only for the directions this way is shut and it is open', () => {
  // SR-88 open by Caltrans; TomTom finds no way up it only: offered going up only.
  const kirkwood = roads(null);
  data.drive = { kirkwood: { up: { noRoute: true }, home: { minutes: 100, miles: 57 } } };
  assert.deepEqual(Array.from(page.altDirs(kirkwood)), ['up']);
  assert.match(page.altTab(kirkwood), /title="Other way in: /);
  // Coming home only.
  data.drive = { kirkwood: { up: { minutes: 100, miles: 57 }, home: { noRoute: true } } };
  assert.deepEqual(Array.from(page.altDirs(kirkwood)), ['home']);
  assert.match(page.altTab(kirkwood), /title="Other way home: /);
  // Shut both ways, but the other way is shut going up too (TomTom, with a Caltrans hold on it): coming home only.
  data.road = { highways: { 'SR-89': [{ items: ['Traffic is being held at Luther Pass (Alpine Co) - Due to a spinout'] }] }, chp: [] };
  Object.assign(page.feedCache, { lcs3: [], lcs10: [] });
  data.drive = { kirkwood: { up: { noRoute: true }, home: { noRoute: true } }, 'kirkwood-east': { up: { noRoute: true }, home: { minutes: 160, miles: 89 } } };
  assert.deepEqual(Array.from(page.altDirs(kirkwood)), ['home']);
  // Shut the same ways as this one: not offered at all.
  data.drive['kirkwood-east'].home = { noRoute: true };
  assert.deepEqual(Array.from(page.altDirs(kirkwood)), []);
  assert.equal(page.altTab(kirkwood), '');
});

// Review of the fix above: items reaching onto the way from the east from a place off it still count.
test('a Caltrans item that reaches the way in from the east from a place off it keeps it shut', () => {
  for (const item of [
    // A closure whose ends are on different routes, so matchRoads() applies it to neither.
    "Is closed from Silver Lake to Pickett's Junction (Alpine Co) - Due to snow",
    // A hold over a range, which textClosures() doesn't place: its first place is off the way, its second on it.
    "Traffic is being held from Silver Lake to Pickett's Junction (Alpine Co) - Due to a spinout",
    // Both ends off the way, on either side of it: Silver Lake west of Kirkwood, Crystal Springs east of Pickett's
    // Junction, so the stretch between covers Carson Pass (second review).
    'Is closed from Silver Lake to Crystal Springs (Alpine Co) - Due to snow',
    'Traffic is being held from Silver Lake to Crystal Springs (Alpine Co) - Due to a spinout',
  ]) {
    const road = fixture('road-kirkwood-east-2027-01-01.json');
    road.highways['SR-88'][0].items.push(item);
    jan1();
    data.road = road;
    page.matchRoads();
    assert.equal(page.caltransQuiet(data.alts[0], 'up'), false, item);
    assert.equal(page.altShown(data.routes.find(r => r.id === 'kirkwood')), null, item);
  }
  // Without them it's still offered: the Carson Spur closure ends at the Kirkwood turnoff, where this way ends too.
  jan1();
  assert.equal(page.caltransQuiet(data.alts[0], 'up'), true);
});

test('offered both ways, the map draws each stretch of the other way at its worse direction', () => {
  const lines = [], any = () => new Proxy(function () {}, { get: (_, k) => k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : any(), apply: () => any(), construct: () => any() });
  const L = new Proxy({}, { get: (_, k) => k === 'polyline' ? (pts, o) => { const l = { pts, o, addTo: () => l, bindTooltip: () => l }; lines.push(l); return l; } : any() });
  const p = loadPage({ L });
  p.setRoutes(routes());
  Object.assign(p.feedCache, { lcs3: [], lcs10: [], cc3: [], cc10: [] });
  Object.assign(p.data, { cc: fixture('cc-sr88-89-us50-2027-01-01.json'), lcs: fixture('lcs-sr88-89-us50-2027-01-01.json'), cctv: [], cms: [],
    road: fixture('road-kirkwood-east-2027-01-01.json'), drive: fixture('drive-kirkwood-2027-01-01.json') });
  p.matchRoads();
  const kirkwood = p.data.routes.find(r => r.id === 'kirkwood'), alt = p.data.alts[0];
  assert.deepEqual(Array.from(p.altDirs(kirkwood)), ['up', 'home']);
  p.drawRoutes({}, kirkwood, []);
  // The 4 px lines are the other way's stretches: one per bothWays() stretch (Held would add its dashes).
  const drawn = lines.filter(l => l.o.weight === 4 && !l.o.dashArray);
  assert.equal(drawn.length, p.bothWays(alt).length);
  // That day the two directions' stretches differ, so drawing going up alone would hide coming home's.
  assert.notDeepEqual(Array.from(p.bothWays(alt), g => g.s), Array.from(alt.upSegs, g => g.s));
});

// Third review of textOff() and caltransQuiet(), against the same day's data.
function jan1With(item) {
  const road = fixture('road-kirkwood-east-2027-01-01.json');
  road.highways['SR-88'][0].items.push(item);
  jan1();
  data.road = road;
  page.matchRoads();
  return data.alts[0];
}
test('"N mi west of" a place with no station is not taken for the place itself', () => {
  // Woodfords is 9 km off the way from the east; 5 mi west of it is near Pickett's Junction, on it.
  assert.equal(page.caltransQuiet(jan1With('Traffic is being held 5 mi west of the East Jct of SR 89 (Alpine Co) - Due to a spinout'), 'up'), false);
});
test('a closure at one point on another route, within 2 km of this one, counts', () => {
  // On the way from Jackson, about 1.5 km from the way in from the east at the Kirkwood turnoff.
  assert.equal(page.caltransQuiet(jan1With('Is closed 1 mi west of Kirkwood (Alpine Co) - Due to snow'), 'up'), false);
});
test("with a district's chain controls never loaded, Caltrans isn't taken as quiet", () => {
  jan1();
  delete page.feedCache.cc10;
  assert.equal(page.caltransQuiet(data.alts[0], 'up'), false);
  assert.equal(page.altShown(data.routes.find(r => r.id === 'kirkwood')), null);
});
test('the maps draw the other way grey when drive times come before Caltrans', () => {
  const p = loadPage();
  p.setRoutes(routes());
  p.data.drive = { kirkwood: { up: { noRoute: true }, home: { noRoute: true } }, 'kirkwood-east': { up: { minutes: 160, miles: 89 }, home: { minutes: 150, miles: 89 } } };
  const kirkwood = p.data.routes.find(r => r.id === 'kirkwood');
  assert.deepEqual(Array.from(p.altDirs(kirkwood)), ['up', 'home']);
  assert.doesNotThrow(() => p.drawRoutes({}, kirkwood, []));
});
test('an item with "N mi east of" counts, wherever it would land (fourth and fifth reviews)', () => {
  for (const item of [
    // Past the end of the way from Jackson, so it can't be measured; near Caples Lake, on the way from the east, though
    // Silver Lake itself is 4.9 km off it.
    'Traffic is being held 8 mi east of Silver Lake (Amador Co) - Due to a spinout',
    'Traffic is being held 0.5 mi west of Silver Lake and 2 mi east of Silver Lake (Amador Co)',
    'Traffic is being held 6 mi east of the Silver Lake (Amador Co)',
    'Traffic is being held 2 mi west of Caples Lake near Silver Lake (Amador Co)',
    'Traffic is being held at Silver Lake and 2 mi west of Silver Lake (Amador Co)',
  ]) assert.equal(page.caltransQuiet(jan1With(item), 'up'), false, item);
  // Without an offset, a place well off the way from the east leaves it quiet.
  assert.equal(page.caltransQuiet(jan1With('Traffic is being held at Silver Lake (Amador Co) - Due to a spinout'), 'up'), true);
});
