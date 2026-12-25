/**
 * After an address is picked: the real building with that number in OpenStreetMap and the place where a truck
 * reaches the address's own street. Loaded only when the first street address is picked (not part of the first page load).
 */
import { compareAddress, sameStreet, type ParsedAddress } from './addressMatch';
import { meters, PRECISION_RANK, type P } from './precise';
import { memGet, memPut, shared, storeGet, storePut } from './routeCache';
import { cleanText } from './safe';

const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** Saved answers are checked like fresh ones before use. */
function okBuilding(b: any): BuildingHit | null {
  if (!b || !num(b.lat, -90, 90) || !num(b.lon, -180, 180) || (b.precision !== 'building' && b.precision !== 'point')) return null;
  const ring = Array.isArray(b.footprint) && b.footprint.length <= MAX_RING && b.footprint.every((c: any) => Array.isArray(c) && num(c[0], -180, 180) && num(c[1], -90, 90)) ? b.footprint : undefined;
  return { lat: b.lat, lon: b.lon, precision: b.precision, footprint: ring };
}
function okAccess(a: any): Access | null {
  return a && num(a.lat, -90, 90) && num(a.lon, -180, 180) ? { lat: a.lat, lon: a.lon, road: cleanText(a.road, 80) } : null;
}


// ---- building lookup in OpenStreetMap ----

const OVERPASS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];
const NUM_RE = /^\d{1,6}[A-Z]?(-\d{1,5})?$/;

interface OsmEl {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number; lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
}

const MAX_RING = 400;
function ringOf(e: OsmEl): [number, number][] | undefined {
  const g = e.geometry;
  if (e.type !== 'way' || !g || g.length < 4 || g.length > MAX_RING) return undefined;
  const a = g[0], z = g[g.length - 1];
  if (a.lat !== z.lat || a.lon !== z.lon) return undefined; // not closed: no area
  return g.map((p) => [p.lon, p.lat]);
}
function centerOf(e: OsmEl): { lat: number; lon: number } | null {
  if (typeof e.lat === 'number' && typeof e.lon === 'number') return { lat: e.lat, lon: e.lon };
  const ring = ringOf(e);
  if (ring) { // area centroid, so the pin lands on the roof, not on a corner
    // relative to the first corner: raw degrees lose the precision a building needs
    const [ox, oy] = ring[0];
    let A = 0, x = 0, y = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const x0 = ring[i][0] - ox, y0 = ring[i][1] - oy, x1 = ring[i + 1][0] - ox, y1 = ring[i + 1][1] - oy;
      const f = x0 * y1 - x1 * y0;
      A += f; x += (x0 + x1) * f; y += (y0 + y1) * f;
    }
    if (Math.abs(A) > 1e-16) return { lon: ox + x / (3 * A), lat: oy + y / (3 * A) };
  }
  if (e.bounds) return { lat: (e.bounds.minlat + e.bounds.maxlat) / 2, lon: (e.bounds.minlon + e.bounds.maxlon) / 2 };
  return null;
}
export function insideRing(pt: { lat: number; lon: number }, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt.lat) !== (yj > pt.lat) && pt.lon < ((xj - xi) * (pt.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface BuildingHit { lat: number; lon: number; precision: 'building' | 'point'; footprint?: [number, number][] }

/**
 * From an Overpass answer: the object that carries exactly this house number on this street
 * (ZIP / city not contradicting), nearest to where the geocoder put it; then its building outline.
 */
export function pickBuilding(els: OsmEl[], want: ParsedAddress, near: { lat: number; lon: number }): BuildingHit | null {
  const addr = els.filter((e) => {
    const t = e.tags ?? {};
    if (!t['addr:housenumber'] || !t['addr:street']) return false;
    return compareAddress(want, {
      number: t['addr:housenumber'], street: t['addr:street'], city: t['addr:city'], state: t['addr:state'], zip: t['addr:postcode'],
    }).length === 0;
  });
  const located = addr.map((e) => ({ e, c: centerOf(e) })).filter((x): x is { e: OsmEl; c: { lat: number; lon: number } } => !!x.c)
    .sort((a, b) => meters(a.c, near) - meters(b.c, near));
  const hit = located[0];
  if (!hit) return null;
  const own = ringOf(hit.e);
  if (own && hit.e.tags?.building) return { ...hit.c, precision: 'building', footprint: own };
  // an address point (or a parcel): the building that contains it
  const bld = els.filter((e) => e.type === 'way' && e.tags?.building && !e.tags['addr:housenumber'])
    .map((e) => ({ e, ring: ringOf(e) })).find((x) => x.ring && insideRing(hit.c, x.ring));
  if (bld?.ring) {
    const c = centerOf(bld.e) ?? hit.c;
    return { ...c, precision: 'building', footprint: bld.ring };
  }
  return { ...hit.c, precision: 'point' };
}

/**
 * One Overpass query. The first mirror gets a head start; if it has not answered by then,
 * the second one is asked too and the first good answer wins (at most two requests).
 */
export async function overpass(query: string, signal?: AbortSignal, headStartMs = 2500, eachMs = 8000): Promise<OsmEl[]> {
  const ac = new AbortController();
  signal?.addEventListener('abort', () => ac.abort(), { once: true });
  const ask = async (url: string): Promise<OsmEl[]> => {
    const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: timeoutSignal(ac.signal, eachMs) });
    if (!r.ok) throw new Error(`overpass ${r.status}`);
    const j = await r.json() as { elements?: OsmEl[] };
    if (!Array.isArray(j.elements)) throw new Error('overpass answer');
    return j.elements.slice(0, 300);
  };
  return new Promise<OsmEl[]>((resolve) => {
    let left = OVERPASS.length, done = false;
    let second: ReturnType<typeof setTimeout> | undefined;
    const finish = (v: OsmEl[]) => { if (done) return; done = true; clearTimeout(second); ac.abort(); resolve(v); };
    const start = (url: string) => ask(url).then(finish, () => { if (--left === 0) finish([]); else startNext(); });
    let next = 1;
    const startNext = () => { if (next < OVERPASS.length && !done) start(OVERPASS[next++]); };
    start(OVERPASS[0]);
    second = setTimeout(startNext, headStartMs);
    signal?.addEventListener('abort', () => finish([]), { once: true });
  });
}

