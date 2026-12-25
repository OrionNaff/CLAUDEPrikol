/**
 * Geocoding (Photon / OpenStreetMap) and routing (OSRM), USA only.
 * Both are free public services with no API key; fine for a dispatcher tool,
 * but for heavy traffic switch to a paid provider or self-hosted instance.
 */

import { parseUsAddress } from './addressMatch';
import { mergeSame, order, rate, type PreciseFields, type Precision } from './precise';

export const TRUCK_MPH = 55;
const M_PER_MI = 1609.344;

/** Lower-48 + a bit of margin: the map never leaves this box. */
export const US_BOUNDS: [[number, number], [number, number]] = [[18, -135], [53, -60]];
const PHOTON_BBOX = '-125.5,24,-66.5,49.5';

export interface Place extends PreciseFields {
  label: string;
  sub: string;
  lat: number;
  lon: number;
  /** typed as coordinates: pick resolves the nearest place name */
  coords?: boolean;
  /** house number, street and place all match the request, and the point is located (not just the street) */
  exact?: boolean;
}

export interface Route {
  /** [lat, lon] pairs */
  coords: [number, number][];
  miles: number;
  /** pure driving time at TRUCK_MPH, minutes */
  truckMin: number;
  via: string;
  /** miles of each leg between consecutive points */
  legMiles: number[];
  /** how the route reaches the final address: last highway exit and the side of the street */
  approach?: Approach;
  /** who built it: HERE / Valhalla consider the truck's size and weight, OSRM is a car route */
  source?: 'here' | 'valhalla' | 'osrm';
  /** what the router says about restrictions it could not respect (shown, never hidden) */
  warnings?: { code: string; title: string; critical: boolean }[];
}

export interface Approach {
  /** highway left at the last exit, e.g. "I 15" */
  highway?: string;
  /** exit number, e.g. "45" */
  exit?: string;
  /** what the exit signs say, e.g. "Lake Mead Boulevard" */
  toward?: string;
  /** street the route ends on */
  road?: string;
  side?: 'left' | 'right';
}

function placeFrom(f: any): Place | null {
  const p = f?.properties ?? {};
  if (p.countrycode && p.countrycode !== 'US') return null;
  const [lon, lat] = f.geometry?.coordinates ?? [];
  if (typeof lat !== 'number') return null;
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = p.name ?? street ?? '';
  const city = p.city ?? (p.type === 'city' ? '' : p.county ?? '');
  const label = name || street || city || p.state || 'Point';
  const sub = [name && street && name !== street ? street : '', city !== label ? city : '', p.state, p.postcode]
    .filter(Boolean).join(', ');
  const precision: Precision = p.housenumber ? 'point' : p.type === 'street' ? 'street'
    : ['city', 'county', 'state', 'district', 'locality', 'postcode'].includes(p.type) ? 'area' : 'point';
  return {
    label, sub, lat, lon, exact: false, precision, src: ['photon'],
    number: p.housenumber, street: p.street,
    cand: { number: p.housenumber, street: p.street, city: p.city, state: p.state, zip: p.postcode },
  };
}

const STATE_CODES: Record<string, string> = {
  AL: 'Alabama', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia',
};

const STATE_CODE: Record<string, string> = Object.fromEntries(Object.entries(STATE_CODES).map(([c, n]) => [n, c]));

/** "3750 N 5th St ...", "12-14 Main Street", "4500B W Hwy 30": starts with a house number and a street word. */
export const looksLikeAddress = (q: string) => /^\s*\d+[a-z]?(-\d+)?\s+[a-z0-9]/i.test(q) && /[a-z]{2,}/i.test(q);

const cache = new Map<string, Place[]>();
const cacheKey = (q: string) => q.trim().toLowerCase().replace(/[.,]+/g, ' ').replace(/\s+/g, ' ');

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) { rej(new Error('aborted')); return; }
  const t = setTimeout(res, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')); }, { once: true });
});

