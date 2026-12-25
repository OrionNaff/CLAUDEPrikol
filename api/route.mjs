/**
 * POST /api/route: a truck route through 2..13 US points.
 *
 * Sources, in order:
 *  1. HERE Routing API v8, transportMode=truck, when the server has HERE_API_KEY.
 *  2. Valhalla, costing=truck, when VALHALLA_URL points to your own / paid server.
 *  3. OSRM public demo (car profile) otherwise, or when the others fail. The answer then says
 *     `truck: false`, and the page shows that height and weight were not considered.
 *
 * Every source is turned into one shape: { poly (polyline, 6 digits), miles, legMiles, via, approach, warnings }.
 * Safety as in census.mjs: strict input, fixed hosts, per-IP limit, timeouts, no addresses in logs,
 * keys only from the server environment (never sent to the page).
 */
import { clientKey, makeLimiter } from './census.mjs';

const M_PER_MI = 1609.344;
const HERE_URL = 'https://router.hereapi.com/v8/routes';
const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving/';
const TIMEOUT_MS = 12_000;
/** a length-only answer that takes longer than this is not worth waiting for: the next source is tried */
const MILES_TIMEOUT_MS = 6_000;
const timeout = (req) => AbortSignal.timeout(req.detail === 'miles' ? MILES_TIMEOUT_MS : TIMEOUT_MS);

/** Defaults: 13'6" × 102" × 72', 80,000 lb, 5 axles, no hazmat. */
export const DEFAULT_TRUCK = { heightIn: 162, widthIn: 102, lengthFt: 72, weightLb: 80_000, axles: 5, hazmat: false };

const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const inUS = (lat, lon) => lat >= 17.5 && lat <= 72 && lon >= -180 && lon <= -64;

/**
 * @param {unknown} body
 * @returns {{ points: [number, number][], truck: typeof DEFAULT_TRUCK, alternatives: boolean, detail: 'miles' | 'full' } | null}
 */
export function validRequest(body) {
  if (!body || typeof body !== 'object') return null;
  const b = /** @type {any} */ (body);
  if (!Array.isArray(b.points) || b.points.length < 2 || b.points.length > 13) return null;
  const points = [];
  for (const p of b.points) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [lat, lon] = p;
    if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon) || !inUS(lat, lon)) return null;
    points.push([+lat.toFixed(6), +lon.toFixed(6)]);
  }
  const t = b.truck && typeof b.truck === 'object' ? b.truck : {};
  const truck = {
    heightIn: num(t.heightIn, 84, 180, DEFAULT_TRUCK.heightIn),
    widthIn: num(t.widthIn, 84, 120, DEFAULT_TRUCK.widthIn),
    lengthFt: num(t.lengthFt, 20, 120, DEFAULT_TRUCK.lengthFt),
    weightLb: num(t.weightLb, 5_000, 200_000, DEFAULT_TRUCK.weightLb),
    axles: Math.round(num(t.axles, 2, 12, DEFAULT_TRUCK.axles)),
    hazmat: t.hazmat === true,
  };
  // 'miles': the same route from the same source, only its length (no shape, steps or alternatives): it comes back much faster
  const detail = b.detail === 'miles' ? 'miles' : 'full';
  return { points, truck, alternatives: detail === 'full' && b.alternatives !== false && points.length === 2, detail };
}

// ---------- polylines ----------

/** Google polyline encoding with 6 digits (what Valhalla uses; compact for the page). */
export function encodePoly6(/** @type {[number, number][]} */ coords) {
  let out = '', pLat = 0, pLon = 0;
  const enc = (v) => {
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

export function decodePoly6(/** @type {string} */ s) {
  /** @type {[number, number][]} */
  const out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let r = 0, sh = 0, b;
    do { b = s.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20 && i <= s.length);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) { lat += next(); lon += next(); out.push([lat / 1e6, lon / 1e6]); }
  return out;
}

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** HERE Flexible Polyline (github.com/heremaps/flexible-polyline): version, header, zigzag varints of deltas. */
export function decodeFlexible(/** @type {string} */ s) {
  let i = 0;
  const uvar = () => {
    let r = 0, sh = 0, v;
    do {
      v = ALPHA.indexOf(s[i++]);
      if (v < 0) throw new Error('polyline');
      r += (v & 0x1f) * 2 ** sh; sh += 5;
    } while (v & 0x20);
    return r;
  };
  const svar = () => { const u = uvar(); return u % 2 ? -(u + 1) / 2 : u / 2; };
  if (uvar() !== 1) throw new Error('polyline version');
  const header = uvar();
  const prec = header & 15, third = (header >> 4) & 7;
  const f = 10 ** prec;
  /** @type {[number, number][]} */
  const out = [];
  let lat = 0, lon = 0;
  while (i < s.length) {
    lat += svar(); lon += svar();
    if (third) svar();
    out.push([lat / f, lon / f]);
  }
  return out;
}

// ---------- sources ----------

/** "I-40, I-15": the roads with the most distance. */
function mainRoads(/** @type {Map<string, number>} */ by) {
  return [...by.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k]) => k).join(', ');
}

