import { DurableObject } from 'cloudflare:workers';
import { closures, openings, keepToday, openingNotice, closedToday } from './notices.js';

// epic-api: the small backend for epic.ahtang.com. It fetches sources a browser can't read directly
// (no CORS headers) and serves them as JSON:
//
//   GET /v1/road    CHP incidents in the Tahoe areas + Caltrans highway conditions text (I-80, US-50, SR-88/89/267)
//   GET /v1/drive   live drive times for each route, both directions (TomTom routing; needs the TOMTOM_KEY secret)
//   GET /v1/resorts each resort's own snow report (base depth, season total, new snow), trails and lifts open, lifts
//                   on hold, and whether its snow-stake camera is online
//   GET /v1/forecast the page's Open-Meteo forecast, fetched once for every visitor (?fresh=1: the Refresh button)
//
// The Vail resort sites sit behind Akamai, which answers a browser-like User-Agent from a Worker with a small
// "system cannot process your request" page but serves the real page to an honest one (UA below), Dec 2026.
//
// Answers are cached in two layers: the Cache API (per Cloudflare data center, free and instant), then one global
// Refresher Durable Object that holds the last answer and is the only place upstream calls happen, one refresh at a
// time per endpoint. So upstream sites (and TomTom's daily quota: 8 calls per 10-minute refresh, ~1,150 a day) see at most
// one refresh per TTL in total, whatever the number of data centers or concurrent visitors. A per-IP rate limit (RATE_LIMITER binding) turns away
// anything hammering the Worker itself. Only the site's origins get CORS headers.