/** Same building? (two services, slightly different points) */
const near = (a: Place, b: Place, m = 250) => haversine([a.lat, a.lon], [b.lat, b.lon]) * M_PER_MI < m;

/**
 * Live search: every service reports as soon as it answers, so the list fills in fast.
 * Street addresses also go to OSM Nominatim (exact house) and the US Census geocoder
 * (every US address range, abbreviations like N / St / Hwy understood); exact matches come first.
 */
export async function searchLive(q: string, signal: AbortSignal | undefined, onUpdate: (list: Place[], done: boolean) => void): Promise<void> {
  const key = cacheKey(q);
  const hit = cache.get(key);
  if (hit) { onUpdate(hit, true); return; }
  const addr = looksLikeAddress(q);
  const want = parseUsAddress(q);
  let census: Place[] = [], nom: Place[] = [], fuzzy: Place[] = [];
  const merged = () => {
    if (!addr) return [...nom, ...fuzzy.filter((f) => !nom.some((n) => near(n, f, 150)))].slice(0, 7);
    // every answer is checked against the request; the same address from several services becomes one entry
    return order(mergeSame(rate(want, [...census, ...nom, ...fuzzy]))).slice(0, 7);
  };
  const emit = () => { if (!signal?.aborted) { const l = merged(); if (l.length) onUpdate(l, false); } };
  const jobs: Promise<unknown>[] = [photonSearch(q, signal).then((r) => { fuzzy = r; emit(); }).catch(() => {})];
  if (addr) {
    jobs.push(censusSearch(q, signal).then((r) => { census = r; emit(); }).catch(() => {}));
    jobs.push(nominatimSearch(q, signal).then((r) => { nom = r; emit(); }).catch(() => {}));
  }
  await Promise.all(jobs);
  if (signal?.aborted) return;
  let list = merged();
  if (!list.length && !addr) { // Photon down or nothing: OSM search, then the plain city list
    nom = await nominatimSearch(q, signal).catch(() => []);
    list = merged();
    if (!list.length) list = await cityFallback(q, signal).catch(() => []);
  }
  if (signal?.aborted) return;
  if (list.length) cache.set(key, list);
  onUpdate(list, true);
}


// ---- OSM Nominatim: exact buildings; its rules ask for at most 1 request per second ----
// A queue, not a running clock: a request cancelled while waiting gives its turn back,
// and the next one goes as soon as a second has passed since the last request really sent.
interface NomTurn { go: () => void; signal?: AbortSignal }
const nomQueue: NomTurn[] = [];
let nomLast = -Infinity;
let nomTimer: ReturnType<typeof setTimeout> | null = null;
export const NOM_GAP_MS = 1000;
function nomPump() {
  if (nomTimer) return;
  while (nomQueue.length && nomQueue[0].signal?.aborted) nomQueue.shift();
  if (!nomQueue.length) return;
  const wait = nomLast + NOM_GAP_MS - Date.now();
  if (wait > 0) { nomTimer = setTimeout(() => { nomTimer = null; nomPump(); }, wait); return; }
  nomLast = Date.now();
  nomQueue.shift()!.go();
  nomPump();
}
/** Resolves when this request may be sent; rejects (and frees the turn) when it is cancelled first. */
export function nominatimTurn(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const turn: NomTurn = { go: resolve, signal };
    signal?.addEventListener('abort', () => {
      const i = nomQueue.indexOf(turn);
      if (i >= 0) nomQueue.splice(i, 1);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
    nomQueue.push(turn);
    nomPump();
  });
}
/** Tests: start with an empty queue. */
export function resetNominatimQueue() { nomQueue.length = 0; nomLast = -Infinity; if (nomTimer) clearTimeout(nomTimer); nomTimer = null; }