/** HERE v8, truck profile. Units from the API reference: centimetres and kilograms. */
export async function hereRoute(req, key, fetchImpl = fetch) {
  const { points, truck } = req;
  const q = new URLSearchParams({
    transportMode: 'truck',
    origin: points[0].join(','),
    destination: points[points.length - 1].join(','),
    return: req.detail === 'miles' ? 'summary' : 'polyline,summary',
    ...(req.detail === 'miles' ? {} : { spans: 'routeNumbers,length' }),
    'vehicle[height]': String(Math.round(truck.heightIn * 2.54)),
    'vehicle[width]': String(Math.round(truck.widthIn * 2.54)),
    'vehicle[length]': String(Math.round(truck.lengthFt * 30.48)),
    'vehicle[grossWeight]': String(Math.round(truck.weightLb * 0.45359237)),
    'vehicle[axleCount]': String(truck.axles),
    'vehicle[trailerCount]': '1',
    apiKey: key,
  });
  if (truck.hazmat) q.set('vehicle[shippedHazardousGoods]', 'other');
  if (req.alternatives) q.set('alternatives', '2');
  const via = points.slice(1, -1).map((p) => `via=${p.join(',')}`).join('&');
  const r = await fetchImpl(`${HERE_URL}?${q}${via ? `&${via}` : ''}`, { signal: timeout(req), redirect: 'error' });
  if (!r.ok) throw new Error(`here ${r.status}`);
  const j = await r.json();
  const routes = Array.isArray(j?.routes) ? j.routes : [];
  if (!routes.length) throw new Error('here none');
  return routes.slice(0, 3).map((rt) => {
    const coords = [];
    const legMiles = [];
    const warnings = [];
    const by = new Map();
    for (const s of rt.sections ?? []) {
      const pts = decodeFlexible(String(s.polyline ?? ''));
      coords.push(...(coords.length ? pts.slice(1) : pts));
      legMiles.push(Number(s.summary?.length ?? 0) / M_PER_MI);
      for (const n of s.notices ?? []) {
        warnings.push({ code: String(n.code ?? '').slice(0, 60), title: String(n.title ?? '').slice(0, 200), critical: n.severity === 'critical' });
      }
      for (const sp of s.spans ?? []) {
        const ref = sp.routeNumbers?.[0]?.value;
        if (ref) by.set(String(ref).slice(0, 20), (by.get(ref) ?? 0) + Number(sp.length ?? 0));
      }
    }
    if (req.detail !== 'miles' && coords.length < 2) throw new Error('here shape');
    if (!legMiles.length) throw new Error('here length');
    return { coords, miles: legMiles.reduce((a, b) => a + b, 0), legMiles, via: mainRoads(by), warnings };
  });
}

