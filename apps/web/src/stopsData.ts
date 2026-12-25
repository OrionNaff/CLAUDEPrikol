/**
 * Where truck stops come from:
 *  1. /stops.json, built by scripts/build-stops.mjs from FHWA / BTS NTAD Truck Stop Parking
 *     (public rest areas and truck parking with space counts, data of 2019-04-09). Loaded once, on the first route.
 *  2. OpenStreetMap through Overpass: TA / Petro, Pilot / Flying J, Love's and other truck stops,
 *     ONE query per route along a simplified line, cached, cancelled when the route changes.
 * If Overpass does not answer, the file's points are still shown.
 */
import { cleanText } from './safe';
import type { StopBrand, StopPoint } from './alongRoute';

let fileStops: Promise<StopPoint[]> | null = null;

export function brandOf(text: string): StopBrand {
  const b = text.toLowerCase();
  if (/pilot|flying ?j/.test(b)) return 'pilot';
  if (/love'?s/.test(b)) return 'loves';
  if (/\bta\b|travel ?centers? of america|\bta express\b|petro\b/.test(b)) return 'ta';
  if (/rest ?(area|stop)|welcome cent|information cent|turnout|parking area/.test(b)) return 'rest';
  return 'other';
}

/** NTAD rows -> points. Exported for tests. */
export function parseStopsFile(j: any): StopPoint[] {
  if (!j || j.v !== 1 || !Array.isArray(j.rows)) return [];
  const date = cleanText(j.date, 10);
  const src = cleanText(j.src, 60) || 'NTAD';
  return j.rows.flatMap((r: unknown[], i: number): StopPoint[] => {
    const [lat, lon, name, spots, hwy, city, state] = r as [number, number, string, number, string, string, string];
    if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    let nm = cleanText(name, 80);
    // many NTAD rows carry only a placeholder name: say where it is instead
    if (!nm || /^NHS Rest Stop or Truck Facility/i.test(nm)) nm = ['Truck parking', cleanText(hwy, 30), cleanText(city, 40)].filter(Boolean).join(' · ');
    const brand = brandOf(nm);
    return [{
      id: `ntad/${i}`, name: nm, brand: brand === 'other' ? 'rest' : brand, lat, lon,
      spots: Number.isInteger(spots) && spots > 0 ? spots : undefined,
      src: [src], date, hwy: cleanText(hwy, 30) || undefined, city: cleanText(city, 40) || undefined, state: cleanText(state, 2) || undefined,
    }];
  });
}

export function loadFileStops(): Promise<StopPoint[]> {
  fileStops ??= fetch('/stops.json').then((r) => (r.ok ? r.json() : null)).then(parseStopsFile).catch(() => { fileStops = null; return []; });
  return fileStops;
}

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
]; // two public servers at most: one query per route, never a burst
const BRANDS = "Pilot|Flying J|Love's|Loves|TA|TA Express|TravelCenters of America|Petro|Petro Stopping Center";

/** Every ~`stepMi` along the route, at most `max` points (Overpass "around" takes a line). */
export function simplifyLine(coords: [number, number][], stepMi = 15, max = 180): [number, number][] {
  if (coords.length < 2) return coords;
  const out: [number, number][] = [coords[0]];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]];
    acc += Math.hypot((b[0] - a[0]) * 69, (b[1] - a[1]) * 69.17 * Math.cos((a[0] * Math.PI) / 180));
    if (acc >= stepMi) { out.push(b); acc = 0; }
  }
  out.push(coords[coords.length - 1]);
  if (out.length <= max) return out;
  const k = out.length / max;
  return Array.from({ length: max }, (_, i) => out[Math.min(out.length - 1, Math.round(i * k))]);
}

export function overpassQuery(line: [number, number][], radiusM = 4900): string {
  const around = `(around:${radiusM},${line.map(([la, lo]) => `${la.toFixed(4)},${lo.toFixed(4)}`).join(',')})`;
  return `[out:json][timeout:55];(`
    + `nwr${around}["amenity"="fuel"]["hgv"="yes"];`
    + `nwr${around}["amenity"="fuel"]["brand"~"^(${BRANDS})$",i];`
    + `nwr${around}["amenity"="truck_stop"];`
    + `nwr${around}["highway"="rest_area"];`
    + `);out center tags 800;`;
}

/** Overpass JSON -> points; tags read as plain text, nothing guessed. Exported for tests. */
export function parseOverpass(j: any, today: string): StopPoint[] {
  const out: StopPoint[] = [];
  for (const el of Array.isArray(j?.elements) ? j.elements : []) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    const tg = el.tags ?? {};
    const brandText = `${tg.brand ?? ''} ${tg.name ?? ''} ${tg.operator ?? ''}`;
    let brand = brandOf(brandText);
    if (tg.highway === 'rest_area') brand = 'rest';
    const name = cleanText(tg.name ?? tg.brand ?? (brand === 'rest' ? 'Rest area' : 'Truck stop'), 80);
    const amen: string[] = [];
    if (tg['fuel:diesel'] === 'yes' || tg['fuel:HGV_diesel'] === 'yes') amen.push('diesel');
    if (tg.shower === 'yes' || tg['amenity:shower'] === 'yes' || tg.showers === 'yes') amen.push('shower');
    if (tg.toilets === 'yes') amen.push('toilets');
    const cap = Number(tg['capacity:hgv'] ?? tg['capacity:truck']);
    out.push({
      id: `osm/${cleanText(el.type, 10)}/${Number(el.id) || 0}`, name, brand, lat, lon,
      spots: Number.isInteger(cap) && cap > 0 && cap < 3000 ? cap : undefined,
      amen: amen.length ? amen : undefined, src: ['OpenStreetMap'], date: today,
      city: cleanText(tg['addr:city'], 40) || undefined, state: cleanText(tg['addr:state'], 2) || undefined,
    });
  }
  return out;
}

const osmCache = new Map<string, StopPoint[]>();

export async function loadOsmStops(coords: [number, number][], signal?: AbortSignal): Promise<StopPoint[]> {
  const line = simplifyLine(coords);
  const key = line.map(([a, b]) => `${a.toFixed(2)},${b.toFixed(2)}`).join(';');
  const hit = osmCache.get(key);
  if (hit) return hit;
  const body = new URLSearchParams({ data: overpassQuery(line) });
  let lastErr: unknown = null;
  for (const url of MIRRORS) {
    const ac = new AbortController();
    const stop = () => ac.abort();
    signal?.addEventListener('abort', stop);
    const timer = setTimeout(stop, 60_000); // public servers took 15-40 s for one route query in testing; it runs in the background
    try {
      const r = await fetch(url, { method: 'POST', body, signal: ac.signal });
      if (!r.ok) { lastErr = new Error(String(r.status)); continue; }
      const list = parseOverpass(await r.json(), new Date().toISOString().slice(0, 10));
      if (osmCache.size > 20) osmCache.clear();
      osmCache.set(key, list);
      return list;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
  throw lastErr ?? new Error('overpass');
}

/** Short neutral tag for the list and the map (no logos). */
export const BRAND_TAG: Record<StopBrand, string> = { ta: 'TA', pilot: 'PFJ', loves: "LOVE'S", rest: 'REST', other: 'STOP' };
