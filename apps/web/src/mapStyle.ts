/**
 * Light look close to Google Maps, on the OpenFreeMap "liberty" vector tiles (OpenStreetMap data, our own colours).
 *
 * Pale land, light-blue water, soft green parks, white streets with grey edges, blue-grey highways.
 * Far away: states, cities and interstates; close up: streets, buildings, house numbers, one-way arrows.
 * Of the places only what a truck needs: fuel, rest areas, weigh stations, warehouses with a name.
 * The route (blue) is drawn on top by the app. Only colours, widths, zoom ranges and which layers exist change.
 */
import type { LayerSpecification, Map as MLMap, StyleSpecification } from 'maplibre-gl';
import { satelliteLayers, type MapLayer } from './satellite';

/** Below this zoom our own city / state labels are shown, above it the map's own. */
export const LABELS_FROM = 6.2;

export const C = {
  land: '#F5F5F3',
  residential: '#ECEDEF',
  park: '#CFEFD8',
  wood: '#CFEFD8',
  grass: '#DDF3E3',
  sand: '#F4EFE1',
  ice: '#FAFCFD',
  water: '#90DAEE',
  waterLine: '#90DAEE',
  waterText: '#3E7EA6',
  hospital: '#F9E9E8',
  school: '#EFEDE6',
  cemetery: '#DDEFE1',
  pitch: '#D6F0DD',
  airport: '#E6E8EC',
  runway: '#D5D8DD',
  building: '#E3E5E9',
  buildingEdge: '#D3D6DB',
  street: '#FFFFFF',
  streetEdge: '#D9DDE3',
  service: '#FFFFFF',
  serviceEdge: '#E1E4E8',
  arterial: '#FFFFFF',
  arterialEdge: '#C9D3DF',
  highway: '#8FA6BF',
  highwayEdge: '#7C94AE',
  rail: '#C4C8CE',
  path: '#E8EAED',
  boundary: '#9AA0A6',
  text: '#70757A',
  textStrong: '#3C4043',
  roadText: '#5F6368',
  halo: '#FFFFFF',
} as const;

/** Layers that only add clutter for a truck dispatcher. */
const DROP = new Set([
  'natural_earth', // low-zoom shaded relief raster: heavy and noisy
  'poi_r1', 'poi_r7', 'poi_r20', // every shop, workshop, car repair, café ... (fuel and truck places come back in truckPlaces)
  'poi_transit', // bus and subway stops
  'building-3d', // extruded buildings: costly to draw, a top-down map does not need them
  'road_area_pattern', // patterned pedestrian squares
  'tunnel_transit_rail', 'tunnel_transit_rail_hatching', 'tunnel_major_rail_hatching',
  'road_transit_rail_hatching', 'bridge_transit_rail_hatching',
  'label_state', 'label_country_1', 'label_country_2', 'label_country_3', // our own US state labels instead
  'landcover_wetland', // wetland pattern
]);

type Kind = 'motorway' | 'arterial' | 'minor' | 'service' | 'path' | 'rail' | null;
function roadKind(id: string): Kind {
  if (/rail/.test(id)) return 'rail';
  if (/path_pedestrian/.test(id)) return 'path';
  if (/service_track/.test(id)) return 'service';
  if (/motorway/.test(id)) return 'motorway';
  if (/trunk_primary|secondary_tertiary|_link/.test(id)) return 'arterial';
  if (/minor|street/.test(id)) return 'minor';
  return null;
}

const ROAD_FILL: Record<Exclude<Kind, null>, [string, string]> = {
  motorway: [C.highway, C.highwayEdge],
  arterial: [C.arterial, C.arterialEdge],
  minor: [C.street, C.streetEdge],
  service: [C.service, C.serviceEdge],
  path: [C.path, C.serviceEdge],
  rail: [C.rail, C.rail],
};

/** Zoom from which each kind of road appears (fewer lines on the overview = calmer and faster). */
const ROAD_MINZOOM: Partial<Record<Exclude<Kind, null>, number>> = { minor: 11, service: 13.5, path: 15, rail: 10 };
/** Arterials: blue-grey edge like the reference, a touch wider so they stand out from plain streets. */
const ARTERIAL_EDGE_WIDTH = 1.15;
/** Widths are zoom curves; zoom may only be read at the top, so the curve's own values are scaled. */
function scaleWidth(w: unknown, k: number): unknown {
  if (typeof w === 'number') return w * k;
  if (Array.isArray(w) && w[0] === 'interpolate') return [...w.slice(0, 3), ...w.slice(3).map((v, i) => (i % 2 === 1 && typeof v === 'number' ? v * k : v))];
  return w;
}

