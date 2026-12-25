import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCaches, inFlight, shared } from '../src/routeCache';
import { encodePoly6, fetchMiles, fetchRoutes, peekRoute, routePoints } from '../src/routing';
import { BUILDING_WAIT_MS, resolvePrecise } from '../src/entry';
import { nominatimTurn, NOM_GAP_MS, resetNominatimQueue } from '../src/geo';
import { startRoute } from '../src/tripEffects';
import { trip } from '../src/trip';
import type { Place } from '../src/geo';
import { DEFAULT_TRUCK } from '../src/routing';

// ---- a browser-like storage and a scripted network ----
class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}
let store: MemStorage;

type Handler = (url: string, init?: RequestInit) => Promise<Response> | Response;
let calls: { url: string; body: any }[] = [];
function net(h: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body });
    const signal = init?.signal;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return await new Promise<Response>((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      Promise.resolve(h(url, init)).then(resolve, reject);
    });
  }));
}
const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
const later = <T,>(ms: number, v: () => T) => new Promise<T>((r) => setTimeout(() => r(v()), ms));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const DALLAS: Place = { label: 'Dallas', sub: 'TX', lat: 32.7767, lon: -96.797 };
const ATL: Place = { label: 'Atlanta', sub: 'GA', lat: 33.749, lon: -84.388 };
const MEMPHIS: Place = { label: 'Memphis', sub: 'TN', lat: 35.1495, lon: -90.049 };
const milesAnswer = (miles: number, source = 'osrm') => ({ source, truck: source !== 'osrm', failed: [], routes: [{ miles, legMiles: [miles], warnings: [] }] });
const fullAnswer = (miles: number, a: Place = DALLAS, b: Place = ATL, source = 'osrm') => ({
  source, truck: source !== 'osrm', failed: [],
  routes: [{ poly: encodePoly6([[a.lat, a.lon], [b.lat, b.lon]]), miles, legMiles: [miles], via: 'I 20', warnings: [] }],
});
const isMiles = (init?: RequestInit) => typeof init?.body === 'string' && JSON.parse(init.body).detail === 'miles';