/** Valhalla /route, truck costing. Units from the API reference: metres and metric tons. */
export async function valhallaRoute(req, base, fetchImpl = fetch) {
  const { points, truck } = req;
  const body = {
    locations: points.map(([lat, lon]) => ({ lat, lon, type: 'break' })),
    costing: 'truck',
    costing_options: {
      truck: {
        height: +(truck.heightIn * 0.0254).toFixed(2),
        width: +(truck.widthIn * 0.0254).toFixed(2),
        length: +(truck.lengthFt * 0.3048).toFixed(2),
        weight: +(truck.weightLb * 0.00045359237).toFixed(2),
        axle_count: truck.axles,
        hazmat: truck.hazmat,
      },
    },
    directions_options: { units: 'miles' },
    ...(req.detail === 'miles' ? { directions_type: 'none' } : {}),
    ...(req.alternatives ? { alternates: 2 } : {}),
  };
  const r = await fetchImpl(`${base.replace(/\/+$/, '')}/route`, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    signal: timeout(req), redirect: 'error',
  });
  if (!r.ok) throw new Error(`valhalla ${r.status}`);
  const j = await r.json();
  const trips = [j?.trip, ...(Array.isArray(j?.alternates) ? j.alternates.map((a) => a?.trip) : [])].filter(Boolean);
  if (!trips.length) throw new Error('valhalla none');
  return trips.slice(0, 3).map((trip) => {
    const coords = [];
    const legMiles = [];
    const by = new Map();
    for (const leg of trip.legs ?? []) {
      const pts = decodePoly6(String(leg.shape ?? ''));
      coords.push(...(coords.length ? pts.slice(1) : pts));
      legMiles.push(Number(leg.summary?.length ?? 0));
      for (const m of leg.maneuvers ?? []) {
        const ref = (m.street_names ?? []).find((n) => /^(I|US|SR|[A-Z]{2})[- ]?\d/.test(String(n)));
        if (ref) by.set(String(ref).slice(0, 20), (by.get(ref) ?? 0) + Number(m.length ?? 0));
      }
    }
    if (req.detail !== 'miles' && coords.length < 2) throw new Error('valhalla shape');
    if (!legMiles.length) throw new Error('valhalla length');
    const last = trip.legs?.[trip.legs.length - 1]?.maneuvers ?? [];
    return { coords, miles: legMiles.reduce((a, b) => a + b, 0), legMiles, via: mainRoads(by), approach: valhallaApproach(last), warnings: [] };
  });
}

/** Last exit and side of the street from Valhalla maneuvers (types 5 / 6 = destination right / left). */
function valhallaApproach(/** @type {any[]} */ ms) {
  const out = {};
  for (let i = ms.length - 1; i >= 0; i--) {
    const ex = ms[i]?.sign?.exit_number_elements?.[0]?.text;
    if (ex) {
      out.exit = String(ex).slice(0, 12);
      const tw = ms[i]?.sign?.exit_toward_elements?.[0]?.text;
      if (tw) out.toward = String(tw).slice(0, 60);
      const hw = (ms[i - 1]?.street_names ?? [])[0];
      if (hw) out.highway = String(hw).slice(0, 20);
      break;
    }
  }
  const end = ms[ms.length - 1];
  if (end?.type === 5) out.side = 'right';
  if (end?.type === 6) out.side = 'left';
  const road = (ms[ms.length - 2]?.street_names ?? [])[0];
  if (road) out.road = String(road).slice(0, 80);
  return Object.keys(out).length ? out : undefined;
}

/** Last highway exit, the street the route ends on, the side of the address (OSRM steps). */
export function osrmApproach(/** @type {any[]} */ steps) {
  if (!Array.isArray(steps) || !steps.length) return undefined;
  const out = {};
  let lastRamp = -1;
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]?.maneuver?.type === 'off ramp') { lastRamp = i; break; }
  if (lastRamp >= 0) {
    const s = steps[lastRamp];
    for (let i = lastRamp - 1; i >= 0; i--) {
      const ref = String(steps[i]?.ref ?? '').split(';')[0].trim();
      if (ref) { out.highway = ref.slice(0, 20); break; }
    }
    if (s.exits) out.exit = String(s.exits).split(';')[0].trim().slice(0, 12);
    if (s.destinations) out.toward = String(s.destinations).split(':').pop().split(',')[0].trim().slice(0, 60);
  }
  const arrive = steps[steps.length - 1];
  if (arrive?.maneuver?.type === 'arrive') {
    const road = String(arrive.name || steps[steps.length - 2]?.name || '').slice(0, 80);
    if (road) out.road = road;
    const m = String(arrive.maneuver.modifier ?? '');
    if (/left/.test(m)) out.side = 'left';
    if (/right/.test(m)) out.side = 'right';
  }
  return Object.keys(out).length ? out : undefined;
}