const FILL: Record<string, string> = {
  park: C.park,
  landuse_residential: C.residential,
  landcover_wood: C.wood,
  landcover_grass: C.grass,
  landcover_ice: C.ice,
  landcover_sand: C.sand,
  landuse_pitch: C.pitch,
  landuse_track: C.pitch,
  landuse_cemetery: C.cemetery,
  landuse_hospital: C.hospital,
  landuse_school: C.school,
  water: C.water,
  aeroway_fill: C.airport,
};

function restyle(l: LayerSpecification): LayerSpecification | null {
  if (DROP.has(l.id)) return null;
  const id = l.id;

  if (l.type === 'background') return { ...l, paint: { 'background-color': C.land } };

  if (l.type === 'fill' && id in FILL) {
    const soft = id === 'landuse_residential' ? 0.7 : id.startsWith('landcover') || id === 'park' ? 0.85 : 1;
    return { ...l, paint: { 'fill-color': FILL[id], 'fill-opacity': soft, 'fill-antialias': id === 'water' } };
  }
  if (id === 'park_outline') return null; // a second outline around every park is noise
  if (id === 'building' && l.type === 'fill') {
    // the stock layer stops at zoom 14 where its 3D twin takes over; that twin is dropped, so the flat one goes on to 20
    const { maxzoom: _drop, ...flat } = l;
    return { ...flat, minzoom: 14, paint: { 'fill-color': C.building, 'fill-outline-color': C.buildingEdge, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } };
  }
  if (id.startsWith('waterway') && l.type === 'line') return { ...l, paint: { ...l.paint, 'line-color': C.waterLine } };
  if (id.startsWith('aeroway_') && l.type === 'line') return { ...l, paint: { ...l.paint, 'line-color': C.runway } };

  if (l.type === 'line' && l['source-layer'] === 'transportation') {
    const kind = roadKind(id);
    if (!kind) return l;
    const casing = id.endsWith('_casing');
    const [fill, edge] = ROAD_FILL[kind];
    const paint: Record<string, unknown> = { ...l.paint, 'line-color': casing ? edge : fill };
    if (kind === 'rail') paint['line-width'] = ['interpolate', ['exponential', 1.4], ['zoom'], 10, 0.6, 16, 1.6];
    if (id.startsWith('tunnel_')) paint['line-opacity'] = 0.6;
    if (kind === 'path') { delete paint['line-dasharray']; paint['line-opacity'] = 0.8; }
    if (kind === 'arterial' && casing) paint['line-width'] = scaleWidth(paint['line-width'], ARTERIAL_EDGE_WIDTH);
    const minzoom = Math.max(l.minzoom ?? 0, ROAD_MINZOOM[kind] ?? 0);
    return { ...l, minzoom, paint } as LayerSpecification;
  }

  if (id === 'boundary_3') return null; // replaced by STATE_LAYERS: it drew states, counties and towns alike
  if (id === 'boundary_2' && l.type === 'line') return { ...l, paint: { ...l.paint, 'line-color': C.boundary } };

  if (l.type === 'symbol') {
    const halo = { 'text-halo-color': C.halo, 'text-halo-width': 1.5, 'text-halo-blur': 0.2 };
    if (id === 'label_city' || id === 'label_city_capital') {
      return { ...l, minzoom: LABELS_FROM, paint: { ...l.paint, 'text-color': C.textStrong, ...halo } };
    }
    if (id === 'label_town' || id === 'label_village' || id === 'label_other') {
      const minzoom = id === 'label_town' ? Math.max(l.minzoom ?? 0, 8) : id === 'label_village' ? 10.5 : 12;
      return { ...l, minzoom, paint: { ...l.paint, 'text-color': id === 'label_town' ? C.textStrong : C.text, ...halo } };
    }
    if (id.startsWith('highway-name')) {
      return { ...l, paint: { ...l.paint, 'text-color': C.roadText, ...halo }, layout: { ...l.layout, 'text-font': ['Noto Sans Regular'] } };
    }
    if (id.startsWith('water_name') || id === 'waterway_line_label') {
      return { ...l, paint: { ...l.paint, 'text-color': C.waterText, ...halo } };
    }
    if (id === 'airport') return { ...l, minzoom: 9, paint: { ...l.paint, 'text-color': C.text, ...halo } };
    if (id === 'road_one_way_arrow' || id === 'road_one_way_arrow_opposite') return { ...l, minzoom: 16.5, paint: { ...l.paint, 'icon-opacity': 0.55 } };
    if (/shield/.test(id)) return l; // highway shields keep their own signs: they are the main navigation marks
    if (l.layout && 'text-field' in l.layout) return { ...l, paint: { ...l.paint, 'text-color': C.text, ...halo } }; // anything else: grey on white
    return l;
  }
  return l;
}

