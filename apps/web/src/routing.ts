/**
 * Routes for the page: one shape (`Route`) whatever the source.
 * First our own /api/route (HERE truck → Valhalla truck → OSRM), and if that function is not there
 * (old static hosting, offline dev) the OSRM demo straight from the browser, as before.
 */
import { getRoutes, TRUCK_MPH, type Approach, type Place, type Route } from './geo';
import { cleanText } from './safe';
import { memGet, memPut, shared, storeGet, storePut } from './routeCache';

export type RouteSource = 'here' | 'valhalla' | 'osrm';
export interface RouteWarning { code: string; title: string; critical: boolean }

/** Truck size and weight in US units (what dispatchers know). */
export interface TruckSpec { heightIn: number; widthIn: number; lengthFt: number; weightLb: number; axles: number; hazmat: boolean }
export const DEFAULT_TRUCK: TruckSpec = { heightIn: 162, widthIn: 102, lengthFt: 72, weightLb: 80_000, axles: 5, hazmat: false };

export type FailedSource = 'here' | 'valhalla' | 'server';
export interface RouteResult { routes: Route[]; source: RouteSource; truck: boolean; failed: FailedSource[] }
/** Only the length of the route (same route, same source as the full answer): it comes first. */
export interface MilesResult { miles: number; legMiles: number[]; source: RouteSource; truck: boolean; warnings: RouteWarning[]; failed: FailedSource[] }

/** Google polyline, 6 digits (the browser fallback keeps its routes in the same compact form as the server). */
export function encodePoly6(coords: [number, number][]): string {
  let out = '', pLat = 0, pLon = 0;
  const enc = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (x >= 0x20) { s += String.fromCharCode((0x20 | (x & 0x1f)) + 63); x >>>= 5; }
    return s + String.fromCharCode(x + 63);
  };
  for (const [lat, lon] of coords) {
    const a = Math.round(lat * 1e6), b = Math.round(lon * 1e6);
    out += enc(a - pLat) + enc(b - pLon);
    pLat = a; pLon = b;
  }
  return out;
}

/** Google polyline, 6 digits. */
export function decodePoly6(s: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let r = 0, sh = 0, b: number;
    do { b = s.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20 && i <= s.length);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) { lat += next(); lon += next(); out.push([lat / 1e6, lon / 1e6]); }
  return out;
}

const SIDES = new Set(['left', 'right']);
function cleanApproach(a: any): Approach | undefined {
  if (!a || typeof a !== 'object') return undefined;
  const o: Approach = {};
  for (const k of ['highway', 'exit', 'toward', 'road'] as const) { const v = cleanText(a[k], 80); if (v) o[k] = v; }
  if (SIDES.has(a.side)) o.side = a.side;
  return Object.keys(o).length ? o : undefined;
}

/** Turns the server answer into routes; anything malformed is dropped. */
const cleanFailed = (f: unknown): FailedSource[] => (Array.isArray(f) ? f : []).filter((x): x is FailedSource => x === 'here' || x === 'valhalla' || x === 'server').slice(0, 3);
const cleanWarnings = (w: unknown): RouteWarning[] => (Array.isArray(w) ? w : []).slice(0, 10).map((x: any) => ({
  code: cleanText(x?.code, 60), title: cleanText(x?.title, 200), critical: x?.critical === true,
}));

/** The length-only answer; null when it is malformed. */
export function parseMilesAnswer(j: any): MilesResult | null {
  const source: RouteSource = j?.source === 'here' || j?.source === 'valhalla' ? j.source : 'osrm';
  const r = Array.isArray(j?.routes) ? j.routes[0] : null;
  const miles = Number(r?.miles);
  if (!(miles > 0) || !Number.isFinite(miles)) return null;
  const legMiles = Array.isArray(r.legMiles) ? r.legMiles.map(Number).filter((x: number) => Number.isFinite(x) && x >= 0) : [miles];
  return { miles, legMiles, source, truck: source !== 'osrm' && j?.truck === true, warnings: cleanWarnings(r.warnings), failed: cleanFailed(j?.failed) };
}