const DAY = 24 * 3_600_000;

export async function findBuilding(p: P, want: ParsedAddress, signal?: AbortSignal): Promise<BuildingHit | null> {
  if (!want.number || !want.street || !NUM_RE.test(want.number)) return null;
  const key = `${want.number}|${want.street}|${want.zip ?? ''}|${p.lat.toFixed(6)},${p.lon.toFixed(6)}|${p.precision ?? ''}`;
  const hit = memGet<{ b: BuildingHit | null }>(`b|${key}`) ?? storeGet<{ b: unknown }>('buildings', key, DAY);
  if (hit) return okBuilding(hit.b);
  return shared(`b|${key}`, async (sig) => {
    const R = p.precision === 'range' || p.precision === 'street' ? 350 : 150;
    const q = `[out:json][timeout:10];nwr["addr:housenumber"="${want.number}"](around:${R},${p.lat.toFixed(6)},${p.lon.toFixed(6)})->.a;`
      + '.a out tags geom 40;way(around.a:25)["building"];out tags geom 60;';
    const els = await overpass(q, sig);
    const b = pickBuilding(els, want, p);
    // OpenStreetMap data (ODbL) may be kept; an empty answer may just be a server hiccup: not kept
    if (b || els.length) { memPut(`b|${key}`, { b }, DAY); storePut('buildings', key, { b }, DAY, 200, 400_000); }
    return b;
  }, signal);
}

// ---- where the truck reaches the address ----

interface Waypoint { name?: string; distance: number; location: [number, number] }

/** The nearest road point on the address's own street (not a side street that happens to be closer). */
export function pickAccess(wps: Waypoint[], street: string | undefined): { lat: number; lon: number; road: string } | null {
  const ok = wps.filter((w) => Array.isArray(w.location) && w.distance < 1500);
  const own = street ? ok.find((w) => w.name && sameStreet(street, w.name)) : undefined;
  const w = own ?? ok[0];
  if (!w) return null;
  return { lon: w.location[0], lat: w.location[1], road: w.name ?? '' };
}

type Access = { lat: number; lon: number; road: string };

