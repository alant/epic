// Runs index.html's main script in a Node vm with stubbed browser globals, so tests call the page's own functions.
// Nothing is fetched: fetch never settles, so the boot refreshes just wait, and timers don't run.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
// The page's own code is the last inline <script> (the others are the Google tag, Sentry and JSON-LD).
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const main = scripts.at(-1);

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

export function loadPage() {
  const store = new Map();
  const ctx = {
    console, URL, URLSearchParams, Intl, Date, Math, JSON, Promise, Map, Set, WeakMap, Symbol, Array, Object, String, Number,
    Boolean, RegExp, Error, TypeError, Proxy, Reflect, encodeURIComponent, decodeURIComponent, structuredClone,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: () => 0, queueMicrotask,
    fetch: () => new Promise(() => {}),
    document: stub(), navigator: { language: 'en-US', languages: ['en-US'], userAgent: 'node' },
    location: new URL('http://localhost:8787/'), history: stub(),
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    L: stub(), Sentry: stub(), ZH: {}, getComputedStyle: () => stub(), ResizeObserver: class { observe() {} disconnect() {} },
    addEventListener() {}, IntersectionObserver: class { observe() {} }, HTMLElement: class {}, Image: class {},
  };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(main, ctx, { filename: 'index.html' });
  // Top-level const and function declarations are visible to a later script in the same context.
  return vm.runInContext('({ data, matchRoads, detourHits, drv, detourBlocked, prepRoute, CHAIN, CLOSED, slowBy, delayText, driveHtml, closureItem, resortHtml, liftSpan, truckOnly, feedGap, feedCache, camBadge, textSpot, locate, spreadPins, bothWays, setRoutes, altShown, RESORTS, AVOID, detourText, closedOn, closedFlag, placeOtherLabels, placeClosedMarks })', ctx);
}

export const routes = () => JSON.parse(readFileSync(new URL('routes.json', root), 'utf8'));
export const fixture = name => JSON.parse(readFileSync(new URL(`test/fixtures/${name}`, root), 'utf8'));
