/**
 * The trip in one place: route points, routes, the HOS plan, stops along the way, map requests.
 * The panel and the (lazy) map both read from here with selectors, so typing in a field
 * re-renders only what reads that value, never the map.
 */
import { useSyncExternalStore } from 'react';
import type { Arrival, Segment } from '@hos/engine';
import type { Place, Route } from './geo';
import { cleanStop, MAX_STOPS, newStopId, takeLinkRoute, type RouteStop } from './share';
import { cleanPlace } from './safe';
import { DEFAULT_TRUCK, type FailedSource, type MilesResult, type RouteSource, type TruckSpec } from './routing';
import type { AlongStop } from './alongRoute';
import type { WxAlert, WxPoint } from './weather';

export interface LoadInfo { number?: string; brokerMiles?: number; broker?: string; phone?: string; email?: string; rate?: string }
export interface MapPlan { segments: Segment[]; etaMs: number; miles: number; arrivals: Arrival[] }
export type Load = 'idle' | 'loading' | 'ok' | 'fail';
export type StopFilter = 'all' | 'ta' | 'pilot' | 'loves' | 'rest';

export interface TripState {
  start: Place | null;
  stops: RouteStop[];
  routes: Route[];
  sel: number;
  routeState: Load;
  routeErr: 'offline' | 'notfound' | 'failed' | null;
  source: RouteSource | null;
  /** sources tried before the one that answered (the page says a backup was used) */
  failed: FailedSource[];
  /** bumps to ask for the same route again (the Retry button) */
  retry: number;
  /** length of the newest route, before (or without) its full shape: newer than `routes` while set */
  quick: MilesResult | null;
  /** the full route (shape, exits, alternatives) for the newest points */
  shape: Load;
  /** a route to a refined entry point of the same addresses is on its way; the miles shown stay until it comes */
  pending: boolean;
  /** how many address fields are still looking for their building / truck entry */
  entryCheck: number;
  /** which addresses (by text) the routes on screen belong to */
  routeFor: string;
  plan: MapPlan | null;
  tz: string;
  truck: TruckSpec;
  along: { state: Load; list: AlongStop[]; osm: Load };
  showStops: boolean;
  stopFilter: StopFilter;
  /** stop id picked in the list or on the map */
  hi: string | null;
  /** ask the map to look at a spot */
  focus: { lat: number; lon: number; zoom: number; n: number } | null;
  /** ask the map to frame the whole route */
  fit: number;
  /** M key: switch map / satellite (the map listens) */
  layerFlip: number;
  playing: boolean;
  wx: { state: Load; points: WxPoint[]; alerts: WxAlert[]; beyond: boolean };
  toast: string | null;
  /** load details from a rate confirmation (memory only) */
  load: LoadInfo | null;
  /** how much of the map the panel covers (px), so routes are framed in the visible part */
  inset: { left: number; bottom: number };
}

const ls = {
  get<T>(k: string): T | null { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : null; } catch { return null; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

/** Route from a shared link first, then the last one used here (old single-destination format migrated). */
function initialRoute(): { start: Place | null; stops: RouteStop[] } {
  const link = typeof location !== 'undefined' ? takeLinkRoute() : null;
  if (link) return link;
  const v2 = ls.get<{ start?: unknown; stops?: unknown }>('route.v2');
  const stops = Array.isArray(v2?.stops) ? v2!.stops.slice(0, MAX_STOPS).map(cleanStop).filter((x): x is RouteStop => !!x) : [];
  if (stops.length) return { start: cleanPlace(v2?.start), stops };
  return { start: cleanPlace(ls.get('route.from')), stops: [{ id: newStopId(), place: cleanPlace(ls.get('route.to')), kind: 'delivery', dwellMin: 0 }] };
}

function initialTruck(): TruckSpec {
  const t = ls.get<Partial<TruckSpec>>('truck.v1') ?? {};
  const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : d);
  return {
    heightIn: n(t.heightIn, 84, 180, DEFAULT_TRUCK.heightIn), widthIn: n(t.widthIn, 84, 120, DEFAULT_TRUCK.widthIn),
    lengthFt: n(t.lengthFt, 20, 120, DEFAULT_TRUCK.lengthFt), weightLb: n(t.weightLb, 5000, 200000, DEFAULT_TRUCK.weightLb),
    axles: Math.round(n(t.axles, 2, 12, DEFAULT_TRUCK.axles)), hazmat: t.hazmat === true,
  };
}

const FILTERS: StopFilter[] = ['all', 'ta', 'pilot', 'loves', 'rest'];

function createTrip(): TripState {
  const r = typeof window !== 'undefined' ? initialRoute() : { start: null, stops: [{ id: newStopId(), place: null, kind: 'delivery' as const, dwellMin: 0 }] };
  const f = ls.get<string>('stops.filter');
  return {
    ...r, routes: [], sel: 0, routeState: 'idle', routeErr: null, source: null, failed: [], retry: 0, plan: null,
    quick: null, shape: 'idle', pending: false, entryCheck: 0, routeFor: '',
    tz: 'America/Los_Angeles', truck: initialTruck(),
    along: { state: 'idle', list: [], osm: 'idle' },
    showStops: ls.get<boolean>('stops.show') === true,
    stopFilter: FILTERS.includes(f as StopFilter) ? f as StopFilter : 'all',
    hi: null, focus: null, fit: 0, layerFlip: 0, playing: false,
    wx: { state: 'idle', points: [], alerts: [], beyond: false }, toast: null, inset: { left: 0, bottom: 0 }, load: null,
  };
}

let state = createTrip();
const subs = new Set<() => void>();

export const trip = {
  get: () => state,
  set(patch: Partial<TripState> | ((s: TripState) => Partial<TripState>)) {
    const p = typeof patch === 'function' ? patch(state) : patch;
    const next = { ...state, ...p };
    // document details (names, phones, times) stay in memory only
    if (next.start !== state.start || next.stops !== state.stops) ls.set('route.v2', { start: next.start, stops: next.stops.map(({ info: _i, draft: _d, ...x }) => x) });
    if (next.truck !== state.truck) ls.set('truck.v1', next.truck);
    if (next.showStops !== state.showStops) ls.set('stops.show', next.showStops);
    if (next.stopFilter !== state.stopFilter) ls.set('stops.filter', next.stopFilter);
    state = next;
    subs.forEach((f) => f());
  },
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
};

// a route link pasted into a tab where the app is already open
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    const link = takeLinkRoute();
    if (link) trip.set({ start: link.start, stops: link.stops, sel: 0, fit: state.fit + 1 });
  });
}

