// Detours and Caltrans closures: matchRoads() and detourHits() against Caltrans data saved on 2026-12-26, when SR-88
// was closed from Dew Drop to Red Lake Road and TomTom sent Heavenly's drive up over it, joining SR-88 near Cook's
// Station.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, routes, fixture } from './harness.mjs';

const page = loadPage();
const CC = fixture('cc-d10-2026-12-26.json');
const LCS = fixture('lcs-d10-2026-12-26.json');
const DETOUR = fixture('drive-heavenly-up-2026-12-26.json');  // 103 mi via SR-88 → SR-89, against the route's 71
// Without the Dew Drop checkpoint (closed eastbound, about 4 km before the detour joins), so the only closed one left on its
// way is Red Lake Creek, closed westbound.
const CC_NO_DEW_DROP = CC.filter(c => c.location.locationName !== 'DEW DROP');

// Loads routes.json and the given Caltrans feeds, the way loadRoads() leaves them, and matches them to the routes.
// The page is shared by every test, so the drive times one test sets are cleared here too.
function roads({ cc = CC, lcs = LCS, road = null } = {}) {
  const { data } = page;
  page.setRoutes(routes());
  Object.assign(data, { cc: structuredClone(cc), lcs: structuredClone(lcs), cctv: [], cms: [], road: structuredClone(road), drive: null });
  page.matchRoads();
  return Object.fromEntries([...data.routes, ...data.alts].map(r => [r.id, r]));
}
// The saved SR-88 closure, in other directions.
const closure = ({ dir }) => {
  const c = structuredClone(LCS[0]);
  c.location.travelFlowDirection = dir;
  return c;
};
// Arrays made inside the page's vm context have its own Array prototype, which deepStrictEqual tells apart: copy them.
const hitRoutes = d => Array.from(page.detourHits(structuredClone(d)), h => h.name).sort();
const names = list => Array.from(list, c => c.name);

test('the SR-88 closure closes Kirkwood both ways, from Dew Drop to the resort', () => {
  const { kirkwood } = roads();
  assert.equal(kirkwood.closedUp, true);
  assert.equal(kirkwood.closedHome, true);
  const closed = kirkwood.upSegs.filter(g => g.s === page.CLOSED);
  assert.ok(closed.some(g => g.b - g.a > 40000), 'a long closed stretch going up');
  assert.deepEqual(names(kirkwood.controls.filter(c => c.s === page.CLOSED)), ['Dew Drop Road (East)', 'Kirkwood']);
});

test("Heavenly's detour onto SR-88 inside the closure is blocked (2026-12-26)", () => {
  roads();
  // It joins SR-88 near Cook's Station, past the eastbound Dew Drop checkpoint, and leaves past Red Lake Creek, closed
  // westbound only, so no checkpoint in its direction matches: the closed stretches the routes show have to.
  assert.deepEqual(hitRoutes(DETOUR), ['kirkwood', 'kirkwood-east']);
  page.data.drive = { heavenly: { up: structuredClone(DETOUR) } };
  const d = page.drv('heavenly', 'up');
  assert.equal(d.detour, true);
  assert.equal(page.detourBlocked(d), true);
});

test('a checkpoint closed only the other way does not block the detour', () => {
  // Red Lake Creek is closed westbound; the detour drives east past it.
  roads({ cc: CC_NO_DEW_DROP, lcs: [] });
  assert.deepEqual(hitRoutes(DETOUR), []);
});

test('a closure only coming home is drawn going up but does not block a detour going up', () => {
  // West is coming home for Kirkwood (and going up for kirkwood-east, which the eastbound detour drives the other way).
  const { kirkwood } = roads({ cc: CC_NO_DEW_DROP, lcs: [closure({ dir: 'West' })] });
  assert.equal(kirkwood.closedHome, true);
  assert.ok(kirkwood.segs.some(g => g.s === page.CLOSED && g.b - g.a > 40000), 'still drawn closed on the strip and map');
  assert.ok(!kirkwood.upSegs.some(g => g.s === page.CLOSED && g.b - g.a > 40000), 'but open going up');
  assert.deepEqual(hitRoutes(DETOUR), []);
});

