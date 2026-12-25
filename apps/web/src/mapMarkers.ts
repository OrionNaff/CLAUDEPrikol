/**
 * Your own fixed markers on the map (warehouses, yards, favourite truck stops...).
 * The entry below is only an EXAMPLE, not a real location of yours: replace or delete it.
 * Text is shown as plain text (never as HTML).
 */
export interface MapMarker {
  /** shown on hover / tap */
  title: string;
  note?: string;
  lat: number;
  lon: number;
  example?: boolean;
}

export const MAP_MARKERS: MapMarker[] = [
  {
    title: 'EXAMPLE marker: replace in src/mapMarkers.ts',
    note: 'Geographic center of the lower 48 (Lebanon, KS)',
    lat: 39.8283,
    lon: -98.5795,
    example: true,
  },
];

/** Drops anything that is not a sane US-area marker (bad edits of the list must not break the map). */
export function validMarkers(list: MapMarker[]): MapMarker[] {
  return list.filter((m) => typeof m.title === 'string' && m.title.trim() && Number.isFinite(m.lat) && Number.isFinite(m.lon)
    && m.lat >= 15 && m.lat <= 72 && m.lon >= -180 && m.lon <= -60).slice(0, 200);
}