async function nominatimSearch(q: string, signal?: AbortSignal): Promise<Place[]> {
  await nominatimTurn(signal);
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&countrycodes=us&addressdetails=1&limit=5&polygon_geojson=1&polygon_threshold=0.000005`;
  const r = await fetch(url, { signal: anySignal(signal, 7000) });
  if (!r.ok) throw new Error(`nominatim ${r.status}`);
  const j = await r.json() as any[];
  return j.map((x) => {
    const a = x.address ?? {};
    const street = [a.house_number, a.road].filter(Boolean).join(' ');
    const city = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.suburb ?? a.county ?? '';
    const st = STATE_CODE[a.state] ?? a.state ?? '';
    const title = street || x.name || city || String(x.display_name).split(',')[0];
    const sub = [title !== city ? city : '', [st, a.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const lat = +x.lat, lon = +x.lon;
    let precision: Precision;
    let footprint: [number, number][] | undefined;
    if (a.house_number) {
      // class place / type house = a number placed along the street by its address range (TIGER / interpolation)
      if (x.category === 'place' && x.type === 'house') precision = 'range';
      else {
        footprint = smallRing(x.geojson, lat, lon);
        precision = footprint && (x.category === 'building' || x.addresstype === 'building' || footprint.length) ? 'building' : 'point';
      }
    } else precision = x.category === 'highway' ? 'street' : x.place_rank >= 30 ? 'point' : 'area';
    return {
      label: title, sub, lat, lon, exact: false, precision, footprint, src: ['osm'],
      number: a.house_number, street: a.road,
      cand: { number: a.house_number, street: a.road, city, state: st, zip: a.postcode },
    };
  });
}

/** A building outline from Nominatim; campuses and other big areas are not one building. */
function smallRing(g: any, lat: number, lon: number): [number, number][] | undefined {
  if (g?.type !== 'Polygon' || !Array.isArray(g.coordinates?.[0])) return undefined;
  const ring = g.coordinates[0] as [number, number][];
  if (ring.length < 4 || ring.length > 400 || !ring.every((c) => Number.isFinite(c?.[0]) && Number.isFinite(c?.[1]))) return undefined;
  const far = ring.reduce((m, c) => Math.max(m, haversine([lat, lon], [c[1], c[0]]) * M_PER_MI), 0);
  return far < 250 ? ring.map((c) => [c[0], c[1]]) : undefined;
}

// ---- US Census geocoder, through our own /api/census (the Census site allows no direct browser calls) ----
const DIRS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW']);
/** "3750 N 5TH ST" -> "3750 N 5th St", "N LAS VEGAS" -> "North Las Vegas" */
function tidy(s: string, city = false): string {
  const words = s.toLowerCase().split(/\s+/).filter(Boolean).map((w, i) => {
    const up = w.toUpperCase();
    if (city && i === 0 && /^[nsew]$/.test(w)) return { n: 'North', s: 'South', e: 'East', w: 'West' }[w]!;
    if (!city && DIRS.has(up)) return up;
    if (/^\d/.test(w)) return w; // 5th, 101, 12a
    return w.replace(/(^|[-'])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
  });
  return words.join(' ');
}

async function censusSearch(q: string, signal?: AbortSignal): Promise<Place[]> {
  if (q.length > 200) return [];
  await sleep(120, signal); // a moment of quiet while the user is still typing
  const r = await fetch(`/api/census?a=${encodeURIComponent(q)}`, { signal: anySignal(signal, 8000) });
  if (!r.ok) return []; // 400 = not an address, 429 = too fast, 5xx = Census down: other services still answer
  const d = await r.json() as { matches?: { address: string; city: string; state: string; zip: string; lat: number; lon: number }[] };
  return (Array.isArray(d.matches) ? d.matches : []).slice(0, 3)
    .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lon))
    .map((m) => {
      const line = tidy(String(m.address).split(',')[0]);
      const parsed = parseUsAddress(line);
      const city = tidy(String(m.city), true), state = String(m.state).slice(0, 2), zip = String(m.zip).slice(0, 10);
      return {
        label: line, sub: `${city}, ${state} ${zip}`.trim(),
        lat: m.lat, lon: m.lon, exact: false, precision: 'range' as const, src: ['census'],
        number: parsed.number, street: parsed.street,
        cand: { number: parsed.number, street: parsed.street, city, state, zip },
      };
    });
}

function anySignal(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  signal?.addEventListener('abort', () => ac.abort(), { once: true });
  ac.signal.addEventListener('abort', () => clearTimeout(t), { once: true });
  return ac.signal;
}

async function cityFallback(q: string, signal?: AbortSignal): Promise<Place[]> {
  // "Houston, TX" / "Houston Texas" -> name + state filter
  const m = /^(.*?)[,\s]+([A-Za-z]{2}|[A-Za-z ]{4,})$/.exec(q.trim());
  let name = q.trim(), state = '';
  if (m) {
    const code = m[2].trim().toUpperCase();
    const full = STATE_CODES[code] ?? Object.values(STATE_CODES).find((x) => x.toLowerCase() === m[2].trim().toLowerCase());
    if (full) { name = m[1].trim(); state = full; }
  }
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=en&countryCode=US`, { signal });
  if (!r.ok) throw new Error(`search: ${r.status}`);
  const j = await r.json() as { results?: { name: string; admin1?: string; latitude: number; longitude: number }[] };
  return (j.results ?? [])
    .filter((x) => !state || x.admin1 === state)
    .slice(0, 6)
    .map((x) => ({ label: x.name, sub: [x.admin1, 'United States'].filter(Boolean).join(', '), lat: x.latitude, lon: x.longitude }));
}