const ORIGINS = [/^https:\/\/epic\.ahtang\.com$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
const UA = 'epic.ahtang.com (+https://epic.ahtang.com; conditions page)';
// Bump SHAPE when an answer's JSON shape changes, so the Refresher drops stored answers from the old code at once. A
// deploy alone already refetches (VERSION), but an old-shape answer must not lend its parts to the new one.
const SHAPE = 18;
// How long an answer counts as fresh: the full TTL for any 200, even a partial one (retrying every minute because one
// TomTom leg keeps failing would multiply TomTom calls ~10x and use up the daily quota), 60 s for a full failure.
const ttlOf = (kind, status) => status === 200 ? TTL[kind] : 60;
// resorts: 12 requests to the resort sites per refresh (3 pages and a camera check each), ~1,700 a day in all.
// forecast: ~18 of Open-Meteo's 10,000 free calls a day per IP for each fetch, so ~1,700 a day at the TTL and ~5,200
// at most with ?fresh=1 every FRESH_FLOOR. The Worker's IPs are shared with other Workers, hence the headroom.
const TTL = { road: 300, drive: 600, resorts: 600, forecast: 900 };  // seconds; drive: 8 TomTom calls per refresh, ~1,150 a day (free tier 2,500); a detour leg adds one, so 16 at most (~2,300)

// ---------- forecast ----------
// The page's own Open-Meteo request (wxQuery() in index.html; test/forecast.test.mjs checks they're the same string).
// The query is fixed here rather than taken from the request, so the Worker can't be used to spend its quota on other
// forecasts. The answer carries the query back, and the page uses it only if it matches its own.
const FORECAST_QUERY = 'latitude=39.2635%2C39.2747%2C38.917%2C38.9353%2C38.6667%2C38.6847%2C39.34%2C38.8125%2C38.6905%2C38.7879%2C38.6946&longitude=-120.133%2C-120.1206%2C-119.902%2C-119.94%2C-120.08%2C-120.0667%2C-120.341%2C-120.0338%2C-120.109%2C-119.9397%2C-119.989&elevation=2624%2C1929%2C3068%2C2001%2C3010%2C2377%2C2204%2C2249%2C2438%2C2359%2C2613&hourly=temperature_2m%2Cprecipitation%2Csnowfall%2Crain%2Cweather_code%2Cwind_speed_10m%2Cwind_gusts_10m%2Cwind_direction_10m%2Cis_day&daily=weather_code%2Ctemperature_2m_max%2Ctemperature_2m_min%2Csnowfall_sum%2Crain_sum%2Cwind_gusts_10m_max%2Cwind_direction_10m_dominant&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FLos_Angeles&timeformat=unixtime&past_days=3&forecast_days=10';
// ?fresh=1 refetches when the stored copy is at least this old (seconds). The models behind it update hourly at best,
// so a shorter floor couldn't bring newer numbers, only spend the quota.
const FRESH_FLOOR = 300;
async function forecast() {
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${FORECAST_QUERY}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  let j = null;
  try { j = await res.json(); } catch {}
  // Open-Meteo says why in `reason` (a 429 says which of its limits ran out: minutely, hourly or daily).
  if (!res.ok) throw new Error(`Open-Meteo: HTTP ${res.status}${j?.reason ? ` (${j.reason})` : ''}`);
  if (!Array.isArray(j) || !j[0]?.hourly?.time?.length) throw new Error(`Open-Meteo: unexpected answer (${j?.reason || 'no hourly data'})`);
  return { status: 200, body: { query: FORECAST_QUERY, res: j } };
}
// A failed fetch keeps the previous forecast for 6 hours (a few hours' old forecast beats none), with its own
// `fetched` time, so the page shows how old it is; it's retried after the TTL like any 200, not every minute, since
// a 429 from Open-Meteo wouldn't lift sooner. The error is listed in `errors`.
function keepGoodForecast(v, prev) {
  const p = prev?.body;
  if (v.status === 200 || !p?.res || Date.now() - p.fetched > 6 * 3600e3) return v;
  return { ...v, status: 200, body: { ...p, errors: [v.body.error] } };
}

// ---------- CHP incidents ----------
// media.chp.ca.gov/sa_xml/sa.xml lists every open incident in the state. These are the CHP areas the drives cross.
const CHP_AREAS = new Set(['Truckee', 'Gold Run', 'Auburn', 'South Lake', 'Placerville', 'Amador']);
const unq = s => (s || '').replace(/^"|"$/g, '').trim();
const tag = (s, name) => unq((s.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`)) || [])[1]);
// CHP times are Pacific local time, e.g. "Dec 21 2026  3:32PM".
function chpTime(s) {
  const m = s.match(/(\w{3}) (\d+) (\d{4})\s+(\d+):(\d+)(AM|PM)/);
  if (!m) return null;
  const mon = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[1]) / 3;
  const h = +m[4] % 12 + (m[6] === 'PM' ? 12 : 0);
  // Pacific offset: -8 in winter, -7 in summer (DST from the 2nd Sunday of March to the 1st Sunday of November).
  const utcGuess = Date.UTC(+m[3], mon, +m[2], h + 8, +m[5]);
  const y = +m[3], firstSunday = month => 1 + (7 - new Date(Date.UTC(y, month, 1)).getUTCDay()) % 7;
  // DST starts 2am PST on the 2nd Sunday of March (10:00 UTC) and ends 2am PDT on the 1st Sunday of November (09:00 UTC).
  const dst = utcGuess >= Date.UTC(y, 2, firstSunday(2) + 7, 10) && utcGuess < Date.UTC(y, 10, firstSunday(10), 9);
  return utcGuess - (dst ? 3600e3 : 0);
}
async function chpIncidents() {
  // Upstream calls time out, since everyone waits on the Refresher's one in-flight refresh.
  const res = await fetch('https://media.chp.ca.gov/sa_xml/sa.xml', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`CHP feed: HTTP ${res.status} from media.chp.ca.gov/sa_xml/sa.xml`);
  const xml = await res.text();
  const out = [];
  for (const m of xml.matchAll(/<Log ID = "([^"]+)">([\s\S]*?)<\/Log>/g)) {
    const body = m[2], area = tag(body, 'Area');
    if (!CHP_AREAS.has(area)) continue;
    const [lat, lon] = tag(body, 'LATLON').split(':').map(v => +v / 1e6);
    const details = [...body.matchAll(/<details>([\s\S]*?)<\/details>/g)].map(d => ({
      t: chpTime(tag(d[1], 'DetailTime')),
      text: tag(d[1], 'IncidentDetail').replace(/^\[\d+\]\s*/, '').replace(/\[Appended, [\d:]+\]\s*(\[\d+\]\s*)?/g, '').trim(),
    })).filter(d => d.text);
    out.push({
      id: m[1], t: chpTime(tag(body, 'LogTime')), type: tag(body, 'LogType'), location: tag(body, 'Location'),
      desc: tag(body, 'LocationDesc'), area, lat: lat || null, lon: lon ? -Math.abs(lon) : null, details: details.slice(0, 8),
    });
  }
  if (!xml.includes('<State>')) throw new Error('CHP feed: unexpected body (no <State> element)');
  return out.sort((a, b) => b.t - a.t);
}

// ---------- Caltrans highway conditions text ----------
// roads.dot.ca.gov shows one <h3> per highway, then [AREA] headings and <p> items. Only the Sierra and Tahoe areas
// are kept; the Bay Area and Sacramento items don't matter for the drive. SR-267 is listed only under [IN THE
// NORTHERN CALIFORNIA AREA], and all of it (Truckee to Kings Beach) is mountain road, so all of it is kept: before
// Dec 2026 the area filter dropped every SR-267 item. SR-89's northern area (Bliss State Park to Sierraville and
// north) isn't on any route; the Carson Pass route uses only its stretch south of Meyers.
const HIGHWAYS = ['80', '50', '88', '89', '267'];
const BOILER = /Please research chain control locations|No traffic restrictions are reported/i;
const clean = s => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
async function highwayText() {
  const res = await fetch(`https://roads.dot.ca.gov/?roadnumber=${HIGHWAYS.join(',')}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Caltrans highway info: HTTP ${res.status} from roads.dot.ca.gov`);
  const html = await res.text();
  const asOf = clean((html.match(/latest reported as of ([^<.]+)/) || [])[1] || '');
  const out = {};
  for (const m of html.matchAll(/<h3>\s*(I|US|SR)\s+(\d+)\s*<\/h3>([\s\S]*?)(?=<h3>|<hr|<\/main|<footer|$)/g)) {
    const route = `${m[1]}-${m[2]}`, sections = [];
    let cur = null;
    for (const p of m[3].matchAll(/<p>([\s\S]*?)<\/p>/g)) {
      const head = p[1].match(/<strong>\[([^\]]+)\]<\/strong>/);
      if (head) { cur = { area: head[1].trim(), items: [] }; sections.push(cur); }
      const text = clean(p[1].replace(/<strong>\[[^\]]+\]<\/strong>/, ''));
      if (cur && text && !BOILER.test(text)) cur.items.push(text);
    }
    out[route] = sections.filter(s => (route === 'SR-267' || /SIERRA|TAHOE/i.test(s.area)) && s.items.length);
  }
  if (!Object.keys(out).length) throw new Error('Caltrans highway info: no highway sections found on roads.dot.ca.gov (page layout changed?)');
  return { asOf, highways: out };
}