export async function findAccess(p: { lat: number; lon: number }, street: string | undefined, signal?: AbortSignal): Promise<Access | null> {
  const key = `${p.lat.toFixed(6)},${p.lon.toFixed(6)}|${street ?? ''}`;
  const hit = memGet<{ a: Access | null }>(`a|${key}`) ?? storeGet<{ a: unknown }>('access', key, DAY);
  if (hit) return okAccess(hit.a);
  return shared(`a|${key}`, async (sig) => {
    try {
      const r = await fetch(`https://router.project-osrm.org/nearest/v1/driving/${p.lon.toFixed(6)},${p.lat.toFixed(6)}?number=8`, { signal: timeoutSignal(sig, 5000) });
      if (!r.ok) return null;
      const j = await r.json() as { code?: string; waypoints?: Waypoint[] };
      if (j.code !== 'Ok' || !Array.isArray(j.waypoints)) return null;
      const a = pickAccess(j.waypoints, street);
      memPut(`a|${key}`, { a }, DAY);
      storePut('access', key, { a }, DAY, 300, 200_000);
      return a;
    } catch (e) {
      if (sig.aborted) throw e;
      return null;
    }
  }, signal).catch(() => null);
}

/** A building this far from the geocoder's point means the entry must be looked up again from the building. */
export const MOVED_M = 25;
/**
 * Once the entry is known, how much longer the building may hold that first answer (so both come as one update);
 * a later building is still applied in the background.
 */
export const BUILDING_WAIT_MS = 300;

const sameAccess = (a?: Access | null, b?: Access | null) =>
  (!a && !b) || (!!a && !!b && Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6);

/**
 * After a pick: the truck entry on the address's street and the building with that number, at the same time.
 * `onUpdate` is called with each better version of the place (at most twice: soon, and when a late building arrives);
 * the promise ends when nothing more will come. Updates stop when `signal` aborts (the address was changed).
 */
export async function resolvePrecise<T extends P>(p: T, signal: AbortSignal | undefined, onUpdate: (better: T) => void,
  /** called once the entry is settled (even with nothing new), before a slow building may still come */
  onEntry?: () => void): Promise<void> {
  if (p.coords || !p.number || !p.street) return;
  const want: ParsedAddress = { number: p.number, street: p.street, zip: p.cand?.zip, city: p.cand?.city, state: p.cand?.state };
  const needBuilding = p.precision !== 'building' || !p.footprint;
  const accessAt0 = findAccess(p, p.street, signal);
  const building = needBuilding ? findBuilding(p, want, signal).catch(() => null) : Promise.resolve(null);
  const early = await Promise.race([
    building.then((b) => ({ b })),
    accessAt0.then(() => new Promise<null>((r) => setTimeout(() => r(null), BUILDING_WAIT_MS))),
  ]);

  const withBuilding = (b: BuildingHit | null): T => (b && (b.precision === 'building' || PRECISION_RANK.point > PRECISION_RANK[p.precision ?? 'area'])
    ? { ...p, lat: b.lat, lon: b.lon, precision: b.precision, footprint: b.footprint, exact: !p.issues?.length }
    : p);
  const accessFor = async (q: T): Promise<Access | null> => (meters(q, p) > MOVED_M ? findAccess(q, p.street, signal) : accessAt0);

  let shown: T = p;
  const emit = (q: T) => {
    if (signal?.aborted) return;
    if (q.lat === shown.lat && q.lon === shown.lon && sameAccess(q.access, shown.access) && q.precision === shown.precision) return;
    shown = q;
    onUpdate(q);
  };

  if (early) { // the building came in time: one update with both
    const q = withBuilding(early.b);
    const a = await accessFor(q);
    emit(a ? { ...q, access: a } : q);
    return;
  }
  // the building is slow: the entry from the geocoder's point now, the building when it comes
  const a0 = await accessAt0;
  emit(a0 ? { ...p, access: a0 } : p);
  onEntry?.();
  const b = await building;
  if (signal?.aborted || !b) return;
  const q = withBuilding(b);
  if (q === p) return;
  const a = await accessFor(q);
  emit(a ? { ...q, access: a } : { ...q, access: shown.access });
}

function timeoutSignal(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  signal?.addEventListener('abort', () => ac.abort(), { once: true });
  ac.signal.addEventListener('abort', () => clearTimeout(t), { once: true });
  return ac.signal;
}