/** Miles of the newest route: its length if that came first, else the full route. */
export const currentMiles = (s: TripState): { miles: number; legMiles: number[] } | null => s.quick ?? s.routes[s.sel] ?? null;

export function useTrip<T>(pick: (s: TripState) => T): T {
  return useSyncExternalStore(trip.subscribe, () => pick(state), () => pick(state));
}

// ---- actions ----
let toastT = 0;
export function flash(text: string) {
  trip.set({ toast: text });
  clearTimeout(toastT);
  toastT = window.setTimeout(() => trip.set({ toast: null }), 3000);
}
export const setStart = (start: Place | null) => trip.set({ start });
export const setStopPlace = (id: string, place: Place | null) => trip.set((s) => ({ stops: s.stops.map((x) => (x.id === id ? { ...x, place } : x)) }));
export const patchStop = (id: string, p: Partial<RouteStop>) => trip.set((s) => ({ stops: s.stops.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
export const removeStop = (id: string) => trip.set((s) => ({ stops: s.stops.length > 1 ? s.stops.filter((x) => x.id !== id) : s.stops }));
export function addStop(place: Place | null = null, beforeLast = true) {
  trip.set((s) => {
    if (s.stops.length >= MAX_STOPS) return {};
    const st: RouteStop = { id: newStopId(), place, kind: place ? 'delivery' : 'pickup', dwellMin: place ? 0 : 120 };
    return { stops: beforeLast ? [...s.stops.slice(0, -1), st, s.stops[s.stops.length - 1]] : [...s.stops, st] };
  });
}
/** Truck stop picked on the way: becomes a stop at the right place in the order (by its mile). */
export function addStopAtMile(place: Place, mile: number, legMiles: number[]) {
  trip.set((s) => {
    if (s.stops.length >= MAX_STOPS) return {};
    let acc = 0, idx = 0;
    const placed = s.stops.filter((x) => x.place);
    for (; idx < placed.length; idx++) { acc += legMiles[idx] ?? 0; if (mile < acc) break; }
    const before = placed[idx];
    const at = before ? s.stops.indexOf(before) : s.stops.length - 1;
    const st: RouteStop = { id: newStopId(), place, kind: 'via', dwellMin: 0 };
    return { stops: [...s.stops.slice(0, at), st, ...s.stops.slice(at)] };
  });
}
export function reverseRoute() {
  trip.set((s) => {
    const placed = [s.start, ...s.stops.map((x) => x.place)];
    const rev = [...placed].reverse();
    // document details travel with their place: [none for the truck, ...stops] reversed the same way
    const infos = [undefined, ...s.stops.map((x) => x.info)].reverse();
    return { start: rev[0], stops: s.stops.map((x, i) => ({ ...x, place: rev[i + 1], info: infos[i + 1] })) };
  });
}
/** Empties the trip; returns a function that puts it back (the Undo button). */
export function clearRoute(): () => void {
  const { start, stops, load } = state;
  trip.set({ start: null, stops: [{ id: newStopId(), place: null, kind: 'delivery', dwellMin: 0 }], plan: null, hi: null, playing: false, load: null });
  return () => trip.set({ start, stops, load });
}
export const focusOn = (lat: number, lon: number, zoom = 13) => trip.set((s) => ({ focus: { lat, lon, zoom, n: (s.focus?.n ?? 0) + 1 } }));
