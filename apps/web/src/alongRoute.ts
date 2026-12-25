/**
 * Truck stops along a route: pure functions, no network, no DOM.
 *  - every point is projected onto the nearest place on the route line (a segment, not a vertex);
 *  - a grid of segments first narrows the search, so a 2,800-mile route with thousands of points stays fast;
 *  - the corridor is 3 mi; where nothing is that close for 50 mi, it widens to 10 mi and marks those points;
 *  - the same stop from two sources becomes one.
 */

export type StopBrand = 'ta' | 'pilot' | 'loves' | 'other' | 'rest';
export interface StopPoint {
  id: string;
  name: string;
  brand: StopBrand;
  lat: number;
  lon: number;
  /** truck spaces, only when the data says so */
  spots?: number;
  /** amenities the data lists (diesel, showers…); never guessed */
  amen?: string[];
  /** where the point comes from and how old that data is */
  src: string[];
  date?: string;
  hwy?: string;
  city?: string;
  state?: string;
}
export interface AlongStop extends StopPoint {
  /** route mile where the truck passes closest */
  mile: number;
  /** straight-line miles from the route ("≈ off route", not the real detour) */
  off: number;
  /** found only with the wider 10-mile corridor (empty country) */
  wide: boolean;
}

const MI_LAT = 69.0;
const MI_LON = (lat: number) => 69.172 * Math.cos((lat * Math.PI) / 180);
const CELL = 0.15; // degrees, ~10 mi

export interface RouteIndex {
  coords: [number, number][];
  /** route miles at each vertex (geometry scaled to the route's own length) */
  miles: number[];
  grid: Map<string, number[]>;
  bbox: [number, number, number, number];
}

const key = (i: number, j: number) => `${i}:${j}`;

export function indexRoute(coords: [number, number][], routeMiles: number): RouteIndex {
  const miles = [0];
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]];
    const k = MI_LON((a[0] + b[0]) / 2);
    miles.push(miles[i - 1] + Math.hypot((b[0] - a[0]) * MI_LAT, (b[1] - a[1]) * k));
  }
  const total = miles[miles.length - 1] || 1;
  const scale = routeMiles > 0 ? routeMiles / total : 1;
  for (let i = 0; i < miles.length; i++) miles[i] *= scale;
  const grid = new Map<string, number[]>();
  let minLat = 90, minLon = 180, maxLat = -90, maxLon = -180;
  for (let s = 0; s < coords.length - 1; s++) {
    const [a, b] = [coords[s], coords[s + 1]];
    const i0 = Math.floor(Math.min(a[0], b[0]) / CELL), i1 = Math.floor(Math.max(a[0], b[0]) / CELL);
    const j0 = Math.floor(Math.min(a[1], b[1]) / CELL), j1 = Math.floor(Math.max(a[1], b[1]) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = key(i, j);
      const arr = grid.get(k);
      if (arr) arr.push(s); else grid.set(k, [s]);
    }
    minLat = Math.min(minLat, a[0], b[0]); maxLat = Math.max(maxLat, a[0], b[0]);
    minLon = Math.min(minLon, a[1], b[1]); maxLon = Math.max(maxLon, a[1], b[1]);
  }
  return { coords, miles, grid, bbox: [minLat, minLon, maxLat, maxLon] };
}

/** Nearest place on segment s to point p: distance (mi) and route mile there. */
function onSegment(ix: RouteIndex, s: number, lat: number, lon: number): { d: number; mile: number } {
  const a = ix.coords[s], b = ix.coords[s + 1];
  const k = MI_LON(lat);
  const ax = (a[1] - lon) * k, ay = (a[0] - lat) * MI_LAT;
  const bx = (b[1] - lon) * k, by = (b[0] - lat) * MI_LAT;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  const x = ax + dx * t, y = ay + dy * t;
  return { d: Math.hypot(x, y), mile: ix.miles[s] + (ix.miles[s + 1] - ix.miles[s]) * t };
}

/**
 * Where a point meets the route. When the route passes it twice (out and back, a loop),
 * the closest pass wins; passes within a quarter mile of each other count as the same, and then the first one wins.
 */
export function project(ix: RouteIndex, lat: number, lon: number, maxMi: number): { d: number; mile: number } | null {
  const ci = Math.floor(lat / CELL), cj = Math.floor(lon / CELL);
  const ri = Math.ceil(maxMi / (CELL * MI_LAT)), rj = Math.ceil(maxMi / (CELL * Math.max(20, MI_LON(lat))));
  let best: { d: number; mile: number } | null = null;
  const seen = new Set<number>();
  for (let i = ci - ri; i <= ci + ri; i++) for (let j = cj - rj; j <= cj + rj; j++) {
    for (const s of ix.grid.get(key(i, j)) ?? []) {
      if (seen.has(s)) continue;
      seen.add(s);
      const r = onSegment(ix, s, lat, lon);
      if (r.d > maxMi) continue;
      if (!best || r.d < best.d - 0.25 || (Math.abs(r.d - best.d) <= 0.25 && r.mile < best.mile)) best = r;
    }
  }
  return best;
}