test('a real closure going up still blocks where a coming-home-only one overlaps it', () => {
  roads({ cc: CC_NO_DEW_DROP, lcs: [closure({ dir: 'West' }), closure({ dir: 'East' })] });
  assert.ok(hitRoutes(DETOUR).includes('kirkwood'));
});

test('a detour driving the Kirkwood route up through the closed Dew Drop checkpoint is blocked', () => {
  const { kirkwood } = roads({ lcs: [] });
  const d = { minutes: 200, miles: 90, roads: ['SR-88'], shape: kirkwood.line };
  const hits = page.detourHits(d);
  assert.ok(hits.some(h => h.name === 'DEW DROP' && h.s === page.CLOSED), JSON.stringify(hits));
  assert.equal(hits.worst, 2, 'its chain level is the worst open one (R2)');
});

test('a detour that only crosses a closed stretch is not blocked', () => {
  roads();
  // West to east across SR-88 at Silver Lake, where it runs north: a few hundred meters near it, never a kilometer.
  const d = { minutes: 200, miles: 90, roads: [], shape: [[38.68, -120.17], [38.68, -120.07]] };
  assert.deepEqual(Array.from(page.detourHits(d)).filter(h => h.s >= 4), []);
});

// Heavenly coming home on 2026-12-26: TomTom's fastest way left US-50 (103 mi via SR-89 → SR-88), so the card shows the
// usual way's time, 3 h 48 min, from the extra `usual` call. That call didn't ask for traffic times, so the card gave
// no "+… traffic" for it. The saved answer is from before the fix; `typical` below is what the fixed Worker adds.
const HOME = fixture('drive-heavenly-home-2026-12-26.json');
const homeLeg = usual => {
  roads();
  page.data.drive = { heavenly: { home: { ...structuredClone(HOME), usual } } };
  return page.drv('heavenly', 'home');
};
const heavenly = () => page.data.routes.find(r => r.id === 'heavenly');

test("a detour leg shows the usual way's traffic delay (Heavenly coming home, 2026-12-26)", () => {
  const d = homeLeg({ ...HOME.usual, typical: 95, delay: 133 });
  assert.equal(d.detour, true);
  assert.equal(page.slowBy(d), 228 - 95);
  const html = page.driveHtml(heavenly(), 'home');
  assert.match(html, /3 h 48 min/);
  assert.match(html, /\+2 h 13 min traffic/);
  // The delay is red, not the time: the time is the answer, the delay the warning.
  assert.match(html, /<span class="risk-high">\+2 h 13 min traffic<\/span>/);
  assert.match(html, /class="drive "/);
  assert.match(html, /usually 1 h 35 min/);
});

test("a detour's own typical time isn't taken as the usual way's", () => {
  // The saved answer, from before the Worker sent the usual way's typical: no delay to show, and no wrong one.
  const d = homeLeg(HOME.usual);
  assert.equal(page.slowBy(d), 0);
  assert.doesNotMatch(page.driveHtml(heavenly(), 'home'), /traffic/);
});

test('a detour shown alone, with no usual way, has no delay', () => {
  const d = homeLeg(undefined);
  assert.equal(page.slowBy(d), 0);
});

test("the usual way's delay from the fixed Worker's own answer (Kirkwood East going up, 2026-12-26)", () => {
  // Saved after the fix: TomTom's fastest way left the route, and the usual way carried its own typical time.
  // Taken after SR-88 reopened, so without the morning's Caltrans closure, which would turn the leg into 🚧.
  const KE = fixture('drive-kirkwood-east-up-2026-12-26.json');
  roads({ cc: [], lcs: [] });
  page.data.drive = { 'kirkwood-east': { up: structuredClone(KE) } };
  const d = page.drv('kirkwood-east', 'up');
  assert.equal(d.detour, true);
  assert.equal(page.slowBy(d), KE.usual.minutes - KE.usual.typical);
  assert.match(page.driveHtml(page.data.alts.find(r => r.id === 'kirkwood-east'), 'up'), /\+57 min traffic/);
});