async function photonSearch(q: string, signal?: AbortSignal): Promise<Place[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lang=en&bbox=${PHOTON_BBOX}`;
  // a hung search server must not freeze the input: the other services answer meanwhile
  const r = await fetch(url, { signal: anySignal(signal, 4500) });
  if (!r.ok) throw new Error(`search: ${r.status}`);
  const j = await r.json();
  const out: Place[] = [];
  const seen = new Set<string>();
  for (const f of j.features ?? []) {
    const p = placeFrom(f);
    if (!p) continue;
    const k = `${p.label}|${p.sub}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(p);
    if (out.length >= 6) break;
  }
  return out;
}

/** null = the point is outside the USA. */
export async function reversePlace(lat: number, lon: number): Promise<Place | null> {
  const fallback: Place = { label: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, sub: 'map point', lat, lon };
  let j: any;
  try {
    const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&lang=en`, { signal: AbortSignal.timeout(6000) });
    j = await r.json();
  } catch {
    return fallback; // offline: trust the click
  }
  const f = j.features?.[0];
  if (!f) return null;
  const p = placeFrom(f);
  return p ? { ...p, lat, lon } : null;
}

/**
 * Route through all points in order. With exactly 2 points OSRM also returns up to 2 alternatives
 * (it does not offer alternatives for multi-stop routes).
 */
export async function getRoutes(points: Place[], signal?: AbortSignal): Promise<Route[]> {
  // a known entry point on the address's own street is where the truck really arrives
  const coords = points.map((p) => p.access ?? p).map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}`
    + `?overview=full&geometries=geojson&steps=true&alternatives=${points.length === 2}`;
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`route: ${r.status}`);
  const j = await r.json();
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error('route not found');
  return j.routes.map((rt: any): Route => {
    const miles = rt.distance / M_PER_MI;
    return {
      coords: rt.geometry.coordinates.map(([lon, lat]: number[]) => [lat, lon]),
      miles,
      truckMin: (miles / TRUCK_MPH) * 60,
      via: mainRoads(rt),
      legMiles: (rt.legs ?? []).map((l: any) => l.distance / M_PER_MI),
      approach: approachOf(rt.legs?.[rt.legs.length - 1]?.steps ?? []),
    };
  });
}

