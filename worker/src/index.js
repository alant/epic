import { DurableObject } from 'cloudflare:workers';

// epic-api: the small backend for epic.ahtang.com. It fetches sources a browser can't read directly
// (no CORS headers) and serves them as JSON:
//
//   GET /v1/road    CHP incidents in the Tahoe areas + Caltrans highway conditions text (I-80, US-50, SR-88/89/267)
//   GET /v1/drive   live drive times for each route, both directions (TomTom routing; needs the TOMTOM_KEY secret)
//
// Lift status isn't here: the Vail resort sites (Akamai bot check) and liftie.info (Cloudflare challenge) both
// refused requests from Workers in Dec 2026, so it would need a real headless browser.
//
// Answers are cached in two layers: the Cache API (per Cloudflare data center, free and instant), then one global
// Refresher Durable Object that holds the last answer and is the only place upstream calls happen, one refresh at a
// time per endpoint. So upstream sites (and TomTom's daily quota: 8 calls per 10-minute refresh, ~1,150 a day) see at most
// one refresh per TTL in total, whatever the number of data centers or concurrent visitors. A per-IP rate limit (RATE_LIMITER binding) turns away
// anything hammering the Worker itself. Only the site's origins get CORS headers.

const ORIGINS = [/^https:\/\/epic\.ahtang\.com$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
const UA = 'epic.ahtang.com (+https://epic.ahtang.com; conditions page)';
// Bump SHAPE when an answer's JSON shape changes, so the Refresher drops stored answers from the old code at once.
const SHAPE = 3;
// How long an answer counts as fresh: the full TTL for any 200, even a partial one (retrying every minute because one
// TomTom leg keeps failing would multiply TomTom calls ~10x and use up the daily quota), 60 s for a full failure.
const ttlOf = (kind, status) => status === 200 ? TTL[kind] : 60;
const TTL = { road: 300, drive: 600 };  // seconds; drive: 8 TomTom calls per refresh, ~1,150 a day (free tier 2,500)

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
// are kept; the Bay Area and Sacramento items don't matter for the drive.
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
    out[route] = sections.filter(s => /SIERRA|TAHOE/i.test(s.area) && s.items.length);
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
async function drive(env) {
  if (!env.TOMTOM_KEY) {
    const msg = 'Drive times are off: TOMTOM_KEY is not set on the epic-api Worker (wrangler secret put TOMTOM_KEY)';
    console.error(msg);
    return { status: 503, body: { error: msg } };
  }
  // Both directions per route: "up" from the start of the mountain drive to the resort, "home" the reverse
  // (Sunday-evening traffic home can be far worse than the drive up). 8 TomTom calls per refresh.
  const routes = {}, errors = [];
  const legs = Object.entries(DRIVES).flatMap(([id, pts]) => [[id, 'up', pts], [id, 'home', [...pts].reverse()]]);
  // TomTom's free tier allows a few requests a second, so the legs go one at a time (~2-3 s in all).
  for (const [id, dir, pts] of legs) await (async () => {
    const path = pts.map(p => p.join(',')).join(':');
    routes[id] ??= {};
    // Each leg fails on its own (timeout, network, bad body), so the others still come back. Only the error's
    // name is kept: a fetch error message can include the URL, and the URL holds TOMTOM_KEY.
    const fail = msg => { routes[id][dir] = { error: `TomTom: ${msg}` }; errors.push(`${id} ${dir}: TomTom ${msg}`); console.error(`TomTom ${id} ${dir}: ${msg}`); };
    try {
      const res = await fetch(`https://api.tomtom.com/routing/1/calculateRoute/${path}/json?traffic=true&computeTravelTimeFor=all&routeType=fastest&key=${env.TOMTOM_KEY}`,
        { signal: AbortSignal.timeout(5000) });  // 8 legs in a row: at most 40 s, under the page's 45 s timeout
      if (!res.ok) return fail(`HTTP ${res.status}`);
      const s = (await res.json()).routes?.[0]?.summary;
      if (!s) return fail('returned no route');
      routes[id][dir] = { minutes: Math.round(s.travelTimeInSeconds / 60), noTraffic: Math.round((s.noTrafficTravelTimeInSeconds ?? s.travelTimeInSeconds) / 60),
        typical: s.historicTrafficTravelTimeInSeconds ? Math.round(s.historicTrafficTravelTimeInSeconds / 60) : null,
        delay: Math.round((s.trafficDelayInSeconds || 0) / 60), miles: Math.round(s.lengthInMeters / 1609.34) };
    } catch (err) { fail(err.name || 'request failed'); }
  })();
  // Some legs failing is still a 200 with `errors` listed, so the page can show which ones are missing;
  // all of them failing is a 502.
  const ok = Object.values(routes).some(r => r.up?.minutes != null || r.home?.minutes != null);
  return { status: ok ? 200 : 502, body: { routes, errors } };
}

// ---------- plumbing ----------
function cors(req) {
  const o = req.headers.get('origin');
  return o && ORIGINS.some(r => r.test(o)) ? { 'access-control-allow-origin': o, vary: 'origin' } : {};
}
const json = (body, status, req, maxAge) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${maxAge || 0}`, ...cors(req) },
});

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors(req), 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400' } });
    if (req.method !== 'GET') return json({ error: 'GET only' }, 405, req);
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
    const kind = { '/v1/road': 'road', '/v1/drive': 'drive' }[url.pathname];
    if (!kind) return json({ error: 'not found', endpoints: ['/v1/road', '/v1/drive'] }, 404, req);

    if (env.RATE_LIMITER) {
      const ip = req.headers.get('cf-connecting-ip') || 'unknown';
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) return json({ error: 'Too many requests; try again in a minute.' }, 429, req);
    }

    // Layer 1: this data center's cache, keyed by path only, so every visitor here shares one answer.
    const cache = caches.default, key = new Request(`https://epic-api.cache/${kind}?shape=${SHAPE}`);  // new shape, new key
    const hit = await cache.match(key);
    if (hit) { const r = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors(req))) r.headers.set(k, v); r.headers.set('x-cache', 'hit'); return r; }
    const send = (status, body, ageS, how) => {
      const maxAge = Math.max(5, ttlOf(kind, status) - ageS);
      const res = new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${maxAge}` } });
      ctx.waitUntil(cache.put(key, res.clone()));
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(cors(req))) out.headers.set(k, v);
      out.headers.set('x-cache', how);
      return out;
    };
    // Layer 2: the one Refresher Durable Object, which owns the upstream calls for every data center.
    const { status, body, at, fresh } = await env.REFRESHER.get(env.REFRESHER.idFromName('global')).answer(kind);
    return send(status, body, Math.round((Date.now() - at) / 1000), fresh ? 'miss' : 'shared');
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
// This also covers every leg failing at once (a 502): recovered legs make it a 200 again. A 503 for a missing key
// has no `routes`, so it passes through unchanged.
function keepGoodLegs(v, prev) {
  if (!v.body?.routes || !prev?.body?.routes) return v;
  let anyOk = false;
  for (const [id, legs] of Object.entries(v.body.routes)) for (const dir of ['up', 'home']) {
    const old = prev.body.routes[id]?.[dir], asOf = old?.asOf ?? prev.at;
    if (legs[dir]?.error && old?.minutes != null && Date.now() - asOf < 30 * 60e3) legs[dir] = { ...old, asOf };
    if (legs[dir]?.minutes != null) anyOk = true;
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
  async answer(kind) {
    const cur = this.mem[kind] ?? (this.mem[kind] = await this.ctx.storage.get(kind));
    if (cur?.shape === SHAPE && Date.now() - cur.at < ttlOf(kind, cur.status) * 1000) return { ...cur, fresh: false };
    // Only an answer in the current SHAPE may lend its parts to the new one.
    const prev = cur?.shape === SHAPE ? cur : null;
    this.inflight[kind] ??= produce(kind, this.env).then(v => kind === 'drive' ? keepGoodLegs(v, prev) : keepGoodRoad(v, prev)).then(async v => {
      this.mem[kind] = v;
      await this.ctx.storage.put(kind, v);
      return v;
    }).finally(() => { delete this.inflight[kind]; });
    return { ...(await this.inflight[kind]), fresh: true };
  }
}