// The morning of 2026-12-27: the SR-88 lane closure was gone from the feed, but DEW DROP (eastbound) still said ROAD
// CLOSED from Saturday, and the closure itself, at the Carson Spur, was only in Caltrans' highway text. The chain
// stations were as saved on 2026-12-26 (the screenshot that morning matched them, "since Sat 1:50 PM"). The text
// wasn't saved: road-sr88-2026-12-27.json is copied from that screenshot.
const ROAD = fixture('road-sr88-2026-12-27.json');
const mile = m => Math.round(m / 1609.34 * 10) / 10;
const closedSpans = segs => Array.from(segs.filter(g => g.s === page.CLOSED), g => [mile(g.a), mile(g.b)]);
// Joins touching closed segments, so a span drawn in two pieces reads as one.
const closedRuns = segs => closedSpans(segs).reduce((out, [a, b]) => {
  const last = out.at(-1);
  if (last && Math.abs(last[1] - a) < 0.2) last[1] = b; else out.push([a, b]);
  return out;
}, []);
const spur = (extra = []) => roads({ lcs: extra, road: ROAD }).kirkwood;

test('a lone closed checkpoint is closed to the resort, not just to the next station (2026-12-27)', () => {
  // Without the text: before, the strip showed Closed for the 3 mi from Dew Drop to Cook's Station, then R0.
  const { kirkwood } = roads({ lcs: [] });
  assert.deepEqual(closedRuns(kirkwood.segs), [[23.6, 57]]);
  assert.deepEqual(names(kirkwood.controls.filter(c => c.s === page.CLOSED)), ['DEW DROP', 'Kirkwood']);
  assert.equal(kirkwood.closedUp, true);
  assert.equal(kirkwood.closedHome, false);
});

test("the Carson Spur closure from Caltrans' text closes Kirkwood coming home (2026-12-27)", () => {
  // Coming home showed R2 and 🚗 1 h 7 min across the closure.
  const kirkwood = spur();
  assert.deepEqual(closedRuns(kirkwood.homeSegs), [[54, 55.5]]);
  assert.equal(kirkwood.closedHome, true);
  page.data.drive = { kirkwood: { home: { minutes: 67, typical: 65, delay: 0, miles: 57 } } };
  assert.equal(page.drv('kirkwood', 'home').closed, true);
  // Going up, Dew Drop's closed checkpoint runs on into the Spur closure, with no open stretch between.
  assert.deepEqual(closedRuns(kirkwood.segs), [[23.6, 55.5]]);
  assert.deepEqual(names(kirkwood.controls.filter(c => c.s === page.CLOSED)), ['DEW DROP', '3.5 mi east of Silver Lake', 'Kirkwood /Carson Spur/']);
});

test("a text closure with an end off the route isn't clipped onto it", () => {
  // Kirkwood's station is under 600 m from the Carson Pass route's end, but the Spur closure is west of the resort.
  const { 'kirkwood-east': east } = roads({ lcs: [], road: ROAD });
  assert.equal(east.closures.some(x => x.c.fromText), false);
  assert.equal(east.closedHome, false);
});

test("a sentence that names no stations isn't read as a closure", () => {
  const road = structuredClone(ROAD);
  road.highways['SR-88'][0].items = ['Is closed from 7 pm to 6 am nightly (Amador Co) - Due to construction'];
  assert.equal(roads({ lcs: [], road }).kirkwood.closures.length, 0);
});