export function alongRoute(points: StopPoint[], ix: RouteIndex, corridor = 3, wide = 10, windowMi = 50): AlongStop[] {
  const pad = wide / MI_LAT + 0.05;
  const [a, b, c, d] = ix.bbox;
  const near: AlongStop[] = [], far: AlongStop[] = [];
  for (const p of points) {
    if (p.lat < a - pad || p.lat > c + pad || p.lon < b - pad * 1.6 || p.lon > d + pad * 1.6) continue;
    const r = project(ix, p.lat, p.lon, wide);
    if (!r) continue;
    const x = { ...p, mile: r.mile, off: r.d, wide: r.d > corridor };
    (x.wide ? far : near).push(x);
  }
  // empty country: windows with nothing in the 3-mile corridor take the 10-mile ones
  const covered = new Set(near.map((s) => Math.floor(s.mile / windowMi)));
  const out = [...near, ...far.filter((s) => !covered.has(Math.floor(s.mile / windowMi)))];
  return out.sort((x, y) => x.mile - y.mile);
}

const norm = (s: string) => s.toLowerCase().replace(/travel ?cent(er|re)s?( of america)?|travel (plaza|stop)|truck ?stop|#\s*\d+|\d+/g, '').replace(/[^a-z]/g, '');

/** Two records of one place: within 0.3 mi and the same brand or the same name. */
export function mergeDupes(list: StopPoint[]): StopPoint[] {
  const out: StopPoint[] = [];
  const cellOf = (p: StopPoint) => key(Math.floor(p.lat / 0.01), Math.floor(p.lon / 0.01));
  const grid = new Map<string, number[]>();
  for (const p of list) {
    const ci = Math.floor(p.lat / 0.01), cj = Math.floor(p.lon / 0.01);
    let hit = -1;
    for (let i = ci - 1; i <= ci + 1 && hit < 0; i++) for (let j = cj - 1; j <= cj + 1 && hit < 0; j++) {
      for (const o of grid.get(key(i, j)) ?? []) {
        const q = out[o];
        const dist = Math.hypot((q.lat - p.lat) * MI_LAT, (q.lon - p.lon) * MI_LON(p.lat));
        const same = (q.brand === p.brand && q.brand !== 'other') || (norm(q.name) !== '' && norm(q.name) === norm(p.name))
          || (q.brand === 'rest' && p.brand === 'rest');
        if (dist < 0.3 && same) { hit = o; break; }
      }
    }
    if (hit >= 0) {
      const q = out[hit];
      out[hit] = {
        ...q,
        // the named record wins the name; spaces / amenities from whoever has them
        name: q.name.length >= p.name.length || /parking|rest area/i.test(p.name) ? q.name : p.name,
        brand: q.brand === 'other' ? p.brand : q.brand,
        spots: q.spots ?? p.spots,
        amen: [...new Set([...(q.amen ?? []), ...(p.amen ?? [])])],
        src: [...new Set([...q.src, ...p.src])],
        date: q.date ?? p.date, hwy: q.hwy ?? p.hwy, city: q.city ?? p.city, state: q.state ?? p.state,
      };
      continue;
    }
    out.push(p);
    const k = cellOf(p);
    const arr = grid.get(k);
    if (arr) arr.push(out.length - 1); else grid.set(k, [out.length - 1]);
  }
  return out;
}

export function matchesFilter(s: StopPoint, f: 'all' | 'ta' | 'pilot' | 'loves' | 'rest'): boolean {
  return f === 'all' || s.brand === f;
}

interface PlanSeg { type: string; startMs: number; minutes: number; miles: number; milesFromStart: number }

/** When the truck passes `mile` (drive segments carry the miles). */
export function timeAtMile(segments: PlanSeg[], mile: number, etaMs: number): number {
  for (const s of segments) {
    if (s.type !== 'drive' || s.miles <= 0) continue;
    if (mile <= s.milesFromStart + s.miles + 1e-6) {
      const f = Math.max(0, Math.min(1, (mile - s.milesFromStart) / s.miles));
      return s.startMs + f * s.minutes * 60_000;
    }
  }
  return etaMs;
}

/**
 * Best places for the coming rest: reachable before Drive / Shift run out with at least 30 min to spare,
 * farthest first. `late` = the hours do not reach it before that rest.
 */
export function restPicks(list: AlongStop[], segments: PlanSeg[], etaMs: number, marginMin = 30, take = 3) {
  const rest = segments.find((s) => s.type === 'reset' || s.type === 'restart');
  if (!rest) return { rest: null, best: [] as AlongStop[], late: (_s: AlongStop) => false };
  const limit = rest.startMs - marginMin * 60_000;
  const reach = (s: AlongStop) => s.mile <= rest.milesFromStart + 1e-6 && timeAtMile(segments, s.mile, etaMs) <= limit;
  const best = list.filter((s) => s.brand !== 'other' || s.spots || s.name).filter(reach).sort((a, b) => b.mile - a.mile).slice(0, take);
  return { rest, best, late: (s: AlongStop) => !reach(s) };
}
