/**
 * Background work of a trip, run once from the app shell (not from the lazy map):
 * the route, truck stops along it, weather at the hour the truck passes.
 * Each job is cancelled when its input changes, so an old answer never overwrites a new one.
 */
import { useEffect } from 'react';
import { trip, useTrip } from './trip';
import { fetchMiles, fetchRoutes, peekRoute, routePoints, RouteError, type TruckSpec } from './routing';
import { alongRoute, indexRoute, mergeDupes, timeAtMile } from './alongRoute';
import { loadFileStops, loadOsmStops } from './stopsData';
import { fetchAlerts, fetchRouteWeather } from './weather';
import { cumulative, pointAtMiles, TRUCK_MPH, type Place } from './geo';

export function useTripEffects() {
  const start = useTrip((s) => s.start);
  const stops = useTrip((s) => s.stops);
  const truck = useTrip((s) => s.truck);
  const retry = useTrip((s) => s.retry);
  const routes = useTrip((s) => s.routes);
  const sel = useTrip((s) => s.sel);
  const plan = useTrip((s) => s.plan);

  // ---- route through all placed points ----
  const placed = stops.filter((s) => s.place).map((s) => s.place!) as Place[];
  // only where the truck really goes: a building found later that keeps the same entry asks for nothing new
  const routeKey = JSON.stringify(routePoints(start && placed.length ? [start, ...placed] : []));
  // which addresses these are: a new entry for the same address keeps its miles on screen until the new ones come
  const addrKey = JSON.stringify([start, ...placed].map((p) => p && `${p.label}|${p.sub}`));
  useEffect(() => {
    if (!start || !placed.length) {
      trip.set({ routes: [], sel: 0, routeState: 'idle', routeErr: null, source: null, quick: null, shape: 'idle', pending: false, routeFor: '' });
      return;
    }
    return startRoute([start, ...placed], truck, addrKey);
  }, [routeKey, addrKey, truck, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- truck stops along the chosen route: the file at once, OpenStreetMap when it answers ----
  const route = routes[sel] ?? null;
  useEffect(() => {
    if (!route) { trip.set({ along: { state: 'idle', list: [], osm: 'idle' }, hi: null }); return; }
    const ac = new AbortController();
    trip.set({ along: { state: 'loading', list: [], osm: 'loading' }, hi: null });
    const ix = indexRoute(route.coords, route.miles);
    let file: Awaited<ReturnType<typeof loadFileStops>> = [];
    const put = (osm: Awaited<ReturnType<typeof loadOsmStops>>, osmState: 'loading' | 'ok' | 'fail') => {
      if (ac.signal.aborted) return;
      const list = alongRoute(mergeDupes([...osm, ...file]), ix);
      trip.set({ along: { state: 'ok', list, osm: osmState } });
    };
    void loadFileStops().then((f) => { file = f; put([], 'loading'); })
      .then(() => loadOsmStops(route.coords, ac.signal))
      .then((osm) => put(osm, 'ok'))
      .catch(() => { if (!ac.signal.aborted) put([], 'fail'); });
    return () => ac.abort();
  }, [route]);

  // ---- weather along the route, at the hour the truck gets there ----
  const etaKey = plan ? Math.round(plan.etaMs / 600_000) : 0;
  useEffect(() => {
    if (!route) { trip.set({ wx: { state: 'idle', points: [], alerts: [], beyond: false } }); return; }
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      const cum = cumulative(route.coords);
      const step = Math.max(90, route.miles / 16);
      const miles: number[] = [];
      for (let m = 0; m < route.miles - step / 3; m += step) miles.push(m);
      miles.push(route.miles);
      const t0 = Date.now();
      const p = trip.get().plan;
      const samples = miles.map((mile) => {
        const [lat, lon] = pointAtMiles(route, cum, mile);
        const atMs = p ? timeAtMile(p.segments, mile, p.etaMs) : t0 + (mile / TRUCK_MPH) * 3_600_000;
        return { lat, lon, mile, atMs };
      });
      trip.set((s) => ({ wx: { ...s.wx, state: 'loading' } }));
      const alertPts = samples.filter((_, i) => i % 2 === 0 || i === samples.length - 1).slice(0, 10);
      Promise.all([fetchRouteWeather(samples, ac.signal), fetchAlerts(alertPts, ac.signal)])
        .then(([points, alerts]) => { if (!ac.signal.aborted) trip.set({ wx: { state: 'ok', points, alerts, beyond: points.length < samples.length } }); })
        .catch(() => { if (!ac.signal.aborted) trip.set({ wx: { state: 'fail', points: [], alerts: [], beyond: false } }); });
    }, 600);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [route, etaKey]);
}

/**
 * Asks for the route through `pts` and puts what comes into the store: the length first, the full route after.
 * Returns the cancel function; a cancelled job never writes to the store.
 */
export function startRoute(pts: Place[], truck: TruckSpec, addrKey: string): () => void {
  const s0 = trip.get();
  const same = s0.routeFor === addrKey && (s0.routes.length > 0 || !!s0.quick);

  // already known: no request at all
  const known = peekRoute(pts, truck);
  if (known.full) {
    trip.set({ routes: known.full.routes, sel: 0, quick: null, routeState: 'ok', shape: 'ok', routeErr: null, source: known.full.source, failed: known.full.failed, pending: false, routeFor: addrKey });
    return () => {};
  }
  const ac = new AbortController();
  if (known.miles) trip.set({ quick: known.miles, routeState: 'ok', routeErr: null, source: known.miles.source, failed: known.miles.failed, shape: 'loading', pending: false, routeFor: addrKey, ...(same ? {} : { routes: [], sel: 0 }) });
  else if (same) trip.set({ pending: true, shape: 'loading', routeErr: null }); // the old miles stay, marked "checking the entry"
  else trip.set({ routes: [], sel: 0, quick: null, routeState: 'loading', shape: 'loading', routeErr: null, pending: false, routeFor: addrKey });

  // the length and the full route are asked at the same time; the length usually comes first
  let full = false;
  const milesDone: Promise<unknown> = known.miles ? Promise.resolve() : fetchMiles(pts, truck, ac.signal)
    .then((m) => {
      if (ac.signal.aborted || full) return;
      trip.set({ quick: m, routeState: 'ok', routeErr: null, source: m.source, failed: m.failed, pending: false, routeFor: addrKey, ...(same ? {} : { routes: [], sel: 0 }) });
    })
    .catch(() => { /* the full request below decides */ });
  fetchRoutes(pts, truck, ac.signal)
    .then((r) => {
      if (ac.signal.aborted) return;
      full = true;
      trip.set({ routes: r.routes, sel: 0, quick: null, routeState: 'ok', shape: 'ok', routeErr: null, source: r.source, failed: r.failed, pending: false, routeFor: addrKey });
    })
    .catch((e) => {
      if (ac.signal.aborted) return;
      const kind = e instanceof RouteError ? e.kind : 'failed';
      void milesDone.then(() => {
        if (ac.signal.aborted) return;
        const s = trip.get();
        // the miles came: only the line on the map is missing
        if (s.quick && s.routeFor === addrKey && !s.pending) { trip.set({ shape: 'fail' }); return; }
        trip.set({ routes: [], quick: null, routeState: 'fail', shape: 'fail', routeErr: kind, pending: false, routeFor: '' });
      });
    });
  return () => ac.abort();
}