/** OSRM demo server, car profile: last resort (no truck restrictions). */
export async function osrmRoute(req, fetchImpl = fetch) {
  const coords = req.points.map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(';');
  const q = req.detail === 'miles' ? 'overview=false&steps=false&alternatives=false' : `overview=full&geometries=geojson&steps=true&alternatives=${req.alternatives}`;
  const r = await fetchImpl(`${OSRM_URL}${coords}?${q}`, {
    signal: timeout(req), redirect: 'error',
  });
  if (!r.ok) throw new Error(`osrm ${r.status}`);
  const j = await r.json();
  if (j?.code !== 'Ok' || !Array.isArray(j.routes) || !j.routes.length) throw new Error('osrm none');
  return j.routes.slice(0, 3).map((rt) => {
    const by = new Map();
    for (const leg of rt.legs ?? []) for (const s of leg.steps ?? []) {
      const ref = String(s.ref ?? '').split(';')[0].trim();
      if (ref) by.set(ref.slice(0, 20), (by.get(ref) ?? 0) + Number(s.distance ?? 0));
    }
    return {
      coords: (rt.geometry?.coordinates ?? []).map(([lon, lat]) => [lat, lon]),
      miles: Number(rt.distance) / M_PER_MI,
      legMiles: (rt.legs ?? []).map((l) => Number(l.distance) / M_PER_MI),
      via: mainRoads(by),
      approach: osrmApproach(rt.legs?.[rt.legs.length - 1]?.steps ?? []),
      warnings: [],
    };
  });
}

/**
 * Tries the configured sources in order and returns the first answer.
 * @param {ReturnType<typeof validRequest> & {}} req
 * @param {{ hereKey?: string, valhallaUrl?: string, fetchImpl?: typeof fetch }} env
 */
export async function planRoute(req, env = {}) {
  const f = env.fetchImpl ?? fetch;
  const tries = [];
  if (env.hereKey) tries.push(['here', true, () => hereRoute(req, env.hereKey, f)]);
  if (env.valhallaUrl && /^https:\/\/[^\s/]+/.test(env.valhallaUrl)) tries.push(['valhalla', true, () => valhallaRoute(req, env.valhallaUrl, f)]);
  tries.push(['osrm', false, () => osrmRoute(req, f)]);
  let lastErr = null;
  /** sources that were tried first and did not answer: the page says the route comes from a backup */
  const failed = [];
  for (const [source, truck, run] of tries) {
    try {
      const routes = await run();
      if (routes.length) {
        return {
          source, truck, failed: [...failed],
          routes: req.detail === 'miles'
            ? routes.slice(0, 1).map((r) => ({ miles: r.miles, legMiles: r.legMiles, warnings: r.warnings ?? [] }))
            : routes.map((r) => ({
              poly: encodePoly6(r.coords), miles: r.miles, legMiles: r.legMiles, via: r.via ?? '',
              approach: r.approach, warnings: r.warnings ?? [],
            })),
        };
      }
    } catch (e) {
      lastErr = e;
      failed.push(source);
      console.warn(`[route] ${source} failed`); // no points, no key, no IP in the log
    }
  }
  throw lastErr ?? new Error('no route');
}

const limit = makeLimiter(40, 60_000);

function send(/** @type {any} */ res, /** @type {number} */ status, /** @type {unknown} */ body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

async function readBody(/** @type {any} */ req, max = 16_384) {
  if (req.body && typeof req.body === 'object') return req.body; // Vercel parses JSON itself
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw new Error('too big');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
}

/** Node / Vercel handler: (req, res). */
export default async function handler(/** @type {any} */ req, /** @type {any} */ res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'method' }); }
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: 'origin' });
  if (!String(req.headers?.['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'type' });
  if (!limit(clientKey(req))) { res.setHeader('Retry-After', '60'); return send(res, 429, { error: 'rate' }); }
  let body;
  try { body = await readBody(req); } catch { return send(res, 400, { error: 'input' }); }
  const r = validRequest(body);
  if (!r) return send(res, 400, { error: 'input' });
  try {
    return send(res, 200, await planRoute(r, { hereKey: process.env.HERE_API_KEY, valhallaUrl: process.env.VALHALLA_URL }));
  } catch {
    return send(res, 502, { error: 'upstream' });
  }
}