/**
 * Borders. The stock "boundary_3" layer draws admin levels 3 to 6 with one style, so every county line
 * looked like a state line and the real state borders drowned in them. States (level 4) now get a clear
 * line on a soft halo from the first zoom; counties (level 6) are faint dashes from zoom 8.
 */
function stateLayers(source: string): LayerSpecification[] {
  const land = ['all', ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]] as const;
  return [
    {
      id: 'county-line', type: 'line', source, 'source-layer': 'boundary', minzoom: 8,
      filter: ['all', ['==', ['get', 'admin_level'], 6], ...land.slice(1)] as never,
      paint: { 'line-color': '#C3C7CD', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 14, 1], 'line-dasharray': [3, 2] },
    },
    {
      id: 'state-casing', type: 'line', source, 'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 4], ...land.slice(1)] as never,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': 'rgba(255,255,255,.85)', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 2.6, 8, 4, 14, 6] },
    },
    {
      id: 'state-line', type: 'line', source, 'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 4], ...land.slice(1)] as never,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': '#9AA0A6', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 8, 1.3, 14, 2], 'line-dasharray': [4, 2] },
    },
  ];
}

/** House numbers at street level, like a navigation map. */
function houseNumbers(source: string): LayerSpecification {
  return {
    id: 'housenumber', type: 'symbol', source, 'source-layer': 'housenumber', minzoom: 17,
    layout: { 'text-field': ['get', 'housenumber'], 'text-font': ['Noto Sans Regular'], 'text-size': 10.5, 'text-padding': 3 },
    paint: { 'text-color': '#80868B', 'text-halo-color': C.halo, 'text-halo-width': 1 },
  };
}

/**
 * Places a truck needs, from the map's own POI data: fuel, rest areas, weigh stations, named warehouses.
 * Shops, cafés and the rest stay off the map. Nothing is drawn where OpenStreetMap has nothing.
 */
export const TRUCK_PLACE_SUBCLASSES = ['fuel', 'rest_area', 'services', 'weighbridge', 'truck_stop', 'warehouse', 'logistics'];
function truckPlaces(source: string): LayerSpecification {
  return {
    id: 'truck-places', type: 'symbol', source, 'source-layer': 'poi', minzoom: 13,
    filter: ['all', ['has', 'name'], ['any', ['==', ['get', 'class'], 'fuel'], ['match', ['get', 'subclass'], TRUCK_PLACE_SUBCLASSES, true, false]]] as never,
    layout: {
      'icon-image': ['match', ['get', 'class'], 'fuel', 'fuel', ''] as never,
      'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']] as never,
      'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-max-width': 9, 'text-optional': true,
    },
    paint: { 'text-color': '#5F6368', 'text-halo-color': C.halo, 'text-halo-width': 1.2 },
  };
}

export function tweakStyle(_prev: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification {
  const layers: LayerSpecification[] = [];
  for (const l of next.layers) {
    const r = restyle(l);
    if (r) layers.push(r);
  }
  const vector = Object.entries(next.sources).find(([, s]) => s.type === 'vector')?.[0];
  if (vector) {
    const at = layers.findIndex((l) => l.id.startsWith('highway-name'));
    layers.splice(at < 0 ? layers.length : at, 0, houseNumbers(vector), truckPlaces(vector));
    const b2 = layers.findIndex((l) => l.id === 'boundary_2');
    layers.splice(b2 < 0 ? layers.findIndex((l) => l.type === 'symbol') : b2, 0, ...stateLayers(vector));
  }
  return { ...next, projection: { type: 'mercator' }, layers };
}

// ---- satellite / scheme ----

/** Satellite goes right under the roads: land, water and parks are replaced by the photo, roads and names stay on top. */
export function addSatellite(map: MLMap, mode: MapLayer) {
  if (map.getLayer('sat')) return;
  const layers = map.getStyle().layers;
  const before = layers.find((l) => 'source-layer' in l && l['source-layer'] === 'transportation')?.id
    ?? layers.find((l) => l.type === 'symbol')?.id;
  satelliteLayers().forEach(({ source, layer }) => {
    map.addSource(layer.id, source);
    map.addLayer({ ...layer, source: layer.id, layout: { visibility: mode === 'satellite' ? 'visible' : 'none' } } as never, before);
  });
  // the open ocean from the map's own coastline: one even colour, so imagery from different sources
  // never meets in the water as patches (and the coast is exact)
  const vector = Object.entries(map.getStyle().sources).find(([, s]) => s.type === 'vector')?.[0];
  if (vector) {
    map.addLayer({
      id: 'sat-ocean', type: 'fill', source: vector, 'source-layer': 'water', minzoom: 8,
      filter: ['==', ['get', 'class'], 'ocean'],
      layout: { visibility: mode === 'satellite' ? 'visible' : 'none' },
      paint: { 'fill-color': '#173a5e', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 10, 1], 'fill-antialias': false },
    }, before);
  }
}

