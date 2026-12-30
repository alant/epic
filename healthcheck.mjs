// Scheduled health check (run by .github/workflows/healthcheck.yml).
// Checks that the live site is up and that every data source the page depends on (Open-Meteo, NWS, SNOTEL,
// Caltrans CWWP2, the epic-api Worker and the resort pages it reads) still answers the way the page expects, then reports the result to a Sentry cron monitor.
// Sentry alerts when a check fails, and also when check-ins stop arriving
// (e.g. GitHub disabled the scheduled workflow).
//
// Usage: node healthcheck.mjs [site-url]

const SITE = process.argv[2] || 'https://epic.ahtang.com/';
// Public DSN parts of the hao-iv/epic Sentry project (same DSN the page uses).
const CRONS = 'https://o4512544618708992.ingest.us.sentry.io/api/4512641540882432/cron/epic-healthcheck/1821623d465adcec1f4bc1fb47798632/';
const SCHEDULE = '23 */3 * * *';  // keep in sync with the workflow's cron
const UA = { 'user-agent': 'epic.ahtang.com healthcheck (github.com/alant/epic)' };

async function get(url, what, timeout = 30000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeout) }).catch(err => {
    // Node's bare "fetch failed" hides the real cause (DNS, TLS, timeout).
    throw new Error(`${what}: ${err.cause?.message || err.message} for ${url}`);
  });
  if (!r.ok) {
    // Say who refused: Cloudflare's edge (a challenge or block, with its cf-mitigated header and ray ID to look up
    // under Security → Events) or the origin itself, plus the start of the body.
    const h = r.headers, body = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    const edge = [h.get('cf-mitigated') && `cf-mitigated: ${h.get('cf-mitigated')}`, h.get('cf-ray') && `cf-ray: ${h.get('cf-ray')}`].filter(Boolean).join(', ');
    throw new Error(`${what}: HTTP ${r.status} from ${url}${edge ? ` (${edge})` : ''}${body ? ` — ${body}` : ''}`);
  }
  return r;
}
const json = async (url, what, timeout) => (await get(url, what, timeout)).json();