/** Last highway exit before the destination, the street it ends on, and the side the address is on. */
export function approachOf(steps: any[]): Approach | undefined {
  if (!Array.isArray(steps) || !steps.length) return undefined;
  const out: Approach = {};
  let lastRamp = -1;
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]?.maneuver?.type === 'off ramp') { lastRamp = i; break; }
  if (lastRamp >= 0) {
    const s = steps[lastRamp];
    for (let i = lastRamp - 1; i >= 0; i--) { // the highway the ramp leaves
      const ref = String(steps[i]?.ref ?? '').split(';')[0].trim();
      if (ref) { out.highway = ref; break; }
    }
    if (s.exits) out.exit = String(s.exits).split(';')[0].trim().slice(0, 12);
    if (s.destinations) out.toward = String(s.destinations).split(':').pop()!.split(',')[0].trim().slice(0, 60);
  }
  const arrive = steps[steps.length - 1];
  if (arrive?.maneuver?.type === 'arrive') {
    out.road = String(arrive.name || steps[steps.length - 2]?.name || '').slice(0, 80) || undefined;
    const m = arrive.maneuver.modifier;
    if (m === 'left' || m === 'sharp left' || m === 'slight left') out.side = 'left';
    if (m === 'right' || m === 'sharp right' || m === 'slight right') out.side = 'right';
  }
  return Object.keys(out).length ? out : undefined;
}

/** "I-40, I-15": the roads the route spends the most distance on. */
function mainRoads(rt: any): string {
  const by = new Map<string, number>();
  for (const leg of rt.legs ?? []) {
    for (const s of leg.steps ?? []) {
      const ref = (s.ref || '').split(';')[0].trim();
      if (!ref) continue;
      by.set(ref, (by.get(ref) ?? 0) + s.distance);
    }
  }
  return [...by.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k]) => k).join(', ');
}

/** Cumulative distance (any unit, consistent) along [lat,lon] points, for placing things by miles. */
export function cumulative(coords: [number, number][]): number[] {
  const out = [0];
  for (let i = 1; i < coords.length; i++) {
    out.push(out[i - 1] + haversine(coords[i - 1], coords[i]));
  }
  return out;
}

