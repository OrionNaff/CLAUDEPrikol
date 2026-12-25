/** Route in the URL: #r=<base64url JSON>, so a link opens the same pickup / delivery plan. */
import type { Place } from './geo';
import { clampNum, cleanPlace } from './safe';
import type { StopInfo } from './apptTime';

/** pickup / delivery are On Duty work; via is a place on the way (a truck stop), no work. */
export type StopKind = 'pickup' | 'delivery' | 'via';
/** `info` comes from a rate confirmation: memory only, never stored or put into a link. */
export interface RouteStop {
  id: string; place: Place | null; kind: StopKind; dwellMin: number; info?: StopInfo;
  /** an address from a document waiting for the normal search (memory only) */
  draft?: { text: string; n: number };
}
export interface SharedRoute { start: Place | null; stops: RouteStop[] }

const enc = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const dec = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

const pl = (p: Place) => [+p.lat.toFixed(5), +p.lon.toFixed(5), p.label, p.sub];
/** Links come from anyone: every field is checked, text is plain text of limited length. */
const unpl = (a: unknown): Place | null =>
  Array.isArray(a) ? cleanPlace({ lat: a[0], lon: a[1], label: a[2], sub: a[3] }) : null;

/** At most this many stops, links longer than this are ignored. */
export const MAX_STOPS = 12;
const MAX_LINK = 6000;

/** One stop from storage or a link, or null. */
export function cleanStop(x: unknown): RouteStop | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const place = o.place == null ? null : cleanPlace(o.place);
  if (o.place != null && !place) return null;
  return {
    id: typeof o.id === 'string' && /^[a-z0-9]{1,16}$/.test(o.id) ? o.id : newStopId(),
    place, kind: o.kind === 'pickup' || o.kind === 'via' ? o.kind : 'delivery',
    dwellMin: Math.round(clampNum(o.dwellMin, 0, 1440)),
  };
}

export const newStopId = () => Math.random().toString(36).slice(2, 9).padEnd(4, '0');

export function routeLink(r: SharedRoute): string {
  const body = {
    s: r.start ? pl(r.start) : null,
    p: r.stops.filter((x) => x.place).map((x) => [...pl(x.place!), x.kind === 'pickup' ? 0 : x.kind === 'via' ? 2 : 1, x.dwellMin]),
  };
  return `${location.origin}${location.pathname}#r=${enc(JSON.stringify(body))}`;
}

/** Reads and removes #r=… from the address bar. */
export function takeLinkRoute(): SharedRoute | null {
  const m = /#r=([\w-]+)/.exec(location.hash);
  if (!m) return null;
  if (m[1].length > MAX_LINK) { history.replaceState(null, '', location.pathname + location.search); return null; }
  try {
    const j = JSON.parse(dec(m[1]));
    const raw: unknown[] = Array.isArray(j?.p) ? j.p.slice(0, MAX_STOPS) : [];
    const stops: RouteStop[] = raw.filter(Array.isArray).map((a) => ({
      id: newStopId(), place: unpl(a), kind: (a as unknown[])[4] === 0 ? 'pickup' as const : (a as unknown[])[4] === 2 ? 'via' as const : 'delivery' as const,
      dwellMin: Math.round(clampNum((a as unknown[])[5], 0, 1440)),
    })).filter((x) => x.place);
    history.replaceState(null, '', location.pathname + location.search);
    if (!stops.length) return null;
    return { start: unpl(j.s), stops };
  } catch {
    return null;
  }
}