// The saved SR-88 lane closure, made only scheduled (starting in 2 hours), or moved to cover part of the Spur.
// A scheduled one needs its whole window in the future: the saved one ended at 8 PM on 2026-12-26, and a closure that
// has ended is dropped before it could override anything.
const scheduled = () => {
  const c = structuredClone(LCS[0]), start = Math.round(Date.now() / 1000) + 7200;
  c.closure.code1097.isCode1097 = 'false';
  Object.assign(c.closure.closureTimestamp, { closureStartEpoch: String(start), closureEndEpoch: String(start + 7200) });
  return c;
};
const partOfSpur = () => {
  const c = structuredClone(LCS[0]);
  Object.assign(c.location.begin, { beginLatitude: '38.69997', beginLongitude: '-120.08017', beginLocationName: 'Kirkwood (West)' });
  Object.assign(c.location.end, { endLatitude: '38.7027', endLongitude: '-120.0715', endLocationName: 'Kirkwood (ALP)' });
  return c;
};

test("a lane closure only scheduled doesn't drop the text's closure that is in place", () => {
  const kirkwood = spur([scheduled()]);
  // It's listed, overlapping the text's closure, so the test isn't passing on a closure that was filtered out.
  const lane = kirkwood.closures.find(x => !x.c.fromText);
  assert.ok(lane, 'the scheduled lane closure is listed');
  assert.ok(lane.a < 55.5 * 1609.34 && lane.b > 54 * 1609.34, 'it overlaps the text closure');
  assert.deepEqual(closedRuns(kirkwood.homeSegs), [[54, 55.5]]);
  assert.equal(kirkwood.closedHome, true);
});

test("a lane closure covering part of the text's closure keeps the rest closed", () => {
  const kirkwood = spur([partOfSpur()]);
  assert.deepEqual(closedRuns(kirkwood.homeSegs), [[54, 55.5]]);
});

test('a lane closure in place covering the same stretch names it in the chain list', () => {
  // The saved Dew Drop → Red Lake Road closure: its ends replace the text's inside it.
  const kirkwood = spur(LCS);
  assert.deepEqual(closedRuns(kirkwood.homeSegs), [[23.7, 57]]);
  assert.deepEqual(names(kirkwood.homeControls.filter(c => c.s === page.CLOSED)), ['Dew Drop Road (East)', 'Kirkwood']);
});

test('closures name their source only when the list mixes text and lane closures', () => {
  const text = c => c.replace(/<[^>]+>/g, '');
  const mixed = spur([partOfSpur()]).closures.map(x => text(page.closureItem(x, true)));
  assert.equal(mixed.length, 2);
  assert.match(mixed.find(s => /Silver Lake/.test(s)), /from Caltrans highway conditions/);
  assert.match(mixed.find(s => /Kirkwood \(West\)/.test(s)), /from Caltrans lane closures/);
  const lane = roads().kirkwood.closures.map(x => text(page.closureItem(x, false)));
  assert.doesNotMatch(lane.join(' '), /from Caltrans/);
});