export function parseRouteAnswer(j: any): RouteResult {
  const source: RouteSource = j?.source === 'here' || j?.source === 'valhalla' ? j.source : 'osrm';
  const routes = (Array.isArray(j?.routes) ? j.routes : []).slice(0, 3).flatMap((r: any): Route[] => {
    const coords = typeof r?.poly === 'string' ? decodePoly6(r.poly) : [];
    const miles = Number(r?.miles);
    if (coords.length < 2 || !(miles > 0) || !coords.every(([a, b]) => Number.isFinite(a) && Number.isFinite(b))) return [];
    return [{
      coords, miles,
      truckMin: (miles / TRUCK_MPH) * 60,
      via: cleanText(r.via, 80),
      legMiles: Array.isArray(r.legMiles) ? r.legMiles.map(Number).filter((x: number) => Number.isFinite(x) && x >= 0) : [miles],
      approach: cleanApproach(r.approach),
      source,
      warnings: (Array.isArray(r.warnings) ? r.warnings : []).slice(0, 10).map((w: any) => ({
        code: cleanText(w?.code, 60), title: cleanText(w?.title, 200), critical: w?.critical === true,
      })),
    }];
  });
  return { routes, source, truck: source !== 'osrm' && j?.truck === true, failed: cleanFailed(j?.failed) };
}

export class RouteError extends Error {
  constructor(readonly kind: 'offline' | 'notfound' | 'failed') { super(kind); }
}

/** Where the truck really goes: the entry found on the address's own street, else the address point. */
export const routePoints = (points: Place[]): [number, number][] =>
  points.map((p) => p.access ?? p).map((p) => [+p.lat.toFixed(6), +p.lon.toFixed(6)]);

/** The cache key: exact points in order, the truck, and what was asked (length or full route). */
const keyOf = (detail: 'miles' | 'full', pts: [number, number][], truck: TruckSpec) =>
  `${detail}|${JSON.stringify(pts)}|${truck.heightIn},${truck.widthIn},${truck.lengthFt},${truck.weightLb},${truck.axles},${truck.hazmat ? 1 : 0}`;

const TTL = 12 * 3_600_000;
const API_MS = { miles: 7_000, full: 20_000 };
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
const M_PER_MI = 1609.344;

/** Keeps an answer: memory always; browser storage only for sources whose terms allow it (not HERE). */
function keep(kind: 'miles' | 'full', key: string, answer: any) {
  memPut(key, answer, TTL);
  if (answer?.source === 'here') return;
  if (kind === 'miles') storePut('miles', key, answer, TTL, 300, 200_000);
  else storePut('routes', key, answer, TTL, 8, 1_500_000);
}

function known(kind: 'miles' | 'full', key: string): any {
  const m = memGet<any>(key);
  if (m) return m;
  const s = storeGet<any>(kind === 'miles' ? 'miles' : 'routes', key, TTL);
  if (s) memPut(key, s, TTL);
  return s;
}

/** Cached answers right away (no network): the full route, else at least its length. */
export function peekRoute(points: Place[], truck: TruckSpec): { full: RouteResult | null; miles: MilesResult | null } {
  const pts = routePoints(points);
  const f = known('full', keyOf('full', pts, truck));
  const full = f ? parseRouteAnswer(f) : null;
  if (full?.routes.length) return { full, miles: null };
  const m = known('miles', keyOf('miles', pts, truck));
  return { full: null, miles: m ? parseMilesAnswer(m) : null };
}

