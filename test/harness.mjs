// Runs index.html's main script in a Node vm with stubbed browser globals, so tests call the page's own functions.
// Nothing is fetched: fetch never settles, so the boot refreshes just wait, and timers don't run.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
// The page's own code is the last inline <script> (the others are the Google tag, Sentry and JSON-LD).
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const main = scripts.at(-1);

// Date with the clock stopped at `now`: no arguments and Date.now() give it, everything else is the real Date.
function fixedDate(now) {
  return class extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  };
}

// A stand-in for any DOM object: every property is another one, calling it returns one, and it iterates as empty.
function stub() {
  const fn = function () {};
  return new Proxy(fn, {
    get: (_, k) => k === Symbol.iterator ? function* () {} : k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : stub(),
    apply: () => stub(),
    construct: () => stub(),
    set: () => true,
  });
}

// A stand-in element that keeps what the page sets on it (innerHTML, …), for a test that checks what got rendered.
function element() {
  const props = {};
  return new Proxy(props, { get: (_, k) => k in props ? props[k] : stub()[k], set: (_, k, v) => { props[k] = v; return true; } });
}

// `elements`: ids whose element keeps what's set on it, returned as `page.el[id]`; every other element is a stub.
// `fetch`: a stand-in for fetch (by default it never settles). The page is visible (`document.hidden` is false).
// `now`: the page's clock (ms), for a test tied to a date on the calendar, such as a holiday blackout.
// `L`: a stand-in for Leaflet, for a test that checks what a map draws.
export function loadPage({ elements = [], fetch = () => new Promise(() => {}), now, L = stub() } = {}) {
  const store = new Map();
  const el = Object.fromEntries(elements.map(id => [id, element()]));
  const document = new Proxy(stub(), { get: (t, k) => k === 'getElementById' ? id => el[id] ?? stub() : k === 'hidden' ? false : t[k] });
  const ctx = {
    console, URL, URLSearchParams, Intl, Date: now == null ? Date : fixedDate(now), Math, JSON, Promise, Map, Set, WeakMap, Symbol, Array, Object, String, Number,
    Boolean, RegExp, Error, TypeError, Proxy, Reflect, encodeURIComponent, decodeURIComponent, structuredClone,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: () => 0, queueMicrotask,
    fetch, AbortSignal,
    document, navigator: { language: 'en-US', languages: ['en-US'], userAgent: 'node' },
    location: new URL('http://localhost:8787/'), history: stub(),
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    L, Sentry: stub(), BOT: false, ZH: {}, getComputedStyle: () => stub(), ResizeObserver: class { observe() {} disconnect() {} },
    addEventListener() {}, IntersectionObserver: class { observe() {} }, HTMLElement: class {}, Image: class {},
  };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(main, ctx, { filename: 'index.html' });
  // Top-level const and function declarations are visible to a later script in the same context.
  const page = vm.runInContext('({ data, renderTabs, matchRoads, detourHits, drv, detourBlocked, prepRoute, CHAIN, CLOSED, slowBy, delayText, driveHtml, closureItem, resortHtml, liftSpan, truckOnly, feedGap, feedCache, camBadge, textSpot, roadItems, locate, spreadPins, bothWays, setRoutes, altShown, altDirs, altTab, caltransQuiet, mapAlt, drawRoutes, RESORTS, AVOID, detourText, closedOn, closedFlag, openingFlag, state, placeOtherLabels, availableDays, renderAll, wxQuery, workerWx, tick, loaded, busy, setWx: (failed, wait = 0) => { wxFailed = failed; wxWaitUntil = wait; }, setWxOkAt: v => { wxOkAt = v; }, setWxRoundAt: v => { wxRoundAt = v; }, lastFailAt: () => lastFailAt })', ctx);
  return Object.assign(page, { el });
}

export const routes = () => JSON.parse(readFileSync(new URL('routes.json', root), 'utf8'));
export const fixture = name => JSON.parse(readFileSync(new URL(`test/fixtures/${name}`, root), 'utf8'));