export function haversine(a: [number, number], b: [number, number]): number {
  const R = 3958.8; // miles
  const toR = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toR;
  const dLon = (b[1] - a[1]) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Point at `miles` along the route (scaled to the route's own length). */
export function pointAtMiles(route: Route, cum: number[], miles: number): [number, number] {
  const total = cum[cum.length - 1] || 1;
  const target = Math.max(0, Math.min(1, miles / route.miles)) * total;
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] < target) lo = m; else hi = m; }
  const span = cum[hi] - cum[lo] || 1;
  const t = (target - cum[lo]) / span;
  const a = route.coords[lo], b = route.coords[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export interface Coords { lat: number; lon: number; inUS: boolean }

/** Rough box around the 50 states (Alaska, Hawaii, Puerto Rico included). */
function inUSBox(lat: number, lon: number) {
  return lat >= 17.5 && lat <= 72 && lon >= -180 && lon <= -64;
}

/**
 * Digits pasted without a decimal point ("28742946") get one back:
 * latitude always has 2 whole digits in the US, longitude 3 if it starts with 1 (100-180), else 2.
 */
function fixDigits(raw: string, axis: 'lat' | 'lon'): number {
  const neg = raw.startsWith('-');
  const d = raw.replace(/^[-+]/, '');
  if (d.includes('.') || d.length < 5) return Number(raw);
  const whole = axis === 'lon' && d[0] === '1' ? 3 : 2;
  const v = Number(`${d.slice(0, whole)}.${d.slice(whole)}`);
  return neg ? -v : v;
}

/**
 * Reads coordinates in almost any form a dispatcher pastes:
 *  "32.7767, -96.7970", "(32.7767 -96.7970)", "32.7767° N 96.7970° W",
 *  "N32.7767 W96.7970", "32°46'36\"N 96°47'49\"W", "lat: 32.77 lng: -96.79",
 *  "32,7767 -96,7970" (comma decimals), and digits without the point: "(32776700 -96797000)".
 * Order (lat,lon or lon,lat) and a missing minus on US longitudes are fixed automatically.
 * Returns null if the text is not coordinates (an address, a city name…).
 */
export function parseCoords(input: string): Coords | null {
  let s = input.toUpperCase().replace(/[()[\]{}<>]/g, ' ')
    .replace(/\b(LATITUDE|LONGITUDE|LAT|LNG|LON|LONG)\b\s*[:=]?/g, ' ')
    .replace(/[′’]/g, "'").replace(/[″”]/g, '"').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  // Anything besides numbers, separators and N/S/E/W means it is an address, not coordinates.
  if (/[^\d\s.,°'"+\-NSEW;:/]/.test(s)) return null;
  if (/[NSEW]{2,}/.test(s.replace(/\s/g, ''))) return null;
  // European decimals: "32,7767 -96,7970" (no dots at all, comma between digits, space between values).
  if (!s.includes('.') && /\d,\d+\s*[;/ ]\s*[-+NSEW]?\s*\d+,\d/.test(s)) s = s.replace(/(\d),(\d)/g, '$1.$2');

  type Part = { v: number; raw: string; hemi?: string; dms: boolean };
  const parts: Part[] = [];
  const re = /([NSEW])?\s*([-+]?\d+(?:\.\d+)?)\s*(?:°\s*(?:(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*"\s*)?)?)?\s*([NSEW])?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    if (m[0].trim() === '') { re.lastIndex++; continue; }
    const hemi = m[1] || m[5];
    if (m[3] !== undefined) {
      const deg = Math.abs(Number(m[2])) + Number(m[3]) / 60 + (m[4] ? Number(m[4]) / 3600 : 0);
      parts.push({ v: m[2].startsWith('-') ? -deg : deg, raw: m[2], hemi, dms: true });
    } else {
      parts.push({ v: Number(m[2]), raw: m[2], hemi, dms: false });
    }
    if (parts.length > 2) return null;
  }
  if (parts.length !== 2) return null;

  const val = (p: Part, axis: 'lat' | 'lon') => {
    let v = p.dms ? p.v : fixDigits(p.raw, axis);
    if (p.hemi === 'S' || p.hemi === 'W') v = -Math.abs(v);
    if (p.hemi === 'N' || p.hemi === 'E') v = Math.abs(v);
    return v;
  };
  const axisOf = (p: Part) => (p.hemi === 'N' || p.hemi === 'S' ? 'lat' : p.hemi === 'E' || p.hemi === 'W' ? 'lon' : null);

  const [a, b] = parts;
  const ax = axisOf(a), bx = axisOf(b);
  const tries: [Part, Part][] = ax === 'lon' || bx === 'lat' ? [[b, a]] : ax === 'lat' || bx === 'lon' ? [[a, b]] : [[a, b], [b, a]];
  let best: Coords | null = null;
  for (const [pl, po] of tries) {
    const lat = val(pl, 'lat');
    let lon = val(po, 'lon');
    // A US longitude written without the minus ("32.77, 96.79").
    if (!po.hemi && lon > 0 && inUSBox(lat, -lon)) lon = -lon;
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) continue;
    const c = { lat, lon, inUS: inUSBox(lat, lon) };
    if (c.inUS) return c;
    best ??= c;
  }
  return best;
}

export const fmtCoords = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

/** When the truck passes `mile`, from the HOS plan segments (drive segments carry the miles). */
export function timeAtMile(segments: { type: string; startMs: number; minutes: number; miles: number; milesFromStart: number }[], mile: number, etaMs: number): number {
  for (const s of segments) {
    if (s.type !== 'drive' || s.miles <= 0) continue;
    if (mile <= s.milesFromStart + s.miles + 1e-6) {
      const f = Math.max(0, Math.min(1, (mile - s.milesFromStart) / s.miles));
      return s.startMs + f * s.minutes * 60_000;
    }
  }
  return etaMs;
}