beforeEach(() => {
  store = new MemStorage();
  vi.stubGlobal('localStorage', store);
  clearCaches();
  calls = [];
  trip.set({ routes: [], quick: null, routeState: 'idle', shape: 'idle', pending: false, routeFor: '', failed: [], entryCheck: 0 });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('requests asked twice', () => {
  it('the same request at the same time goes out once; it is aborted only when every caller has left', async () => {
    let runs = 0, aborted = false;
    const run = (sig: AbortSignal) => { runs++; if (sig.aborted) aborted = true; sig.addEventListener('abort', () => { aborted = true; }); return later(30, () => 42); };
    const a = new AbortController();
    const p1 = shared('k', run, a.signal);
    const p2 = shared('k', run);
    a.abort();
    await expect(p1).rejects.toThrow();
    expect(await p2).toBe(42);
    expect(runs).toBe(1);
    expect(aborted).toBe(false);
    const b = new AbortController();
    const p3 = shared('k2', run, b.signal);
    b.abort();
    await expect(p3).rejects.toThrow();
    expect(aborted).toBe(true); // nobody waits any more: the network request is stopped
    expect(inFlight()).toBe(0);
  });
});

describe('route cache', () => {
  it('a repeated route needs no request and is ready at once (memory and browser storage)', async () => {
    net((_, init) => json(isMiles(init) ? milesAnswer(781.4) : fullAnswer(781.4)));
    await fetchRoutes([DALLAS, ATL], DEFAULT_TRUCK);
    expect(calls.length).toBe(1);
    const t = performance.now();
    const again = await fetchRoutes([DALLAS, ATL], DEFAULT_TRUCK);
    const m = await fetchMiles([DALLAS, ATL], DEFAULT_TRUCK);
    expect(performance.now() - t).toBeLessThan(100);
    expect(calls.length).toBe(1); // both from the cache: the length comes from the full answer
    expect(again.routes[0].miles).toBe(781.4);
    expect(m.miles).toBe(781.4);
    clearCaches(); // forgets memory and storage
    expect(peekRoute([DALLAS, ATL], DEFAULT_TRUCK).full).toBeNull();
  });

  it('the key holds the exact points, their order and the truck', async () => {
    net((_, init) => json(milesAnswer(isMiles(init) ? 100 : 100)));
    await fetchMiles([DALLAS, ATL], DEFAULT_TRUCK);
    await fetchMiles([ATL, DALLAS], DEFAULT_TRUCK);
    await fetchMiles([DALLAS, ATL], { ...DEFAULT_TRUCK, heightIn: 150 });
    await fetchMiles([{ ...DALLAS, lat: DALLAS.lat + 0.00001 }, ATL], DEFAULT_TRUCK);
    expect(calls.length).toBe(4);
    await fetchMiles([DALLAS, ATL], DEFAULT_TRUCK);
    expect(calls.length).toBe(4);
  });

  it('a HERE answer stays in memory only (its terms do not allow keeping routes)', async () => {
    net(() => json(milesAnswer(500, 'here')));
    await fetchMiles([DALLAS, ATL], DEFAULT_TRUCK);
    expect([...store.m.keys()].some((k) => k.includes('miles'))).toBe(false);
    net(() => json(milesAnswer(500, 'osrm')));
    await fetchMiles([DALLAS, MEMPHIS], DEFAULT_TRUCK);
    expect([...store.m.keys()].some((k) => k.includes('miles'))).toBe(true);
  });
});

describe('miles first, then the full route', () => {
  it('the length shows before the full route, which then replaces it in place', async () => {
    net((_, init) => (isMiles(init) ? later(10, () => json(milesAnswer(781.4))) : later(80, () => json(fullAnswer(781.4)))));
    startRoute([DALLAS, ATL], DEFAULT_TRUCK, 'a');
    expect(trip.get().routeState).toBe('loading');
    await tick(40);
    expect(trip.get().quick?.miles).toBe(781.4);
    expect(trip.get().routeState).toBe('ok');
    expect(trip.get().shape).toBe('loading');
    await tick(80);
    expect(trip.get().quick).toBeNull();
    expect(trip.get().routes[0].miles).toBe(781.4);
    expect(trip.get().shape).toBe('ok');
  });

  it('a late length never overwrites the full route', async () => {
    net((_, init) => (isMiles(init) ? later(80, () => json(milesAnswer(999))) : later(10, () => json(fullAnswer(781.4)))));
    startRoute([DALLAS, ATL], DEFAULT_TRUCK, 'a');
    await tick(120);
    expect(trip.get().quick).toBeNull();
    expect(trip.get().routes[0].miles).toBe(781.4);
  });

  it('two routes answered out of order: the newer one wins', async () => {
    net((_, init) => {
      const pts = JSON.parse(String(init!.body)).points as number[][];
      const toMemphis = pts[1][0] === +MEMPHIS.lat.toFixed(6);
      const ms = toMemphis ? 10 : 90; // the first (older) request answers last
      return later(ms, () => json(isMiles(init) ? milesAnswer(toMemphis ? 452 : 781) : fullAnswer(toMemphis ? 452 : 781, DALLAS, toMemphis ? MEMPHIS : ATL)));
    });
    const stop1 = startRoute([DALLAS, ATL], DEFAULT_TRUCK, 'atl');
    await tick(5);
    stop1(); // the user changed the delivery
    startRoute([DALLAS, MEMPHIS], DEFAULT_TRUCK, 'mem');
    await tick(150);
    expect(trip.get().routes[0].miles).toBe(452);
    expect(trip.get().routeFor).toBe('mem');
  });

  it('a refined entry for the same address keeps the miles on screen, marked, until the new ones come', async () => {
    net((_, init) => later(30, () => json(isMiles(init) ? milesAnswer(781) : fullAnswer(781))));
    startRoute([DALLAS, ATL], DEFAULT_TRUCK, 'same');
    await tick(60);
    const entry = { ...ATL, access: { lat: ATL.lat + 0.001, lon: ATL.lon, road: 'Main St' } };
    net((_, init) => later(30, () => json(isMiles(init) ? milesAnswer(781.6) : fullAnswer(781.6))));
    startRoute([DALLAS, entry], DEFAULT_TRUCK, 'same');
    expect(trip.get().pending).toBe(true);
    expect(trip.get().routes[0].miles).toBe(781); // not hidden
    expect(trip.get().routeState).toBe('ok'); // ETA is not reset
    await tick(60);
    expect(trip.get().pending).toBe(false);
    expect(trip.get().routes[0].miles).toBe(781.6);
  });

  it('a source that fails: the browser asks the public router itself and says the server did not answer', async () => {
    net((url) => {
      if (url === '/api/route') return json({ error: 'upstream' }, 502);
      if (url.includes('overview=false')) return json({ code: 'Ok', routes: [{ distance: 781.4 * 1609.344, legs: [{ distance: 781.4 * 1609.344 }] }] });
      return json({ code: 'Ok', routes: [{ distance: 781.4 * 1609.344, geometry: { coordinates: [[DALLAS.lon, DALLAS.lat], [ATL.lon, ATL.lat]] }, legs: [{ distance: 781.4 * 1609.344, steps: [] }] }] });
    });
    const m = await fetchMiles([DALLAS, ATL], DEFAULT_TRUCK);
    expect(m.failed).toEqual(['server']);
    expect(m.miles).toBeCloseTo(781.4, 6);
    const r = await fetchRoutes([DALLAS, ATL], DEFAULT_TRUCK);
    expect(r.failed).toEqual(['server']);
    expect(Math.abs(r.routes[0].miles - m.miles)).toBeLessThan(0.1);
  });
});

describe('entry and building', () => {
  const ADDR = { label: '3750 N 5th St', sub: 'North Las Vegas, NV 89032', lat: 36.2265, lon: -115.1312, number: '3750', street: 'N 5th St', precision: 'range' as const, exact: true, cand: { number: '3750', street: 'N 5th St', zip: '89032' } };
  const nearest = (lat: number, lon: number) => json({ code: 'Ok', waypoints: [{ name: 'North 5th Street', distance: 20, location: [lon + 0.0002, lat] }] });
  const building = (lat: number, lon: number) => json({ elements: [{ type: 'way', id: 1, tags: { building: 'warehouse', 'addr:housenumber': '3750', 'addr:street': 'North 5th Street' },
    geometry: [{ lat, lon }, { lat, lon: lon + 0.001 }, { lat: lat + 0.001, lon: lon + 0.001 }, { lat: lat + 0.001, lon }, { lat, lon }] }] });

  it('slow Overpass does not hold the entry: it comes first, the late building is applied after', async () => {
    net((url) => (url.includes('nearest') ? later(5, () => nearest(ADDR.lat, ADDR.lon))
      : later(BUILDING_WAIT_MS + 300, () => building(ADDR.lat + 0.002, ADDR.lon))));
    const seen: any[] = [];
    const t = performance.now();
    await resolvePrecise(ADDR, undefined, (p) => seen.push({ p, at: performance.now() - t }));
    expect(seen.length).toBe(2);
    expect(seen[0].p.access).toBeTruthy();
    expect(seen[0].at).toBeLessThan(BUILDING_WAIT_MS + 100);
    expect(seen[1].p.precision).toBe('building');
    // the building is ~220 m from the geocoder's point: its entry was looked up again
    expect(calls.filter((c) => c.url.includes('nearest')).length).toBe(2);
  });

  it('building near the point: the entry is not asked again and the route key does not change', async () => {
    net((url) => (url.includes('nearest') ? nearest(ADDR.lat, ADDR.lon) : building(ADDR.lat - 0.0005, ADDR.lon - 0.0005)));
    const seen: any[] = [];
    await resolvePrecise(ADDR, undefined, (p) => seen.push(p));
    expect(seen.length).toBe(1); // one update with building and entry together
    expect(calls.filter((c) => c.url.includes('nearest')).length).toBe(1);
    const withEntry = { ...ADDR, access: seen[0].access };
    expect(JSON.stringify(routePoints([DALLAS, seen[0]]))).toBe(JSON.stringify(routePoints([DALLAS, withEntry])));
  });

  it('a changed entry changes the route key (the route is asked again)', () => {
    const a = { ...ATL, access: { lat: 33.75, lon: -84.39, road: 'A' } };
    const b = { ...ATL, access: { lat: 33.751, lon: -84.39, road: 'A' } };
    expect(JSON.stringify(routePoints([DALLAS, a]))).not.toBe(JSON.stringify(routePoints([DALLAS, b])));
  });

  it('a second lookup of the same address uses the cache', async () => {
    net((url) => (url.includes('nearest') ? nearest(ADDR.lat, ADDR.lon) : building(ADDR.lat, ADDR.lon)));
    await resolvePrecise(ADDR, undefined, () => {});
    const n = calls.length;
    await resolvePrecise(ADDR, undefined, () => {});
    expect(calls.length).toBe(n);
  });

  it('a saved entry from browser storage is checked before use', async () => {
    const { findAccess } = await import('../src/entry');
    const key = `${ADDR.lat.toFixed(6)},${ADDR.lon.toFixed(6)}|N 5th St`;
    store.setItem('hos.cache.v1.access', JSON.stringify({ [key]: { at: Date.now(), v: { a: { lat: 36.2, lon: -115.1, road: '<img src=x onerror=alert(1)>'.repeat(20) } } } }));
    net(() => { throw new Error('no network expected'); });
    const a = await findAccess(ADDR, 'N 5th St');
    expect(a?.road.length).toBeLessThanOrEqual(80);
    clearCaches(); // drop the memory copy, then plant broken numbers
    store.setItem('hos.cache.v1.access', JSON.stringify({ [key]: { at: Date.now(), v: { a: { lat: 'x', lon: 1e9 } } } }));
    expect(await findAccess(ADDR, 'N 5th St')).toBeNull();
  });

  it('a changed address stops the updates of the old one', async () => {
    net((url) => (url.includes('nearest') ? later(30, () => nearest(ADDR.lat, ADDR.lon)) : later(30, () => building(ADDR.lat, ADDR.lon))));
    const ac = new AbortController();
    const seen: unknown[] = [];
    const done = resolvePrecise(ADDR, ac.signal, (p) => seen.push(p));
    ac.abort();
    await done;
    expect(seen).toEqual([]);
  });
});

describe('Nominatim queue (1 request per second)', () => {
  it('fast typing: cancelled requests give back their turn, the last one goes without waiting for them', async () => {
    resetNominatimQueue();
    const sent: number[] = [];
    const t0 = Date.now();
    await nominatimTurn(); sent.push(Date.now() - t0); // first request goes at once
    const acs = Array.from({ length: 5 }, () => new AbortController());
    const old = acs.map((ac) => nominatimTurn(ac.signal).then(() => 'sent', () => 'cancelled'));
    acs.forEach((ac) => ac.abort()); // the user kept typing
    const last = nominatimTurn().then(() => sent.push(Date.now() - t0));
    expect(await Promise.all(old)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled', 'cancelled']);
    await last;
    expect(sent[1]).toBeGreaterThanOrEqual(NOM_GAP_MS - 5); // the limit holds
    expect(sent[1]).toBeLessThan(NOM_GAP_MS + 300); // and the five cancelled ones cost nothing
  });
});
