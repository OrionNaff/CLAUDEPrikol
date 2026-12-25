/**
 * /api/census?a=<US street address>: server-side lookup in the US Census geocoder (public-domain data).
 * Replaces the old JSONP call, which ran a script from a third-party host inside the page.
 *
 * Safety: fixed upstream host (no SSRF), strict input check, per-IP rate limit, timeout,
 * only the needed fields go back, generic error messages, nothing about the user is logged.
 * Runs as a Vercel function and, for local use, as Vite middleware (see apps/web/vite.config.ts).
 */

const UPSTREAM = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const ADDRESS_RE = /^\d[0-9A-Za-z .,#'&/-]{4,199}$/;

/** @param {unknown} a */
export function validAddress(a) {
  if (typeof a !== 'string') return null;
  const s = a.replace(/\s+/g, ' ').trim();
  return ADDRESS_RE.test(s) ? s : null;
}

/** Fixed-window limiter in memory (per server instance). */
export function makeLimiter(max = 30, windowMs = 60_000) {
  /** @type {Map<string, {n: number, t: number}>} */
  const hits = new Map();
  return (/** @type {string} */ key, now = Date.now()) => {
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > windowMs) hits.delete(k);
    const h = hits.get(key);
    if (!h || now - h.t > windowMs) { hits.set(key, { n: 1, t: now }); return true; }
    h.n += 1;
    return h.n <= max;
  };
}

/**
 * @param {string} address already validated
 * @param {typeof fetch} fetchImpl
 */
export async function censusLookup(address, fetchImpl = fetch) {
  const url = `${UPSTREAM}?address=${encodeURIComponent(address)}&benchmark=Public_AR_Current&format=json`;
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' }, redirect: 'error' });
  if (!r.ok) throw new Error('upstream');
  const j = await r.json();
  const list = Array.isArray(j?.result?.addressMatches) ? j.result.addressMatches : [];
  return list.slice(0, 3).flatMap((/** @type {any} */ m) => {
    const x = Number(m?.coordinates?.x), y = Number(m?.coordinates?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(y) > 90 || Math.abs(x) > 180) return [];
    const c = m.addressComponents ?? {};
    const str = (/** @type {unknown} */ v, n = 120) => String(v ?? '').slice(0, n);
    return [{ address: str(m.matchedAddress, 200), city: str(c.city), state: str(c.state, 2), zip: str(c.zip, 10), lat: y, lon: x }];
  });
}

const limit = makeLimiter();

/**
 * Client address for the rate limit. Forwarding headers can be typed by anyone, so they are trusted only
 * on Vercel, whose edge sets x-real-ip itself; on a local server the socket address is used.
 */
export function clientKey(/** @type {any} */ req, onVercel = !!process.env.VERCEL) {
  if (onVercel) {
    const real = String(req.headers?.['x-real-ip'] ?? '').trim();
    if (real) return real;
  }
  return req.socket?.remoteAddress || 'unknown';
}

function send(/** @type {any} */ res, /** @type {number} */ status, /** @type {unknown} */ body, cache = 'no-store') {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

/** Node / Vercel handler: (req, res). */
export default async function handler(/** @type {any} */ req, /** @type {any} */ res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'method' }); }
  // browsers mark requests from other websites: this endpoint is only for our own page
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: 'origin' });
  if (!limit(clientKey(req))) { res.setHeader('Retry-After', '60'); return send(res, 429, { error: 'rate' }); }
  const q = new URL(req.url ?? '', 'http://x').searchParams.get('a');
  const address = validAddress(q);
  if (!address) return send(res, 400, { error: 'input' });
  try {
    const matches = await censusLookup(address);
    return send(res, 200, { matches }, 'public, max-age=86400');
  } catch {
    console.warn('[census] upstream failed'); // no address, no IP in the log
    return send(res, 502, { error: 'upstream' });
  }
}