// ---------- drive times ----------
// TomTom Routing with live traffic, for the mountain part of each route (same start and via points as routes.json;
// the page's Notes section lists them).
const DRIVES = {
  northstar: [[38.8966, -121.0769], [39.2747, -120.1206]],
  heavenly: [[38.6650, -120.9300], [38.9353, -119.9400]],
  kirkwood: [[38.3488, -120.7740], [38.6847, -120.0667]],
  'kirkwood-east': [[38.6650, -120.9300], [38.7879, -119.9397], [38.6847, -120.0667]],
};
// Each route's own length (`miles` in routes.json). A leg well over it left the route, around a closure or a jam
// (Heavenly via I-80 and the north shore with US-50 closed, 153 mi against 71, Dec 2026): that leg also gets its
// main roads and a simplified shape, so the page can say which way it goes and draw it. The page uses the same test.
const ROUTE_MILES = { northstar: 76, heavenly: 71, kirkwood: 57, 'kirkwood-east': 89 };
const isDetour = (id, miles) => miles > ROUTE_MILES[id] * 1.1 + 3;
// For a detour leg, one more call: the usual way, held to the route by points on it (20, 40, 60 and 80% along the
// routes.json line, going up; reversed coming home), with `routeRepresentation=summaryOnly` (a few hundred bytes).
// It gives the usual way's time, so the page can say what the detour saves, or shows the usual way is blocked: no
// route, or one well over the route's miles (TomTom left the route between two points). The margin is wider than
// isDetour's, as a point on a divided highway can snap to the far side and cost a turnaround.
const USUAL_VIA = {
  northstar: [[39.0863, -120.9557], [39.2227, -120.7685], [39.3155, -120.5565], [39.3291, -120.3027]],
  heavenly: [[38.7387, -120.7284], [38.7666, -120.4929], [38.7775, -120.2622], [38.8253, -120.0486]],
  kirkwood: [[38.4087, -120.6198], [38.5066, -120.4910], [38.5455, -120.3116], [38.6335, -120.1789]],
  'kirkwood-east': [[38.7357, -120.6670], [38.7670, -120.3798], [38.8052, -120.1010], [38.7932, -119.9292]],
};
// The numbered highways in TomTom's turn instructions, in order, once each: "CA-49,CA-193" → SR-49, "US-50 W" →
// US-50, and CA-28 → NV-28 is one road. Unnamed and local roads are left out: a 5 km rule for named roads picked up
// Latrobe Rd and Blue Lakes Rd rather than the detour that mattered (Dec 2026).
function mainRoads(instructions) {
  const out = [];
  for (const i of instructions || []) {
    const n = i.roadNumbers?.[0]?.replace(/\s+[NSEW]$/, '').replace(/^CA-/, 'SR-');
    if (n && /^(I|US|SR|NV)-\d+$/.test(n) && out.at(-1)?.replace(/\D/g, '') !== n.replace(/\D/g, '')) out.push(n);
  }
  return out;
}
// Douglas-Peucker to about 150 m, coordinates to 4 decimals (~10 m): a 150-mile detour is ~100-200 points.
function simplify(pts, tol = 0.0015) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(), [y1, x1] = pts[a], [y2, x2] = pts[b], k = Math.cos(y1 * Math.PI / 180);
    let max = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const [y, x] = pts[i], dx = (x2 - x1) * k, dy = y2 - y1, len = Math.hypot(dx, dy) || 1e-12;
      const d = Math.abs(dy * (x - x1) * k - dx * (y - y1)) / len;
      if (d > max) { max = d; at = i; }
    }
    if (max > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]).map(([y, x]) => [+y.toFixed(4), +x.toFixed(4)]);
}
async function drive(env) {
  if (!env.TOMTOM_KEY) {
    const msg = 'Drive times are off: TOMTOM_KEY is not set on the epic-api Worker (wrangler secret put TOMTOM_KEY)';
    console.error(msg);
    return { status: 503, body: { error: msg } };
  }
  // Both directions per route: "up" from the start of the mountain drive to the resort, "home" the reverse
  // (Sunday-evening traffic home can be far worse than the drive up). 8 TomTom calls per refresh, plus one per detour leg.
  const routes = {}, errors = [];
  const legs = Object.entries(DRIVES).flatMap(([id, pts]) => [[id, 'up', pts], [id, 'home', [...pts].reverse()]]);
  // TomTom answers 429 when requests come too fast (its per-second limit; the daily quota is a 403), and back-to-back
  // legs still got 429s on the last two (Dec 2026). So the legs go one at a time, 400 ms apart, and a 429 is retried
  // once after 1.5 s. Everything stays inside a 38 s budget, under the page's 45 s timeout: each fetch gets at most
  // 4.5 s (less near the end), a retry only happens with 6 s left, and a leg with no time left is skipped (it keeps
  // its previous time, like any failed leg).
  const deadline = Date.now() + 38e3, left = () => deadline - Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms));
  let first = true;
  // The usual way for a detour leg (see USUAL_VIA): { minutes, miles, typical, delay }, { blocked: true }, or null when the call
  // failed or there's no time left for it, in which case the page just doesn't compare.
  const usualWay = async (id, dir, pts) => {
    if (left() < 2500) return null;
    await sleep(400);
    const via = dir === 'up' ? USUAL_VIA[id] : [...USUAL_VIA[id]].reverse();
    const path = [pts[0], ...via, pts.at(-1)].map(p => p.join(',')).join(':');
    try {
      const res = await fetch(`https://api.tomtom.com/routing/1/calculateRoute/${path}/json?traffic=true&computeTravelTimeFor=all&routeType=fastest&routeRepresentation=summaryOnly&key=${env.TOMTOM_KEY}`,
        { signal: AbortSignal.timeout(Math.min(4500, left())) });
      if (res.status === 400) {  // the body is read here, so it isn't cancelled below
        if (/NO_ROUTE_FOUND/i.test(await res.text().catch(() => ''))) return { blocked: true };
        console.error(`TomTom ${id} ${dir} usual way: HTTP 400`); return null;
      }
      if (!res.ok) { await res.body?.cancel(); console.error(`TomTom ${id} ${dir} usual way: HTTP ${res.status}`); return null; }
      const s = (await res.json()).routes?.[0]?.summary;
      if (!s) return null;
      const miles = Math.round(s.lengthInMeters / 1609.34);
      // typical and delay as on a leg, so the page can say how slow the usual way is (it showed a bare 3 h 47 min).
      return miles > ROUTE_MILES[id] * 1.25 + 5 ? { blocked: true } : { minutes: Math.round(s.travelTimeInSeconds / 60), miles,
        typical: s.historicTrafficTravelTimeInSeconds ? Math.round(s.historicTrafficTravelTimeInSeconds / 60) : null,
        delay: Math.round((s.trafficDelayInSeconds || 0) / 60) };
    } catch (err) { console.error(`TomTom ${id} ${dir} usual way: ${err.name}`); return null; }
  };
  for (const [id, dir, pts] of legs) await (async () => {
    if (!first && left() >= 1400) await sleep(400);  // no pause once no leg could start anyway
    first = false;
    const path = pts.map(p => p.join(',')).join(':');
    routes[id] ??= {};
    // Each leg fails on its own (timeout, network, bad body), so the others still come back. Only the error's
    // name is kept: a fetch error message can include the URL, and the URL holds TOMTOM_KEY.
    const fail = msg => { routes[id][dir] = { error: `TomTom: ${msg}` }; errors.push(`${id} ${dir}: TomTom ${msg}`); console.error(`TomTom ${id} ${dir}: ${msg}`); };
    const url = `https://api.tomtom.com/routing/1/calculateRoute/${path}/json?traffic=true&computeTravelTimeFor=all&routeType=fastest&instructionsType=text&language=en-US&key=${env.TOMTOM_KEY}`;
    const get = () => fetch(url, { signal: AbortSignal.timeout(Math.min(4500, left())) });
    try {
      if (left() < 1000) return fail('skipped: refresh out of time');
      let res = await get();
      // An unread body holds its connection, so a 429 or error body is cancelled.
      if (res.status === 429 && left() > 6000) { await res.body?.cancel(); await sleep(1500); res = await get(); }
      // A 400 saying NO_ROUTE_FOUND means TomTom knows of no open road (SR-88 closed past Kirkwood, Dec 2026):
      // that leg has no time, and keepGoodLegs mustn't bring back the one from before the closure.
      if (res.status === 400) {
        const why = await res.text().catch(() => '');
        // An answer, not a failure: not listed in `errors`, which the page reports to Sentry.
        if (/NO_ROUTE_FOUND/i.test(why)) { routes[id][dir] = { error: 'TomTom: no route found (road closed?)', noRoute: true }; console.log(`TomTom ${id} ${dir}: no route found`); return; }
        return fail('HTTP 400');
      }
      if (!res.ok) { await res.body?.cancel(); return fail(`HTTP ${res.status}`); }
      const route = (await res.json()).routes?.[0], s = route?.summary;
      if (!s) return fail('returned no route');
      const miles = Math.round(s.lengthInMeters / 1609.34);
      routes[id][dir] = { minutes: Math.round(s.travelTimeInSeconds / 60), noTraffic: Math.round((s.noTrafficTravelTimeInSeconds ?? s.travelTimeInSeconds) / 60),
        typical: s.historicTrafficTravelTimeInSeconds ? Math.round(s.historicTrafficTravelTimeInSeconds / 60) : null,
        delay: Math.round((s.trafficDelayInSeconds || 0) / 60), miles };
      if (isDetour(id, miles)) {
        Object.assign(routes[id][dir], { roads: mainRoads(route.guidance?.instructions),
          shape: simplify((route.legs || []).flatMap(l => l.points || []).map(p => [p.latitude, p.longitude])) });
        routes[id][dir].usual = await usualWay(id, dir, pts);
      }
    } catch (err) { fail(err.name || 'request failed'); }
  })();
  // Some legs failing is still a 200 with `errors` listed, so the page can show which ones are missing;
  // all of them failing is a 502. A no-route leg counts as an answer, so every road closed is still a 200.
  const ok = Object.values(routes).some(r => [r.up, r.home].some(l => l?.minutes != null || l?.noRoute));
  return { status: ok ? 200 : 502, body: { routes, errors } };
}

