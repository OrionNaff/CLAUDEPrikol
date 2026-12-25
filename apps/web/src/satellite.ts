import type { RasterLayerSpecification, RasterSourceSpecification } from 'maplibre-gl';

/**
 * Satellite imagery.
 *
 * Why the old view had seams: it used only USGS The National Map. That service mixes different
 * imagery products by zoom (Blue Marble, Landsat, NAIP), and where it has nothing (ocean, outside the
 * coverage) it answers with an empty transparent tile or an HTML error page. The map background then
 * showed through as pale rectangles, and the ocean changed colour from tile to tile.
 *
 * Now, without a key, the imagery is built in two layers:
 *  1. base: EOX Sentinel-2 cloudless 2016 (CC BY 4.0): one seamless, colour-balanced mosaic of the whole
 *     world, ocean included, sharp to about zoom 14;
 *  2. detail: USGS NAIP orthoimagery (US public domain, ~1 m) faded in from zoom 12 over US land.
 *     Where it has no tile, the base mosaic is underneath, never an empty background.
 * With VITE_MAPTILER_KEY: MapTiler Satellite alone (one worldwide mosaic, sharpest).
 * Tiles always come straight from the provider (MapTiler forbids proxies and server-side caches).
 */
const KEY = String(import.meta.env.VITE_MAPTILER_KEY ?? '').trim();
/** MapTiler keys are short alphanumeric strings; anything else is ignored rather than put into a URL. */
export const MAPTILER_KEY = /^[A-Za-z0-9]{10,64}$/.test(KEY) ? KEY : '';

const NEW_TAB = 'target="_blank" rel="noopener noreferrer"';

/** Natural colours; the same settings for every layer so they blend; tiles fade in instead of popping. */
const TONE = { 'raster-saturation': 0, 'raster-contrast': 0, 'raster-fade-duration': 300, 'raster-resampling': 'linear' } as const;

export interface SatLayer { source: RasterSourceSpecification; layer: Omit<RasterLayerSpecification, 'source'> }

export function satelliteLayers(key = MAPTILER_KEY): SatLayer[] {
  if (key) {
    return [{
      source: {
        type: 'raster',
        url: `https://api.maptiler.com/tiles/satellite-v2/tiles.json?key=${encodeURIComponent(key)}`,
        tileSize: 512,
        attribution: `<a href="https://www.maptiler.com/copyright/" ${NEW_TAB}>&copy; MapTiler</a> <a href="https://www.openstreetmap.org/copyright" ${NEW_TAB}>&copy; OpenStreetMap contributors</a>`,
      },
      layer: { id: 'sat', type: 'raster', paint: { ...TONE } },
    }];
  }
  return [
    {
      source: {
        type: 'raster',
        tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'],
        tileSize: 256,
        maxzoom: 15,
        attribution: `<a href="https://s2maps.eu" ${NEW_TAB}>Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016)`,
      },
      layer: { id: 'sat', type: 'raster', paint: { ...TONE } },
    },
    {
      source: {
        type: 'raster',
        tiles: ['https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        minzoom: 12,
        maxzoom: 16,
        // lower 48, Alaska and Hawaii: no requests at all for the open ocean
        bounds: [-179.9, 18.5, -66.5, 71.5],
        attribution: `Imagery: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" ${NEW_TAB}>USGS The National Map</a>`,
      },
      layer: {
        id: 'sat-hi', type: 'raster', minzoom: 12,
        paint: { ...TONE, 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0, 13.2, 1] },
      },
    },
  ];
}

export type MapLayer = 'scheme' | 'satellite';

/** WebGL is required by the map; old or locked-down browsers may not have it. */
export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}