// 2026-12-28: TomTom sent Northstar coming home SR-267 south → SR-28 → SR-89 → I-80 (98 mi, its usual way "blocked",
// with every Caltrans station on SR-267 at R0). The detour stays on I-80 to Auburn, but it passes the "20/80 Junction"
// station on SR-20 (westbound, at the interchange), so the text ended "→ I-80 → SR-20". A road is filled in only when
// the detour runs along it: two of its stations a kilometer or more apart.
const NS_HOME = fixture('drive-northstar-home-2026-12-28.json');
test("a highway's lone station at a junction doesn't add it to the detour's roads (2026-12-28)", () => {
  roads({ cc: fixture('cc-d3-2026-12-28.json'), lcs: [] });
  page.data.drive = { northstar: { home: structuredClone(NS_HOME) } };
  const d = page.drv('northstar', 'home');
  assert.deepEqual(Array.from(d.hits.roads), ['SR-267', 'SR-28', 'SR-89', 'I-80']);
});
test('a highway the detour runs along is still filled in', () => {
  // SR-49 becoming SR-20 at Grass Valley: a detour along SR-20 from Grass Valley to the I-80 junction passes many of
  // its stations, so it's added after SR-49 even though TomTom never names it.
  const cc = fixture('cc-d3-2026-12-28.json');
  roads({ cc, lcs: [] });
  const sr20 = cc.filter(c => c.location.route === 'SR-20' && c.location.direction === 'East' && +c.location.longitude > -121.07).map(c => [+c.location.latitude, +c.location.longitude]).sort((a, b) => a[1] - b[1]);
  const d = { minutes: 200, miles: 90, roads: ['SR-49'], shape: [[39.21, -121.07], ...sr20] };
  assert.deepEqual(Array.from(page.detourHits(d).roads), ['SR-49', 'SR-20']);
});