async function callApi(body: object, ms: number, signal: AbortSignal): Promise<Response | null> {
  try {
    return await fetch('/api/route', {
      method: 'POST', signal: anySignal(signal, ms), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch (e) {
    if (signal.aborted) throw e;
    return null; // no answer in time / no function here: the browser fallback below
  }
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Length of the route through all points, as soon as the router knows it. */
export async function fetchMiles(points: Place[], truck: TruckSpec, signal?: AbortSignal): Promise<MilesResult> {
  const pts = routePoints(points);
  const key = keyOf('miles', pts, truck);
  const full = known('full', keyOf('full', pts, truck));
  if (full) { const r = parseRouteAnswer(full).routes[0]; if (r) return { miles: r.miles, legMiles: r.legMiles, source: r.source ?? 'osrm', truck: full.truck === true, warnings: r.warnings ?? [], failed: cleanFailed(full.failed) }; }
  const hit = known('miles', key);
  const parsedHit = hit ? parseMilesAnswer(hit) : null;
  if (parsedHit) return parsedHit;
  if (offline()) throw new RouteError('offline');
  return shared(key, async (sig) => {
    const r = await callApi({ points: pts, truck, detail: 'miles' }, API_MS.miles, sig);
    if (r?.ok) {
      const j = await r.json();
      const res = parseMilesAnswer(j);
      if (!res) throw new RouteError('notfound');
      keep('miles', key, j);
      return res;
    }
    if (r && r.status === 400) throw new RouteError('notfound');
    // the public demo straight from the browser (car profile), length only
    const o = await fetch(`${OSRM}${pts.map(([la, lo]) => `${lo.toFixed(6)},${la.toFixed(6)}`).join(';')}?overview=false&steps=false&alternatives=false`, { signal: anySignal(sig, API_MS.miles) })
      .then((x) => (x.ok ? x.json() : null)).catch((e) => { if (sig.aborted) throw e; return null; });
    const rt = o?.code === 'Ok' ? o.routes?.[0] : null;
    if (!rt) throw new RouteError(o?.code === 'NoRoute' ? 'notfound' : offline() ? 'offline' : 'failed');
    const j = { source: 'osrm', truck: false, failed: ['server'], routes: [{ miles: rt.distance / M_PER_MI, legMiles: (rt.legs ?? []).map((l: any) => l.distance / M_PER_MI), warnings: [] }] };
    keep('miles', key, j);
    return parseMilesAnswer(j)!;
  }, signal);
}

/** The full route: shape, exits, alternatives. */
export async function fetchRoutes(points: Place[], truck: TruckSpec, signal?: AbortSignal): Promise<RouteResult> {
  const pts = routePoints(points);
  const key = keyOf('full', pts, truck);
  const hit = known('full', key);
  if (hit) { const res = parseRouteAnswer(hit); if (res.routes.length) return res; }
  if (offline()) throw new RouteError('offline');
  return shared(key, async (sig) => {
    const r = await callApi({ points: pts, truck, alternatives: pts.length === 2 }, API_MS.full, sig);
    if (r?.ok) {
      const j = await r.json();
      const res = parseRouteAnswer(j);
      if (!res.routes.length) throw new RouteError('notfound');
      keep('full', key, j);
      return res;
    }
    if (r && r.status === 400) throw new RouteError('notfound');
    // no function here (404 / 405 on a plain static server) or it failed: the public demo, car profile
    try {
      const routes = await getRoutes(points, anySignal(sig, API_MS.full));
      const j = {
        source: 'osrm', truck: false, failed: ['server'],
        routes: routes.map((x) => ({ poly: encodePoly6(x.coords), miles: x.miles, legMiles: x.legMiles, via: x.via, approach: x.approach, warnings: [] })),
      };
      keep('full', key, j);
      return parseRouteAnswer(j);
    } catch (e) {
      if (sig.aborted) throw e;
      if (offline()) throw new RouteError('offline');
      throw new RouteError(/not found/.test(String((e as Error).message)) ? 'notfound' : 'failed');
    }
  }, signal);
}

/** Aborts on the caller's signal or after `ms`. */
function anySignal(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  if (signal?.aborted) ac.abort();
  signal?.addEventListener('abort', () => ac.abort(), { once: true });
  ac.signal.addEventListener('abort', () => clearTimeout(t), { once: true });
  return ac.signal;
}