// ---------- resort reports ----------
// Each Vail resort site embeds its data as JSON in a script: `FR.snowReportData = {...}` on the snow report page and
// `FR.TerrainStatusFeed = {...}` (every trail and lift) on the terrain page. The terrain page's summary block
// ("84 / 113 trails Open", "0 / 27 Lifts Open") gives the resort's own counts; those are used over counting the
// feed, which also lists Kirkwood's cross-country trails. Snow-stake cameras are Brown Rice snapshots: a live one
// is a JPEG, an offline one ("scheduled to be offline") a PNG, so a HEAD request tells them apart.
const RESORT_SITES = { northstar: 'www.northstarcalifornia.com', heavenly: 'www.skiheavenly.com', kirkwood: 'www.kirkwood.com' };
// Heavenly has no snow-stake camera: its cams page (Dec 2026) lists Top of Dipper, Midstation, Top of Tram and East
// Peak. Brown Rice still answers for "heavenlysnowstake", with its offline image, but the resort doesn't use it.
const STAKES = { northstar: 'northstarsnowstake', kirkwood: 'kirkwoodsnowstake' };
async function resortPage(id, page) {
  const url = page ? `https://${RESORT_SITES[id]}/the-mountain/mountain-conditions/${page}.aspx` : `https://${RESORT_SITES[id]}/`;
  // 10 s: the resorts go one after another, so a refresh with every site hanging takes ~30 s, under the page's 45 s.
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) });
  const what = page || 'home page';
  if (!res.ok) throw new Error(`${id} ${what}: HTTP ${res.status} from ${url}`);
  const html = await res.text();
  if (/system cannot process your request/i.test(html.slice(0, 5000)))
    throw new Error(`${id} ${what}: Akamai block page from ${url} (it blocks browser-like User-Agents; check UA in worker/src/index.js)`);
  return { html, url };
}
// The JSON object assigned to FR.<name>, cut out by matching braces (the page assigns some names twice; the last
// one is the live data).
function embedded(html, name, where) {
  const i = html.lastIndexOf(`FR.${name} =`);
  if (i < 0) throw new Error(`FR.${name} not found on ${where} (page layout changed?)`);
  const s = html.slice(i + name.length + 5, i + 300000).trimStart();
  let depth = 0, str = false, j = 0;
  for (; j < s.length; j++) {
    const c = s[j];
    if (str) { if (c === '\\') j++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && !--depth) { j++; break; }
  }
  try { return JSON.parse(s.slice(0, j)); } catch { throw new Error(`FR.${name} on ${where} is not valid JSON (page layout changed?)`); }
}
// "Updated December 23, 2026 at 5:01 AM PST" → epoch ms (null if the text changes).
function vailTime(s) {
  const m = (s || '').match(/(\w+) (\d+), (\d{4}) at (\d+):(\d+) (AM|PM) (PST|PDT)/);
  if (!m) return null;
  const mon = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].indexOf(m[1]);
  if (mon < 0) return null;
  return Date.UTC(+m[3], mon, +m[2], +m[4] % 12 + (m[6] === 'PM' ? 12 : 0) + (m[7] === 'PST' ? 8 : 7), +m[5]);
}
async function snowReport(id) {
  const { html, url } = await resortPage(id, 'snow-and-weather-report');
  const d = embedded(html, 'snowReportData', url);
  const n = o => { const v = parseFloat(o?.Inches); return Number.isFinite(v) ? v : null; };
  const out = { conditions: d.OverallSnowConditions || null, overnight: n(d.OvernightSnowfall), h24: n(d.TwentyFourHourSnowfall),
    h48: n(d.FortyEightHourSnowfall), d7: n(d.SevenDaySnowfall), base: n(d.BaseDepth), season: n(d.CurrentSeason), updated: vailTime(d.LastUpdatedText) };
  if (out.base == null && out.season == null) throw new Error(`${id} snow report: no base depth or season total in FR.snowReportData on ${url}`);
  return out;
}
const liftState = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');  // "On-Hold" / "OnHold" → "onhold"
// The resort's lift hours today, ["09:00", "16:00"]: its own "Hours of Operation" in the terrain page's summary block
// (`terrain_summary__hours_body`: "9am - 4pm" at Heavenly, "9:00 a.m. - 4:00 p.m." at Northstar, "OPEN 9AM- 4PM" at
// Kirkwood, Dec 2026). Without it, the most common OpenTime–CloseTime pair among the feed's lifts, when at least 3 list
// both; otherwise null. `other` lists the lifts that keep other hours, [{ name, open, close }], in the feed's order,
// for the page's footnote (Northstar's Highlands Gondola 7:45–8pm to the village, Heavenly's Galaxy and Mott 10–3);
// lifts with no times listed are left out, since their hours aren't known.
function postedHours(html) {
  const m = html.match(/terrain_summary__hours_body[^>]*>([^<]*)</);
  const t = m && m[1].match(/(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m/i);
  if (!t) return null;
  const hm = (h, mm, ap) => `${String(+h % 12 + (/p/i.test(ap) ? 12 : 0)).padStart(2, '0')}:${mm || '00'}`;
  return [hm(t[1], t[2], t[3]), hm(t[4], t[5], t[6])];
}
function liftHours(lifts, html) {
  const hhmm = v => /^\d{1,2}:\d{2}$/.test(v || '') ? v.padStart(5, '0') : null;
  const timed = lifts.map(l => ({ name: l.Name, open: hhmm(l.OpenTime), close: hhmm(l.CloseTime) })).filter(l => l.open && l.close);
  const mode = vs => { const n = {}; for (const v of vs) n[v] = (n[v] || 0) + 1; return Object.keys(n).sort((a, b) => n[b] - n[a] || a.localeCompare(b))[0]; };
  // The most common open–close pair, not each end on its own: two lifts 8:30–4, one 9–3 and one 9–4:30 would give
  // 9–4, which no lift keeps, and put every lift in the footnote.
  const hours = postedHours(html) ?? (timed.length >= 3 ? mode(timed.map(l => `${l.open}|${l.close}`)).split('|') : null);
  if (!hours) return { hours: null, other: [] };
  return { hours, other: timed.filter(l => l.open !== hours[0] || l.close !== hours[1]) };
}
async function terrain(id) {
  const { html, url } = await resortPage(id, 'terrain-and-lift-status');
  const f = embedded(html, 'TerrainStatusFeed', url);
  const lifts = f.Lifts?.length ? f.Lifts : (f.GroomingAreas || []).flatMap(a => a.Lifts || []);
  const trails = (f.GroomingAreas || []).filter(a => !/cross country|nordic/i.test(a.Name)).flatMap(a => a.Trails || []);
  if (!lifts.length && !trails.length) throw new Error(`${id} terrain: no lifts or trails in FR.TerrainStatusFeed on ${url}`);
  const at = html.indexOf('terrain_summary');
  const summary = at < 0 ? '' : clean(html.slice(at, at + 30000));
  const pair = re => { const m = summary.match(re); return m && +m[2] > 0 ? [+m[1], +m[2]] : null; };
  const by = st => lifts.filter(l => liftState(l.Status) === st);
  const hrs = liftHours(lifts, html);
  // Trails open per area as the resort's own lift-status page groups them, in its order, without empty areas
  // ("All Summer Terrain") and cross-country.
  const areas = (f.GroomingAreas || []).filter(a => a.Trails?.length && !/cross country|nordic/i.test(a.Name))
    .map(a => ({ name: a.Name, open: a.Trails.filter(t => t.IsOpen).length, total: a.Trails.length }));
  return {
    areas,
    trails: pair(/(\d+)\s*\/\s*(\d+)\s*trails\s+open/i) ?? [trails.filter(t => t.IsOpen).length, trails.length],
    lifts: pair(/(\d+)\s*\/\s*(\d+)\s*lifts\s+open/i) ?? [by('open').length, lifts.length],
    open: by('open').length, scheduled: by('scheduled').length, hold: by('onhold').map(l => l.Name),
    groomed: trails.filter(t => t.IsGroomed).length, hours: hrs.hours, hoursOther: hrs.other,
  };
}
// Closures the resort announces on its home page (notices.js): [{ date, title, text }], [] when there are none.
const RESORT_NAMES = { northstar: 'Northstar', heavenly: 'Heavenly', kirkwood: 'Kirkwood' };
async function homeNotices(id) {
  const { html, url } = await resortPage(id, '');
  const hero = embedded(html, 'Hero', url);
  return { closed: closures(hero, RESORT_NAMES[id]), opens: openings(hero), opening: openingNotice(hero, RESORT_NAMES[id]) };
}
// 'live' (a JPEG), 'offline' (Brown Rice's "scheduled to be offline" PNG, which it serves with a 200), 'error', or
// 'none' for a resort without a stake camera.
async function stake(id) {
  if (!STAKES[id]) return { url: null, status: 'none' };
  const url = `https://player.brownrice.com/snapshot/${STAKES[id]}`;
  const res = await fetch(url, { method: 'HEAD', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
  const type = res.headers.get('content-type') || '';
  return { url: res.ok && /jpe?g/i.test(type) ? url : null, status: !res.ok ? 'error' : /jpe?g/i.test(type) ? 'live' : /png/i.test(type) ? 'offline' : 'error' };
}
async function resorts() {
  const out = {}, errors = [];
  // One resort at a time (4 requests in parallel each), so the resort sites never see a burst from us.
  for (const id of Object.keys(RESORT_SITES)) {
    const [rep, ter, cam, home] = await Promise.allSettled([snowReport(id), terrain(id), stake(id), homeNotices(id)]);
    out[id] = { report: rep.value ?? null, terrain: ter.value ?? null, stake: cam.value?.url ?? null, stakeStatus: cam.value?.status ?? 'error',
      closed: home.value?.closed ?? null, opens: home.value?.opens ?? [], opening: home.value?.opening ?? null, at: Date.now() };
    for (const r of [rep, ter, home]) if (r.reason) errors.push(r.reason.message || String(r.reason));
    // A camera failure is only logged (Workers observability), not listed in `errors`: the page reports those to
    // Sentry, and a flaky camera isn't worth an alert. The card shows "Stake cam not responding".
    if (cam.reason) console.error(`${id} stake: ${cam.reason.message || cam.reason}`);
  }
  const ok = Object.values(out).some(r => r.report || r.terrain);
  return { status: ok ? 200 : 502, body: { resorts: out, errors } };
}

// ---------- plumbing ----------
function cors(req) {
  const o = req.headers.get('origin');
  return o && ORIGINS.some(r => r.test(o)) ? { 'access-control-allow-origin': o, vary: 'origin' } : {};
}
// Browsers get no-store: the ahtang.com zone's Browser Cache TTL raised a 10-minute max-age to 4 hours on the custom
// domain, so the page kept showing a morning's lift holds (Dec 2026). The Worker's own two cache layers cap upstream use.
const json = (body, status, req) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors(req) },
});

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors(req), 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400' } });
    if (req.method !== 'GET') return json({ error: 'GET only' }, 405, req);
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
    const kind = { '/v1/road': 'road', '/v1/drive': 'drive', '/v1/resorts': 'resorts', '/v1/forecast': 'forecast' }[url.pathname];
    if (!kind) return json({ error: 'not found', endpoints: ['/v1/road', '/v1/drive', '/v1/resorts', '/v1/forecast'] }, 404, req);
    // The Refresh button's forecast request skips this data center's cache, so it reaches the Refresher.
    const fresh = kind === 'forecast' && url.searchParams.get('fresh') === '1';

    if (env.RATE_LIMITER) {
      const ip = req.headers.get('cf-connecting-ip') || 'unknown';
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) return json({ error: 'Too many requests; try again in a minute.' }, 429, req);
    }

    // Layer 1: this data center's cache, keyed by path only, so every visitor here shares one answer. The deploy's version
    // is in the key too (VERSION, wrangler.jsonc), so a deploy's first request in each data center goes to the Refresher
    // instead of serving the old code's answer for the rest of its TTL.
    const cache = caches.default, key = new Request(`https://epic-api.cache/${kind}?shape=${SHAPE}&v=${env.VERSION?.id ?? ''}`);
    const hit = fresh ? null : await cache.match(key);
    // The stored copy's max-age is for caches.default only; browsers get no-store (see json()).
    if (hit) { const r = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors(req))) r.headers.set(k, v); r.headers.set('x-cache', 'hit'); r.headers.set('cache-control', 'no-store'); return r; }
    const send = (status, body, ageS, how) => {
      // The forecast is kept here for a minute at most, so a copy fetched for someone's Refresh click in another data
      // center reaches this one within a minute, not after the rest of the TTL.
      const maxAge = Math.max(5, Math.min(kind === 'forecast' ? 60 : Infinity, ttlOf(kind, status) - ageS));
      const res = new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${maxAge}` } });
      ctx.waitUntil(cache.put(key, res.clone()));
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(cors(req))) out.headers.set(k, v);
      out.headers.set('x-cache', how);
      out.headers.set('cache-control', 'no-store');
      return out;
    };
    // Layer 2: the one Refresher Durable Object, which owns the upstream calls for every data center.
    const { status, body, at, fetched } = await env.REFRESHER.get(env.REFRESHER.idFromName('global')).answer(kind, fresh);
    return send(status, body, Math.round((Date.now() - at) / 1000), fetched ? 'miss' : 'shared');
  },
};

// Upstream work for one endpoint: what the Refresher runs at most once per TTL.
async function produce(kind, env) {
  let status = 200, body;
  try {
    if (kind === 'road') {
      const [chp, hw] = await Promise.allSettled([chpIncidents(), highwayText()]);
      body = { chp: chp.value ?? null, highways: hw.value?.highways ?? null, highwaysAsOf: hw.value?.asOf ?? null,
        errors: [chp.reason?.message, hw.reason?.message].filter(Boolean) };
      for (const e of body.errors) console.error(e);
      if (!chp.value && !hw.value) status = 502;
    } else if (kind === 'forecast') {
      ({ status, body } = await forecast());
    } else if (kind === 'resorts') {
      ({ status, body } = await resorts());
      for (const e of body.errors) console.error(e);
    } else {
      ({ status, body } = await drive(env));
    }
  } catch (err) {
    console.error(err.stack || err.message);
    status = 502; body = { error: err.message };
  }
  body.fetched = Date.now();
  return { status, body, at: body.fetched, shape: SHAPE };
}

// A drive leg that failed this time keeps its previous time if that's under 30 minutes old, marked with when it was
// measured (`asOf`), so a TomTom hiccup shows a slightly older time rather than none. The error stays listed.
// A leg TomTom found no route for (`noRoute`) isn't a hiccup, so it keeps nothing.
// This also covers every leg failing at once (a 502): recovered legs make it a 200 again. A 503 for a missing key
// has no `routes`, so it passes through unchanged.
function keepGoodLegs(v, prev) {
  if (!v.body?.routes || !prev?.body?.routes) return v;
  let anyOk = false;
  for (const [id, legs] of Object.entries(v.body.routes)) for (const dir of ['up', 'home']) {
    const old = prev.body.routes[id]?.[dir], asOf = old?.asOf ?? prev.at;
    if (legs[dir]?.error && !legs[dir].noRoute && old?.minutes != null && Date.now() - asOf < 30 * 60e3) legs[dir] = { ...old, asOf };
    if (legs[dir]?.minutes != null || legs[dir]?.noRoute) anyOk = true;
  }
  if (anyOk) v.status = 200;
  return v;
}

// Same for /v1/road: if CHP or the Caltrans text failed this time, keep the previous copy while it's under 30 minutes
// old (`chpAsOf` / `highwaysAsOfMs` say when it was fetched). The failure stays in `errors`.
function keepGoodRoad(v, prev) {
  const p = prev?.body, b = v.body;
  if (!p || !b) return v;
  const fresh = at => Date.now() - at < 30 * 60e3;
  if (b.chp == null && p.chp != null && fresh(p.chpAsOf ?? prev.at)) { b.chp = p.chp; b.chpAsOf = p.chpAsOf ?? prev.at; }
  if (b.highways == null && p.highways != null && fresh(p.highwaysAsOfMs ?? prev.at)) {
    b.highways = p.highways; b.highwaysAsOf = p.highwaysAsOf; b.highwaysAsOfMs = p.highwaysAsOfMs ?? prev.at;
  }
  if (b.chp != null || b.highways != null) v.status = 200;
  return v;
}

// Same for /v1/resorts, per resort and part: a failed snow report or home page keeps the previous one for 6 hours
// (resorts post them once or twice a day), a failed terrain read for 30 minutes (lift holds change by the minute). `at` stays the time
// the kept part was read, so the page can show how old it is.
// A closure for today stays once read while no lift is open, until the day is over (keepToday()), and is inferred when
// the resort says it opens on a later day and no lift is open (closedToday()); `opens` is only for that. `opening` is
// what the resort says about opening (openingNotice()), which the page shows on the card of the day it's about.
function keepGoodResorts(v, prev) {
  const p = prev?.body?.resorts, b = v.body?.resorts;
  if (!b) return v;
  for (const [id, r] of Object.entries(b)) {
    const o = p?.[id], { opens } = r, lifts = r.terrain?.lifts?.[0] ?? null;
    delete r.opens;
    r.closed = closedToday(r.closed, r.opening, lifts, r.terrain?.hours);
    if (!o) continue;
    r.closed = keepToday(r.closed, o.closed, opens, lifts);
    const oAt = part => o[part + 'At'] ?? o.at;
    if (!r.report && o.report && Date.now() - oAt('report') < 6 * 3600e3) { r.report = o.report; r.reportAt = oAt('report'); }
    if (!r.terrain && o.terrain && Date.now() - oAt('terrain') < 30 * 60e3) { r.terrain = o.terrain; r.terrainAt = oAt('terrain'); }
    // A failed home page keeps the closures read before for 6 hours, like the snow report: a closure is posted the day
    // before and doesn't change by the minute.
    if (!r.closed && o.closed && Date.now() - oAt('closed') < 6 * 3600e3) { r.closed = o.closed; r.opening = o.opening ?? null; r.closedAt = oAt('closed'); }
  }
  if (Object.values(b).some(r => r.report || r.terrain)) v.status = 200;
  return v;
}

// A single, global Durable Object (named "global"): all data centers ask it when their own cache misses. It keeps
// the last answer per endpoint (in memory and in its storage, so a restart doesn't refetch) and runs at most one
// upstream refresh per endpoint at a time; callers that arrive during a refresh wait for that same promise. So
// upstream calls are capped at one per TTL (60 s after a failure) however many data centers miss at once.
export class Refresher extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.mem = {};
    this.inflight = {};
  }
  // `fresh` (the forecast's ?fresh=1) refetches a copy that's at least FRESH_FLOOR old, so nobody can make it fetch more
  // often than that, and everyone after gets the new copy.
  // An answer stored by an earlier deploy (`ver`, the VERSION binding's id) is refetched on the first request after the
  // deploy, so a fix shows at once instead of after the TTL (2026-12-30: the closure fix waited behind a 10-minute-old
  // /v1/resorts). It still lends its parts to the new answer below when its SHAPE matches. One extra refresh per
  // endpoint per deploy, so ≤ 16 TomTom calls.
  async answer(kind, fresh = false) {
    const cur = this.mem[kind] ?? (this.mem[kind] = await this.ctx.storage.get(kind));
    const age = Date.now() - cur?.at, ver = this.env.VERSION?.id ?? '';
    if (cur?.shape === SHAPE && (cur.ver ?? '') === ver && age < ttlOf(kind, cur.status) * 1000 && !(fresh && age >= FRESH_FLOOR * 1000)) return { ...cur, fetched: false };
    // Only an answer in the current SHAPE may lend its parts to the new one.
    const prev = cur?.shape === SHAPE ? cur : null;
    this.inflight[kind] ??= produce(kind, this.env).then(v => ({ drive: keepGoodLegs, road: keepGoodRoad, resorts: keepGoodResorts, forecast: keepGoodForecast })[kind](v, prev)).then(async v => {
      v.ver = ver;
      this.mem[kind] = v;
      await this.ctx.storage.put(kind, v);
      return v;
    }).finally(() => { delete this.inflight[kind]; });
    return { ...(await this.inflight[kind]), fetched: true };
  }
}