/** Close up the photo shows the roads itself: from this zoom no road line is drawn over it, only street names. */
export const SAT_ROADS_GONE = 15;
const fadeOut = (z0: number, v0: number, z1: number, v1: number) => ['interpolate', ['linear'], ['zoom'], z0, v0, z1, v1, SAT_ROADS_GONE, 0];

type StyleLayer = { id: string; type: string; 'source-layer'?: string; layout?: Record<string, unknown> };

/**
 * What changes on the vector layers in satellite mode (the scheme values are put back when leaving it).
 * Far away: thin light highways help to read the photo; middle zooms: they fade; close up: no road lines at all,
 * so the photo is not covered by thick lines. Names stay white on a dark halo.
 */
export function satOverrides(layers: StyleLayer[]): [string, string, unknown][] {
  const out: [string, string, unknown][] = [];
  for (const l of layers) {
    const id = l.id;
    if (l.type === 'line' && l['source-layer'] === 'transportation') {
      const casing = id.endsWith('_casing');
      const motorway = /motorway/.test(id) && !/link/.test(id);
      out.push([id, 'line-color', casing ? 'rgba(0,0,0,0)' : '#FFFFFF']);
      out.push([id, 'line-opacity', casing ? 0 : motorway ? fadeOut(5, 0.7, 12, 0.35) : fadeOut(8, 0.3, 12, 0.15)]);
    }
    // road shields keep their own dark numbers on the sign
    if (l.type === 'symbol' && l.layout && 'text-field' in l.layout && !/shield/.test(id)) {
      out.push([id, 'text-color', '#FFFFFF']);
      out.push([id, 'text-halo-color', 'rgba(0,0,0,.75)']);
    }
  }
  out.push(
    ['state-line', 'line-color', 'rgba(255,255,255,.92)'], ['state-casing', 'line-color', 'rgba(0,0,0,.35)'], ['county-line', 'line-color', 'rgba(255,255,255,.35)'],
    ['bld-fill', 'fill-color', '#FFFFFF'], ['bld-line', 'line-color', '#FFFFFF'],
  );
  return out;
}

export const SCHEME_MAX_ZOOM = 20;
export const SAT_MAX_ZOOM = 18;

const originals = new WeakMap<MLMap, Map<string, unknown>>();

/** Switch every layer to the chosen look. Cheap: only paint / visibility properties change, no reload. */
export function applyMapMode(map: MLMap, mode: MapLayer) {
  const sat = mode === 'satellite';
  for (const id of ['sat', 'sat-hi', 'sat-ocean']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', sat ? 'visible' : 'none');
  for (const id of ['building', 'truck-places']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', sat ? 'none' : 'visible');
  // the scheme stays sharp to zoom 20; the free photos end at zoom 16, so they are not stretched past 18
  map.setMaxZoom(sat ? SAT_MAX_ZOOM : SCHEME_MAX_ZOOM);
  const keep = originals.get(map) ?? new Map<string, unknown>();
  originals.set(map, keep);
  for (const [id, prop, value] of satOverrides(map.getStyle().layers as StyleLayer[])) {
    if (!map.getLayer(id)) continue;
    const k = `${id}|${prop}`;
    if (!keep.has(k)) keep.set(k, map.getPaintProperty(id, prop as never) ?? null);
    const v = sat ? value : keep.get(k);
    map.setPaintProperty(id, prop as never, (v === null ? undefined : v) as never);
  }
}