async function checks() {
  const html = await (await get(SITE, 'site')).text();
  if (!html.includes('Epic Tahoe Conditions')) throw new Error(`site: ${SITE} doesn't look like the Epic Tahoe page`);
  const routes = await json(new URL('routes.json', SITE), 'routes.json');
  if (!routes.length || !routes.every(r => r.line?.length > 10)) throw new Error('routes.json: empty or broken');

  // Same parameters as the page (two points instead of six).
  const wx = await json('https://api.open-meteo.com/v1/forecast?latitude=39.2635,39.2747&longitude=-120.133,-120.1206&elevation=2624,1929' +
    '&hourly=temperature_2m,precipitation,snowfall,rain,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,rain_sum,wind_gusts_10m_max,wind_direction_10m_dominant' +
    '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America/Los_Angeles&timeformat=unixtime&past_days=3&forecast_days=10', 'open-meteo');
  if (!Array.isArray(wx) || !wx[0].hourly?.wind_gusts_10m?.length) throw new Error('open-meteo: no hourly data');

  const fc = await json('https://api.weather.gov/gridpoints/REV/32,96/forecast', 'nws forecast');
  if (!fc.properties?.periods?.length) throw new Error('nws forecast: no periods');
  await json('https://api.weather.gov/alerts/active?point=39.2635,-120.133', 'nws alerts');

  const day = t => new Date(t - 8 * 3.6e6).toISOString().slice(0, 10);  // SNOTEL uses PST
  const sn = await json('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=834:CA:SNTL,518:CA:SNTL,1067:CA:SNTL' +
    `&elements=SNWD,WTEQ&duration=HOURLY&beginDate=${day(Date.now() - 2 * 864e5)}%2000:00&endDate=${day(Date.now() + 864e5)}%2000:00`, 'snotel',
    90000);  // NRCS is slow (5–30 s, sometimes more); the page waits 45 s and the check is lenient
  // A station counts only if its newest snow-depth reading is under 12 h old (times are PST all year). The page
  // calls a reading stale after 6 h; the check allows 12 because NRCS often posts a few hours late.
  const newest = st => Math.max(...(st.data || []).filter(e => e.stationElement?.elementCode === 'SNWD')
    .flatMap(e => (e.values || []).filter(v => v.value != null).map(v => Date.parse(v.date.replace(' ', 'T') + ':00-08:00'))), 0);
  const fresh = sn.filter(st => Date.now() - newest(st) < 12 * 3.6e6);
  if (fresh.length < 2) throw new Error(`snotel: only ${fresh.length} of 3 stations have a snow-depth reading from the last 12 h ` +
    `(${sn.map(st => `${st.stationTriplet} ${newest(st) ? new Date(newest(st)).toISOString() : 'none'}`).join(', ')})`);

  let cams = 0;
  for (const kind of ['cc', 'cctv', 'cms', 'lcs']) for (const d of ['3', '10']) {
    const url = `https://cwwp2.dot.ca.gov/data/d${d}/${kind}/${kind}StatusD${d.padStart(2, '0')}.json`;
    const j = await json(url, `caltrans ${kind} d${d}`);
    if (!Array.isArray(j.data) || !j.data.length || !j.data[0][kind]) throw new Error(`caltrans ${kind} d${d}: unexpected shape`);
    if (kind === 'cctv') cams += j.data.filter(x => x.cctv.location.route === 'I-80' && x.cctv.inService === 'true').length;
  }
  if (cams < 10) throw new Error(`caltrans cctv: only ${cams} I-80 cameras in service`);
  // The epic-api Worker (worker/): CHP incidents and Caltrans highway text, and the resort reports. /v1/drive is skipped: it's 503 by design
  // until the TOMTOM_KEY secret is set, and TomTom's free quota is better spent on visitors.
  // The Worker's workers.dev address, not epic-api.ahtang.com: Bot Fight Mode on the ahtang.com zone challenges
  // GitHub's Azure runners (HTTP 403), and on the free plan it can't be skipped for one host. Same Worker, same cache.
  const road = await json('https://epic-api.whatup.workers.dev/v1/road', 'epic-api /v1/road');
  if (!Array.isArray(road.chp) || !road.highways?.['I-80']) throw new Error(`epic-api /v1/road: missing data (${(road.errors || []).join('; ') || 'no chp or highways'})`);
  // /v1/resorts reads the Vail resort pages, so this catches a layout change or Akamai starting to block the Worker.
  const rs = await json('https://epic-api.whatup.workers.dev/v1/resorts', 'epic-api /v1/resorts', 60000);
  const broken = ['northstar', 'heavenly', 'kirkwood'].filter(id => rs.resorts?.[id]?.report?.base == null || !rs.resorts?.[id]?.terrain);
  if (broken.length) throw new Error(`epic-api /v1/resorts: no snow report or terrain for ${broken.join(', ')} (${(rs.errors || []).join('; ') || 'no errors listed'})`);
  // /v1/forecast: Open-Meteo through the Worker. A copy over an hour old means its fetches have failed for that long
  // (the TTL is 15 minutes; it keeps a failed fetch's previous copy), e.g. Cloudflare's shared IPs over Open-Meteo's
  // limit, and visitors are calling Open-Meteo themselves.
  const om = await json('https://epic-api.whatup.workers.dev/v1/forecast', 'epic-api /v1/forecast');
  if (!om.res?.[0]?.hourly?.time?.length) throw new Error(`epic-api /v1/forecast: no forecast (${om.error || 'no hourly data'})`);
  // Written so a missing or non-numeric `fetched` fails too (NaN > 3600e3 would pass).
  const omAge = Date.now() - om.fetched;
  if (!(omAge <= 3600e3)) throw new Error(`epic-api /v1/forecast: last fetched ${Number.isFinite(omAge) ? `${Math.round(omAge / 60e3)} min ago` : 'at an unknown time'} (${(om.errors || []).join('; ') || 'no errors listed'})`);
  const img = await get('https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atdonnersummit/hwy80atdonnersummit.jpg', 'camera image');
  if (!(img.headers.get('content-type') || '').startsWith('image/')) throw new Error('camera image: not an image');
  return `ok, ${routes.length} routes, ${cams} I-80 cameras, ${road.chp.length} CHP incidents, 3 resort reports, forecast`;
}

async function checkIn(status) {
  if (process.env.SENTRY_CHECKIN !== '1') return;
  const res = await fetch(CRONS, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      status,
      monitor_config: {
        schedule: { type: 'crontab', value: SCHEDULE },
        timezone: 'UTC',
        // GitHub runs scheduled workflows late, and now and then skips one, so a single late, skipped
        // or failed run (or a brief NWS/Caltrans blip) shouldn't alert. 4 in a row (~12h) is a real outage.
        checkin_margin: 90,
        max_runtime: 10,
        failure_issue_threshold: 4,
        recovery_threshold: 1,
      },
    }),
    signal: AbortSignal.timeout(30000),
  });
  // A rejected check-in records nothing (and a rejected first one never creates the monitor), so fail the job.
  if (!res.ok) throw new Error(`Sentry check-in (${status}): HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

try {
  console.log(await checks());
  await checkIn('ok');
} catch (err) {
  console.error(err.message);
  await checkIn('error');
  process.exit(1);
}
