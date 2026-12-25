import { describe, expect, it } from 'vitest';
import { MAP_MARKERS, validMarkers } from '../src/mapMarkers';
import { satelliteLayers } from '../src/satellite';
// @ts-ignore plain JS module
import { CONNECT_HOSTS, IMG_HOSTS } from '../../../security/headers.mjs';

describe('satellite imagery', () => {
  it('without a key: one seamless world mosaic under the USGS detail (no gaps where USGS has nothing)', () => {
    const [base, detail] = satelliteLayers('');
    expect(base.source.tiles?.[0]).toMatch(/^https:\/\/tiles\.maps\.eox\.at\/.*s2cloudless_3857/);
    expect(base.source.bounds).toBeUndefined(); // whole world, ocean included
    expect(base.source.attribution).toContain('Sentinel-2 cloudless');
    expect(detail.source.tiles?.[0]).toMatch(/^https:\/\/basemap\.nationalmap\.gov\//);
    expect(detail.source.minzoom).toBe(12); // USGS mixes other products below that: not used there
    expect(detail.source.attribution).toContain('USGS');
    expect(detail.layer.paint?.['raster-opacity']).toBeDefined(); // faded in, no hard switch while zooming
  });
  it('with a key uses MapTiler alone with the required attribution', () => {
    const l = satelliteLayers('AbC123def456');
    expect(l).toHaveLength(1);
    expect(l[0].source.url).toBe('https://api.maptiler.com/tiles/satellite-v2/tiles.json?key=AbC123def456');
    expect(l[0].source.attribution).toContain('&copy; MapTiler');
    expect(l[0].source.attribution).toContain('OpenStreetMap contributors');
  });
  it('every imagery host is allowed by the CSP (and nothing is loaded from elsewhere)', () => {
    for (const { source } of [...satelliteLayers(''), ...satelliteLayers('AbC123def456')]) {
      const origin = new URL(source.url ?? source.tiles![0]).origin;
      expect(CONNECT_HOSTS).toContain(origin);
      expect(IMG_HOSTS).toContain(origin);
    }
  });
});

describe('marker config', () => {
  it('the shipped marker is clearly an example', () => {
    expect(MAP_MARKERS.every((m) => m.example)).toBe(true);
    expect(MAP_MARKERS[0].title).toMatch(/EXAMPLE/);
  });
  it('drops broken or out-of-area markers', () => {
    const out = validMarkers([
      { title: 'ok', lat: 36, lon: -115 },
      { title: '', lat: 36, lon: -115 },
      { title: 'x', lat: Number.NaN, lon: -115 },
      { title: 'paris', lat: 48.8, lon: 2.3 },
    ]);
    expect(out.map((m) => m.title)).toEqual(['ok']);
  });
});

describe('satellite over the vector map', async () => {
  const { satOverrides, applyMapMode, SAT_ROADS_GONE } = await import('../src/mapStyle');
  // the value of a ["interpolate", ["linear"], ["zoom"], z0, v0, ...] expression at zoom z
  const at = (v: unknown, z: number): number => {
    if (typeof v === 'number') return v;
    const stops = (v as unknown[]).slice(3) as number[];
    if (z <= stops[0]) return stops[1];
    for (let i = 0; i < stops.length - 2; i += 2) {
      const [z0, v0, z1, v1] = [stops[i], stops[i + 1], stops[i + 2], stops[i + 3]];
      if (z <= z1) return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
    return stops[stops.length - 1];
  };
  const layers = [
    { id: 'road_motorway', type: 'line', 'source-layer': 'transportation' },
    { id: 'road_motorway_casing', type: 'line', 'source-layer': 'transportation' },
    { id: 'road_minor', type: 'line', 'source-layer': 'transportation' },
    { id: 'road_trunk_primary', type: 'line', 'source-layer': 'transportation' },
    { id: 'highway-name-minor', type: 'symbol', 'source-layer': 'transportation_name', layout: { 'text-field': 'x' } },
    { id: 'highway-shield-us-interstate', type: 'symbol', 'source-layer': 'transportation_name', layout: { 'text-field': 'x' } },
  ];
  it('close up there are no road lines over the photo, names stay', () => {
    const o = satOverrides(layers);
    for (const z of [SAT_ROADS_GONE, 16, 18]) {
      for (const [id, prop, v] of o) if (prop === 'line-opacity' && id.startsWith('road_')) expect(at(v, z)).toBeCloseTo(0, 9);
    }
    expect(o.find(([id, p]) => id === 'highway-name-minor' && p === 'text-color')?.[2]).toBe('#FFFFFF');
    expect(o.find(([id]) => id === 'highway-shield-us-interstate')).toBeUndefined(); // numbers stay readable on the sign
    // far away the interstates are still a thin light line
    expect(at(o.find(([id, p]) => id === 'road_motorway' && p === 'line-opacity')![2], 6)).toBeGreaterThan(0.3);
  });
  it('back on the scheme every colour is restored', () => {
    const paint = new Map<string, unknown>([['road_motorway|line-color', '#8FA6BF'], ['road_motorway|line-opacity', undefined], ['highway-name-minor|text-color', '#5F6368']]);
    const vis = new Map<string, string>();
    let maxZoom = 20;
    const map = {
      getStyle: () => ({ layers }),
      getLayer: (id: string) => layers.find((l) => l.id === id) ?? (id === 'building' ? { id } : undefined),
      getPaintProperty: (id: string, p: string) => paint.get(`${id}|${p}`),
      setPaintProperty: (id: string, p: string, v: unknown) => { paint.set(`${id}|${p}`, v); },
      setLayoutProperty: (id: string, _p: string, v: string) => { vis.set(id, v); },
      setMaxZoom: (z: number) => { maxZoom = z; },
    };
    const before = new Map(paint);
    applyMapMode(map as never, 'satellite');
    expect(paint.get('road_motorway|line-color')).toBe('#FFFFFF');
    expect(vis.get('building')).toBe('none');
    expect(maxZoom).toBe(18);
    applyMapMode(map as never, 'scheme');
    for (const [k, v] of before) expect(paint.get(k)).toEqual(v);
    expect(vis.get('building')).toBe('visible');
    expect(maxZoom).toBe(20);
  });
});