// The same day: TomTom had Northstar's usual way home blocked, while Caltrans and CHP reported nothing on the route.
// Caltrans wins over TomTom, so the card leads with it (amber); anything reported keeps "this way looks blocked" (red).
function nsHome({ items = [], incidents = [] } = {}) {
  const { northstar } = roads({ cc: fixture('cc-d3-2026-12-28.json'), lcs: [], road: { highways: { 'I-80': [{ items }], 'SR-267': [] }, chp: [] } });
  Object.assign(page.feedCache, { lcs3: [], cc3: [] });  // both district 3 feeds loaded
  northstar.incidents = incidents.map(i => i.x.lat ? { ...i, p: page.locate(northstar, i.x.lat, i.x.lon) } : i);
  page.data.drive = { northstar: { home: structuredClone(NS_HOME) } };
  return page.driveHtml(northstar, 'home');
}
test("TomTom's block with nothing from Caltrans or CHP says so, Caltrans first (2026-12-28)", () => {
  const html = nsHome();
  assert.match(html, /Caltrans reports no closure; TomTom finds no way this way/);
  assert.doesNotMatch(html, /risk-high/);
});
test("TomTom's block stays \"looks blocked\" when CHP or Caltrans has something", () => {
  assert.match(nsHome({ incidents: [{ x: { type: '1183-Trfc Collision-Unkn Inj', t: Date.now() } }] }), /this way looks blocked/);
  assert.match(nsHome({ items: ['Is closed from Truckee to Northstar (Nevada Co) - Due to a traffic collision'] }), /this way looks blocked/);
  // A truck-only item doesn't count: cars drive past it.
  assert.match(nsHome({ items: ['All westbound trucks are required to stop at the brake check area 0.5 mi west of Nyack (Placer Co)'] }), /Caltrans reports no closure/);
});
test('truck screening and CHP assists to Caltrans work leave Caltrans quiet (2026-12-28, live)', () => {
  // What the page had that afternoon: I-80 truck screening, written with a direction first, and CHP standing by at
  // the Applegate screening. Both kept "this way looks blocked" before.
  const items = ['**For Eastbound Traffic: Eastbound trucks are being screened at Applegate (Placer Co) - Drivers must have maximum chains in their possession in order to proceed - Permit loads are prohibited',
    '**For Westbound Traffic: Westbound trucks are being screened 5 mi west of Reno /at Mogul/ (Washoe Co) - Drivers must have maximum chains in their possession in order to proceed - Permit loads are prohibited'];
  assert.equal(page.truckOnly(items[0]), true);
  assert.match(nsHome({ items, incidents: [{ x: { type: 'MZP-Assist CT with Maintenance', location: 'I80 E / Applegate Exit', t: Date.now() } }] }), /Caltrans reports no closure/);
  // A direction lead-in doesn't make a sentence about everyone truck-only.
  assert.equal(page.truckOnly('**For Westbound Traffic: Chains are required on all vehicles except 4-wheel-drive vehicles with snow tires'), false);
});
test('truck closures, chain requirements and advisories leave Caltrans quiet (2026-12-29, live)', () => {
  // I-80's highway text that evening, with Northstar's way home blocked in TomTom and nothing closed or reported on it.
  const items = ['**For Eastbound Traffic: Is closed eastbound to all tractor-semitrailer combinations at Applegate (Placer Co) - Due to snow - Single drive axle tractor-semitrailers towing double trailers are advised to use an alternate route',
    'Chains are required on all vehicles except 4-wheel-drive vehicles with snow tires on all 4 wheels from 2.1 mi east of Baxter (Placer Co) to the Nevada State Line',
    '**For Westbound Traffic: Is closed westbound to all tractor-semitrailer combinations at Truckee (Nevada Co) - Due to snow - Single drive axle tractor-semitrailers towing double trailers are advised to use an alternate route',
    'Is closed to westbound all tractor-semitrailer combinations at Mogul (Washoe Co) - Due to snow - Single drive axle tractor-semitrailers towing double trailers are advised to use an alternate route',
    'A high wind advisory is in effect from the Sacramento/Yolo Line to the Placer/Nevada Co line - Travel is not recommended for campers, trailers, or permit loads'];
  assert.deepEqual(items.map(page.truckOnly), [true, false, true, true, false]);
  assert.match(nsHome({ items }), /Caltrans reports no closure/);
  // A closure to everyone still counts.
  assert.equal(page.truckOnly('Is closed eastbound from Applegate to Truckee (Placer Co) - Due to snow'), false);
  assert.match(nsHome({ items: [...items, 'Is closed eastbound from Applegate to Truckee (Placer Co) - Due to snow'] }), /this way looks blocked/);
});
test('an incident on the other side of the road, or CHP snow duty, leaves Caltrans quiet (2026-12-29, live)', () => {
  // CHP that evening: an eastbound spinout at Blue Canyon, with TomTom blocking the way home (westbound).
  const spin = dir => ({ x: { type: 'SPINOUT', location: `${dir} Jwo Blue Canyon`, desc: `${dir} JEO WHITMORE`, lat: 39.273467, lon: -120.713725, t: Date.now() } });
  const snow = { x: { type: 'SNOW Information', location: '51121 Donner Pass Rd', desc: '**191-S16/70-CZP1** KVCT', lat: 39.316381, lon: -120.442656, t: Date.now() } };
  assert.match(nsHome({ incidents: [spin('Eb'), snow] }), /Caltrans reports no closure/);
  assert.match(nsHome({ incidents: [spin('Wb')] }), /this way looks blocked/);
  // Both sides, or no side named: it counts.
  assert.match(nsHome({ incidents: [{ x: { ...spin('Eb').x, desc: 'WB JEO WHITMORE' } }] }), /this way looks blocked/);
  assert.match(nsHome({ incidents: [{ x: { ...spin('').x, location: 'I80 / Blue Canyon', desc: '' } }] }), /this way looks blocked/);
  // CHP's highway letter names the side too: "I80 E" is the other side going home, and "I80 W" with "EB" in the
  // description is both.
  assert.match(nsHome({ incidents: [{ x: { ...spin('').x, location: 'I80 E / Blue Canyon', desc: '' } }] }), /Caltrans reports no closure/);
  assert.match(nsHome({ incidents: [{ x: { ...spin('').x, location: 'I80 W / Blue Canyon', desc: 'EB JEO WHITMORE' } }] }), /this way looks blocked/);
  // "E/O" and "E of" are where it is, not which side: no side named, so it counts.
  for (const location of ['I80 E/O Blue Canyon', 'I80 E of Blue Canyon', 'I80 E / O Blue Canyon'])
    assert.match(nsHome({ incidents: [{ x: { ...spin('').x, location, desc: '' } }] }), /this way looks blocked/, location);
});
