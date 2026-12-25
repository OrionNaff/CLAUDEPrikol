import type { TrafficZone } from '@hos/engine';
import { haversine, type Route } from './geo';

/**
 * Rush hour without any API: big US metros where trucks crawl on weekday mornings and evenings.
 * [name, lat, lon, radius mi, IANA zone, speed factor at rush hour]
 */
const METROS: [string, number, number, number, string, number][] = [
  ['Los Angeles', 34.05, -118.24, 40, 'America/Los_Angeles', 0.45],
  ['New York', 40.73, -73.99, 30, 'America/New_York', 0.45],
  ['Atlanta', 33.75, -84.39, 25, 'America/New_York', 0.5],
  ['Chicago', 41.88, -87.63, 30, 'America/Chicago', 0.5],
  ['Houston', 29.76, -95.37, 28, 'America/Chicago', 0.55],
  ['Dallas', 32.78, -96.8, 22, 'America/Chicago', 0.6],
  ['Fort Worth', 32.75, -97.33, 14, 'America/Chicago', 0.65],
  ['San Francisco', 37.7, -122.2, 30, 'America/Los_Angeles', 0.5],
  ['Seattle', 47.6, -122.33, 22, 'America/Los_Angeles', 0.55],
  ['Washington', 38.9, -77.04, 22, 'America/New_York', 0.5],
  ['Philadelphia', 39.95, -75.17, 18, 'America/New_York', 0.6],
  ['Boston', 42.36, -71.06, 18, 'America/New_York', 0.55],
  ['Miami', 25.9, -80.25, 25, 'America/New_York', 0.55],
  ['Phoenix', 33.45, -112.07, 22, 'America/Phoenix', 0.65],
  ['Denver', 39.74, -104.99, 16, 'America/Denver', 0.65],
  ['Austin', 30.27, -97.74, 14, 'America/Chicago', 0.55],
  ['San Antonio', 29.42, -98.49, 14, 'America/Chicago', 0.7],
  ['Nashville', 36.16, -86.78, 14, 'America/Chicago', 0.65],
  ['Charlotte', 35.23, -80.84, 14, 'America/New_York', 0.65],
  ['Detroit', 42.33, -83.05, 18, 'America/Detroit', 0.65],
  ['Minneapolis', 44.98, -93.27, 16, 'America/Chicago', 0.65],
  ['St. Louis', 38.63, -90.2, 14, 'America/Chicago', 0.7],
  ['Kansas City', 39.1, -94.58, 12, 'America/Chicago', 0.75],
  ['Indianapolis', 39.77, -86.16, 12, 'America/Indiana/Indianapolis', 0.75],
  ['Columbus', 39.96, -83.0, 12, 'America/New_York', 0.75],
  ['Baltimore', 39.29, -76.61, 12, 'America/New_York', 0.65],
  ['Portland', 45.52, -122.68, 14, 'America/Los_Angeles', 0.6],
  ['Las Vegas', 36.17, -115.14, 12, 'America/Los_Angeles', 0.75],
  ['San Diego', 32.72, -117.16, 16, 'America/Los_Angeles', 0.6],
  ['Sacramento', 38.58, -121.49, 12, 'America/Los_Angeles', 0.7],
  ['Salt Lake City', 40.76, -111.89, 12, 'America/Denver', 0.75],
  ['Memphis', 35.15, -90.05, 12, 'America/Chicago', 0.75],
  ['New Orleans', 29.95, -90.07, 12, 'America/Chicago', 0.7],
  ['Orlando', 28.54, -81.38, 16, 'America/New_York', 0.6],
  ['Tampa', 27.95, -82.46, 14, 'America/New_York', 0.65],
  ['Jacksonville', 30.33, -81.66, 12, 'America/New_York', 0.75],
  ['Pittsburgh', 40.44, -79.99, 10, 'America/New_York', 0.7],
  ['Cleveland', 41.5, -81.69, 10, 'America/New_York', 0.75],
  ['Cincinnati', 39.1, -84.51, 10, 'America/New_York', 0.75],
  ['Louisville', 38.25, -85.76, 10, 'America/Kentucky/Louisville', 0.75],
  ['Oklahoma City', 35.47, -97.52, 10, 'America/Chicago', 0.8],
  ['Riverside', 33.98, -117.38, 18, 'America/Los_Angeles', 0.55],
];

/** Weekday rush hours, local time: 6:30–9:30 and 15:30–18:30. */
const WINDOWS: [number, number][] = [[390, 570], [930, 1110]];

/** The stretches of the route that run through a big metro. */
export function trafficZones(route: Route, cum: number[]): TrafficZone[] {
  const out: TrafficZone[] = [];
  const total = cum[cum.length - 1] || 1;
  for (const [label, lat, lon, radius, tz, factor] of METROS) {
    let from = -1;
    for (let i = 0; i <= route.coords.length; i++) {
      const c = route.coords[i];
      const inside = !!c && haversine(c, [lat, lon]) <= radius;
      if (inside && from < 0) from = i;
      if (!inside && from >= 0) {
        // map geometry miles onto the route's road miles (the scale the ETA uses)
        const a = (cum[from] / total) * route.miles, b = (cum[i - 1] / total) * route.miles;
        if (b - a > 1) out.push({ fromMile: a, toMile: b, label, tz, windows: WINDOWS, factor });
        from = -1;
      }
    }
  }
  // Overlapping metros (Dallas / Fort Worth): keep the slower one for the shared miles, simply by order.
  out.sort((x, y) => x.fromMile - y.fromMile);
  const clean: TrafficZone[] = [];
  for (const z of out) {
    const prev = clean[clean.length - 1];
    if (prev && z.fromMile < prev.toMile) {
      if (z.toMile <= prev.toMile) continue;
      clean.push({ ...z, fromMile: prev.toMile });
    } else clean.push(z);
  }
  return clean;
}
