import { useEffect, useRef, useState } from 'react';
import { keyHint, useEscape } from './keys';
const touchScreen = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
import * as maplibregl from 'maplibre-gl';
import { LngLatBounds, Marker, Popup, type GeoJSONSource, type Map as MLMap, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { formatDayInTz, formatInTz, formatTimeInTz } from '@hos/engine';
import { fmtDuration, useI18n } from './i18n';
import { cumulative, pointAtMiles, reversePlace, type Place, type Route } from './geo';
import { iconFor } from './weather';
import { BRAND_TAG } from './stopsData';
import { matchesFilter } from './alongRoute';
import { HUB_CITIES, SMALL_STATES, STATE_LABELS } from './states';
import { html, trusted, type SafeHtml } from './safe';
import { meters } from './precise';
import { addSatellite, applyMapMode, LABELS_FROM, SCHEME_MAX_ZOOM, tweakStyle } from './mapStyle';
import { hasWebGL, type MapLayer } from './satellite';
import { MAP_MARKERS, validMarkers } from './mapMarkers';
import { Icon, iconSvg } from './icons';
import { bearing, reducedMotion, TRUCK_TOP_SVG, turnToward } from './truck';
import { flash, setStart, setStopPlace, trip, useTrip } from './trip';

const LOWER48: [[number, number], [number, number]] = [[-124.8, 24.4], [-66.9, 49.4]]; // [lon, lat]


// North America and the ocean around it: tight bounds pinned the centre on tall phones, so they are loose
const US_MAX: [[number, number], [number, number]] = [[-179.9, -60], [0, 84]]; // MapLibre misreads a west edge past -180
const ATTR = 'Map &copy; OpenFreeMap, OpenStreetMap · Routing HERE / Valhalla / OSRM · Search OSM Nominatim, US Census · Weather Open-Meteo, NWS · Truck parking FHWA NTAD';
type LL = [number, number]; // [lat, lon], like the rest of the app

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
/** If the vector map cannot load: a plain raster street map. */
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { base: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Map &copy; Esri' } },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#F5F5F3' } },
    { id: 'base', type: 'raster', source: 'base' },
  ],
};
const ROUTE = { main: '#1A73E8', casing: '#0B3E8F', alt: '#A9C4EE', altHover: '#7EA5E4' };

let workerSet = false;
function setupWorker() {
  if (workerSet) return;
  workerSet = true;
  maplibregl.setWorkerUrl(workerUrl); // the bundler moves files around: tell MapLibre where its worker went
}

function el(markup: SafeHtml): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = markup.value; // SafeHtml: every value inside was escaped
  return d.firstElementChild as HTMLElement;
}
const toLonLat = (c: LL[]) => c.map(([lat, lon]) => [lon, lat] as [number, number]);
const line = (c: LL[]): GeoJSON.Feature<GeoJSON.LineString> => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: toLonLat(c) } });
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
function boundsOf(pts: LL[]) {
  const b = new LngLatBounds();
  pts.forEach(([lat, lon]) => b.extend([lon, lat]));
  return b;
}

/** Tooltip on hover (and tap): a small popup that follows a marker. */
function hoverTip(map: MLMap, target: HTMLElement, at: () => [number, number], content: () => SafeHtml, offset: number) {
  const p = new Popup({ closeButton: false, closeOnClick: true, className: 'map-tip', offset, maxWidth: '280px' });
  const show = () => p.setLngLat(at()).setHTML(content().value).addTo(map);
  const hide = () => p.remove();
  const click = (e: Event) => { e.stopPropagation(); if (p.isOpen()) hide(); else show(); };
  target.addEventListener('mouseenter', show);
  target.addEventListener('mouseleave', hide);
  target.addEventListener('click', click);
  return () => { hide(); target.removeEventListener('mouseenter', show); target.removeEventListener('mouseleave', hide); target.removeEventListener('click', click); };
}

class MarkerGroup {
  list: Marker[] = [];
  private undo: (() => void)[] = [];
  constructor(private map: () => MLMap | null) {}
  add(pin: HTMLElement, at: LL, opts: { z?: number; anchor?: 'center' | 'bottom'; draggable?: boolean } = {}) {
    // MapLibre moves the marker with its own transform: keep our pin's look on an inner element.
    const element = document.createElement('div');
    element.appendChild(pin);
    if (opts.z) element.style.zIndex = String(opts.z);
    const m = new Marker({ element, anchor: opts.anchor ?? 'center', draggable: opts.draggable }).setLngLat([at[1], at[0]]).addTo(this.map()!);
    this.list.push(m);
    return m;
  }
  tip(m: Marker, content: () => SafeHtml, offset: number) {
    const ll = () => { const p = m.getLngLat(); return [p.lng, p.lat] as [number, number]; };
    this.undo.push(hoverTip(this.map()!, m.getElement(), ll, content, offset));
  }
  clear() { this.undo.forEach((f) => f()); this.undo = []; this.list.forEach((m) => m.remove()); this.list = []; }
}

/** Route miles at each vertex, scaled to the route's own length. */
function milesAt(route: Route, cum: number[]) {
  const total = cum[cum.length - 1] || 1;
  return cum.map((c) => (c / total) * route.miles);
}
/** Point and heading at `mile`. */
function posAt(route: Route, mi: number[], mile: number): { at: LL; deg: number } {
  let i = 1;
  while (i < mi.length - 1 && mi[i] < mile) i++;
  const a = route.coords[i - 1], b = route.coords[i];
  const f = mi[i] > mi[i - 1] ? Math.max(0, Math.min(1, (mile - mi[i - 1]) / (mi[i] - mi[i - 1]))) : 0;
  return { at: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], deg: bearing(a, b) };
}
function truckMarker(map: MLMap, at: LL) {
  const inner = el(trusted(`<div class="mapTruck">${TRUCK_TOP_SVG}</div>`));
  return new Marker({ element: inner, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([at[1], at[0]]).addTo(map);
}

export function MapView() {
  const { t, locale } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const getMap = () => mapRef.current;
  const groups = useRef({ pins: new MarkerGroup(getMap), plan: new MarkerGroup(getMap), wx: new MarkerGroup(getMap) }).current;
  const stopMarkers = useRef<Marker[]>([]);
  const [ready, setReady] = useState(0); // bumps every time the style (re)loads
  const styleOk = useRef(false);
  const [layer, setLayer] = useState<MapLayer>(() => { try { return localStorage.getItem('map.layer') === '"satellite"' ? 'satellite' : 'scheme'; } catch { return 'scheme'; } });
  const layerFlip = useTrip((s) => s.layerFlip);
  useEffect(() => { if (layerFlip) setLayer((l) => (l === 'satellite' ? 'scheme' : 'satellite')); }, [layerFlip]);
  const [mapFail, setMapFail] = useState<string | null>(null);
  const lastFit = useRef('');
  const focusAt = useRef(0);

  const start = useTrip((s) => s.start);
  const stops = useTrip((s) => s.stops);
  const routes = useTrip((s) => s.routes);
  const sel = useTrip((s) => s.sel);
  const plan = useTrip((s) => s.plan);
  const tz = useTrip((s) => s.tz);
  const along = useTrip((s) => s.along);
  const showStops = useTrip((s) => s.showStops);
  const filter = useTrip((s) => s.stopFilter);
  const hi = useTrip((s) => s.hi);
  const focus = useTrip((s) => s.focus);
  const fit = useTrip((s) => s.fit);
  const wx = useTrip((s) => s.wx);
  const playing = useTrip((s) => s.playing);
  const route = routes[sel] ?? null;
  const active = stops.filter((s) => s.place);

  /** Keep things out from under the panel: beside it on desktop, above the sheet on phones. */
  const pad = () => {
    const { left, bottom } = trip.get().inset;
    const w = mapRef.current?.getContainer().clientWidth ?? 1000;
    const h = mapRef.current?.getContainer().clientHeight ?? 800;
    return { top: 70, right: 70, left: Math.min(left + 40, w * 0.6), bottom: Math.min(bottom + 30, h * 0.6) };
  };

  // ---- map, once ----
  useEffect(() => {
    if (!hasWebGL()) { setMapFail(tRef.current.noWebGL); return; }
    setupWorker();
    let map: MLMap;
    try {
      map = new maplibregl.Map({
        container: boxRef.current!,
        style: STYLE_URL, transformStyle: tweakStyle,
        bounds: LOWER48, fitBoundsOptions: { padding: 30 },
        // minZoom low enough that a coast-to-coast route fits on a 360 px phone
        maxBounds: US_MAX, minZoom: 1.8, maxZoom: SCHEME_MAX_ZOOM, maxPitch: 0,
        attributionControl: false, renderWorldCopies: false, fadeDuration: 0, maxTileCacheSize: 400,
      });
    } catch {
      setMapFail(tRef.current.noWebGL);
      return;
    }
    // A truck map does not need to turn or tilt.
    map.dragRotate.disable();
    map.keyboard.disableRotation();
    map.touchZoomRotate.disableRotation();
    map.touchPitch.disable();
    map.scrollZoom.setWheelZoomRate(1 / 320);
    map.scrollZoom.setZoomRate(1 / 90);
    // "my location": the browser asks only when this button is pressed; the position is only drawn, never stored or sent
    map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true, timeout: 10_000 }, trackUserLocation: false, fitBoundsOptions: { maxZoom: 13 } }), 'bottom-right');
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'imperial', maxWidth: 100 }), 'bottom-left');
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: ATTR }), 'bottom-right');
    map.once('load', () => map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map?: MLMap }).__map = map; // dev server only: lets checks move the map

    styleOk.current = false;
    map.on('style.load', () => { styleOk.current = true; setReady((n) => n + 1); });
    const fallbackT = window.setTimeout(() => { if (!styleOk.current) map.setStyle(FALLBACK_STYLE, { diff: false, transformStyle: undefined }); }, 9000);
    const offlineT = window.setTimeout(() => { if (!styleOk.current) setMapFail(tRef.current.mapOffline); }, 20_000);
    map.once('style.load', () => { window.clearTimeout(fallbackT); window.clearTimeout(offlineT); setMapFail(null); });

    // the owner's fixed markers (src/mapMarkers.ts): text goes in as text, never as HTML
    for (const mk of validMarkers(MAP_MARKERS)) {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `user-pin${mk.example ? ' example' : ''}`;
      pin.setAttribute('aria-label', mk.title);
      const box = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = mk.title;
      box.append(b);
      if (mk.note) { const sp = document.createElement('span'); sp.textContent = mk.note; box.append(document.createElement('br'), sp); }
      const pop = new Popup({ closeButton: false, offset: 14, className: 'map-tip', maxWidth: '260px' }).setDOMContent(box);
      new Marker({ element: pin }).setLngLat([mk.lon, mk.lat]).setPopup(pop).addTo(map);
    }

    // alternative routes: highlight, pick on click (handlers live on the map; layers come and go with the style)
    let hovered: number | null = null;
    let altTip: Popup | null = null;
    map.on('mousemove', 'alt-line', (e) => {
      map.getCanvas().style.cursor = 'pointer';
      const id = e.features?.[0]?.id as number | undefined;
      const s = trip.get();
      const a = id !== undefined ? s.routes[id] : undefined;
      if (a) {
        altTip ??= new Popup({ closeButton: false, closeOnClick: false, className: 'map-tip', offset: 12 });
        altTip.setLngLat(e.lngLat).setHTML(html`${Math.round(a.miles)} mi · ${fmtDuration(a.truckMin, tRef.current)}`.value).addTo(map);
      }
      if (id === undefined || id === hovered) return;
      if (hovered !== null) map.setFeatureState({ source: 'route-alts', id: hovered }, { hover: false });
      hovered = id;
      map.setFeatureState({ source: 'route-alts', id }, { hover: true });
    });
    map.on('mouseleave', 'alt-line', () => {
      map.getCanvas().style.cursor = '';
      altTip?.remove();
      if (hovered !== null && map.getSource('route-alts')) map.setFeatureState({ source: 'route-alts', id: hovered }, { hover: false });
      hovered = null;
    });
    map.on('click', 'alt-line', (e) => { const i = e.features?.[0]?.id; if (typeof i === 'number') { altTip?.remove(); trip.set({ sel: i }); } });

    // truck stops: clusters open on click, a point selects its row in the list
    map.on('click', 'stops-cluster', async (e) => {
      const f = e.features?.[0];
      const src = map.getSource('along') as GeoJSONSource | undefined;
      if (!f || !src) return;
      const z = await src.getClusterExpansionZoom(f.properties?.cluster_id as number);
      map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom: z + 0.3, duration: 500 });
    });
    map.on('click', 'stops-dot', (e) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) trip.set({ hi: id, showStops: true });
    });
    for (const id of ['stops-cluster', 'stops-dot']) {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    }

    // tap the map to fill the first empty field (truck, then stops)
    map.on('click', async (e) => {
      if (map.queryRenderedFeatures(e.point, { layers: ['alt-line', 'stops-dot', 'stops-cluster'].filter((l) => map.getLayer(l)) }).length) return;
      const { start: st, stops: ss } = trip.get();
      const empty = ss.find((x) => !x.place);
      if (st && !empty) return;
      const p = await reversePlace(e.lngLat.lat, e.lngLat.lng);
      if (!p) { flash(tRef.current.usOnly); return; }
      if (!trip.get().start) setStart(p);
      else if (empty) setStopPlace(empty.id, p);
    });

    const onResize = () => map.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.clearTimeout(fallbackT); window.clearTimeout(offlineT);
      Object.values(groups).forEach((g) => g.clear());
      map.remove(); mapRef.current = null;
      stopMarkers.current = []; lastFit.current = '';
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- our layers on top of the base style ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleOk.current) return;
    addSatellite(map, layer);
    if (map.getSource('route-main')) return;
    map.addSource('route-alts', { type: 'geojson', data: EMPTY });
    map.addSource('route-main', { type: 'geojson', data: EMPTY, tolerance: 0.2, maxzoom: 20 }); // sub-pixel simplification only, full detail to zoom 20: the line stays on the road
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
    map.addLayer({ id: 'alt-casing', type: 'line', source: 'route-alts', layout: round, paint: { 'line-color': '#5F86C4', 'line-width': 9, 'line-opacity': 0.6 } });
    map.addLayer({ id: 'alt-line', type: 'line', source: 'route-alts', layout: round, paint: { 'line-color': ['case', ['boolean', ['feature-state', 'hover'], false], ROUTE.altHover, ROUTE.alt], 'line-width': 6 } });
    map.addLayer({ id: 'main-casing', type: 'line', source: 'route-main', layout: round, paint: { 'line-color': ROUTE.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 8, 10, 13, 16, 18] } });
    map.addLayer({ id: 'main-line', type: 'line', source: 'route-main', layout: round, paint: { 'line-color': ROUTE.main, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 4.5, 10, 8, 16, 12] } });
    map.addSource('places-acc', { type: 'geojson', data: EMPTY, maxzoom: 20 });
    map.addLayer({ id: 'bld-fill', type: 'fill', source: 'places-acc', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#1A73E8', 'fill-opacity': 0.14 } });
    map.addLayer({ id: 'bld-line', type: 'line', source: 'places-acc', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': '#1A73E8', 'line-width': 2 } });
    map.addLayer({ id: 'last-meters', type: 'line', source: 'places-acc', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ROUTE.main, 'line-width': 3, 'line-dasharray': [1, 1.6] } });
    map.addSource('rush', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'rush-line', type: 'line', source: 'rush', layout: round, paint: { 'line-color': '#EF4444', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 2, 10, 4], 'line-dasharray': [1.2, 1.2], 'line-offset': ['interpolate', ['linear'], ['zoom'], 3, 4, 10, 8] } });
    // truck stops along the route: one GeoJSON source with clusters (not hundreds of HTML markers)
    map.addSource('along', { type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 38, clusterMaxZoom: 8 });
    map.addLayer({ id: 'stops-cluster', type: 'circle', source: 'along', filter: ['has', 'point_count'], paint: { 'circle-color': '#1A1A1D', 'circle-stroke-color': '#A1A1AA', 'circle-stroke-width': 1.5, 'circle-radius': ['step', ['get', 'point_count'], 13, 10, 16, 40, 20] } });
    map.addLayer({ id: 'stops-count', type: 'symbol', source: 'along', filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true }, paint: { 'text-color': '#F4F4F5' } });
    map.addLayer({ id: 'stops-dot', type: 'circle', source: 'along', filter: ['!', ['has', 'point_count']], paint: { 'circle-color': ['case', ['boolean', ['feature-state', 'hi'], false], '#FFB020', '#1A1A1D'], 'circle-stroke-color': ['case', ['boolean', ['feature-state', 'hi'], false], '#0A0A0B', '#F4F4F5'], 'circle-stroke-width': 1.6, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 5, 12, 8] } });
    map.addLayer({ id: 'stops-tag', type: 'symbol', source: 'along', minzoom: 7, filter: ['!', ['has', 'point_count']], layout: { 'text-field': ['get', 'tag'], 'text-font': ['Noto Sans Bold'], 'text-size': 10.5, 'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-padding': 2 }, paint: { 'text-color': '#F4F4F5', 'text-halo-color': '#0A0A0B', 'text-halo-width': 1.4 } });
    // state names: codes when far, full names closer, gone once the map's own labels take over
    map.addSource('state-names', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: STATE_LABELS.map(([code, name, lat, lon]) => ({ type: 'Feature', properties: { code, name: name.toUpperCase(), small: SMALL_STATES.has(code) }, geometry: { type: 'Point', coordinates: [lon, lat] } })) },
    });
    const fade: maplibregl.ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], LABELS_FROM - 0.4, 1, LABELS_FROM + 0.2, 0];
    map.addLayer({
      id: 'state-names', type: 'symbol', source: 'state-names', maxzoom: LABELS_FROM + 0.2,
      layout: {
        'text-field': ['step', ['zoom'], ['get', 'code'], 5, ['case', ['get', 'small'], ['get', 'code'], ['get', 'name']]],
        'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 5, 12, 6, 13],
        'text-letter-spacing': 0.14, 'text-allow-overlap': true, 'text-ignore-placement': true,
      },
      paint: { 'text-color': 'rgba(95,99,104,.75)', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.4, 'text-opacity': fade },
    }, 'alt-casing');
    map.addSource('hubs', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: HUB_CITIES.map(([name, lat, lon, rank], i) => ({ type: 'Feature', properties: { name, rank, i }, geometry: { type: 'Point', coordinates: [lon, lat] } })) },
    });
    const hubFilter: maplibregl.FilterSpecification = ['any', ['<=', ['get', 'rank'], 1], ['>=', ['zoom'], ['+', 3.4, ['*', ['get', 'rank'], 0.6]]]];
    map.addLayer({ id: 'hub-dots', type: 'circle', source: 'hubs', maxzoom: LABELS_FROM + 0.2, filter: hubFilter, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 2.2, 6, 3.4], 'circle-color': '#5F6368', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 1.2, 'circle-opacity': fade, 'circle-stroke-opacity': fade } }, 'alt-casing');
    map.addLayer({
      id: 'hubs', type: 'symbol', source: 'hubs', maxzoom: LABELS_FROM + 0.2, filter: hubFilter,
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 3, ['-', 12, ['get', 'rank']], 6, ['-', 14.5, ['*', ['get', 'rank'], 0.6]]],
        'symbol-sort-key': ['get', 'i'], 'text-variable-anchor': ['right', 'left', 'top', 'bottom'], 'text-radial-offset': 0.6, 'text-padding': 2,
      },
      paint: { 'text-color': '#3C4043', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.6, 'text-opacity': fade },
    });
    setReady((n) => n + 1); // everything below draws into the fresh sources
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- satellite / scheme ----
  useEffect(() => {
    try { localStorage.setItem('map.layer', JSON.stringify(layer)); } catch { /* ignore */ }
    const map = mapRef.current;
    if (map && styleOk.current) applyMapMode(map, layer);
  }, [layer, ready]);

  // ---- pins: truck + every stop (draggable) ----
  const pinKey = JSON.stringify([start && [start.lat, start.lon], active.map((s) => [s.id, s.kind, s.place!.lat, s.place!.lon])]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const g = groups.pins;
    g.clear();
    stopMarkers.current = [];
    const drag = (m: Marker, prev: Place, apply: (p: Place) => void) => m.on('dragend', async () => {
      const ll = m.getLngLat();
      const np = await reversePlace(ll.lat, ll.lng);
      if (!np) { flash(tRef.current.usOnly); m.setLngLat([prev.lon, prev.lat]); return; }
      apply(np);
    });
    if (start) {
      const m = g.add(el(trusted(`<div class="pin pin-a" title="">${iconSvg('truck')}</div>`)), [start.lat, start.lon], { z: 9, draggable: true });
      m.getElement().setAttribute('aria-label', tRef.current.truckNow);
      drag(m, start, setStart);
    }
    const nP = active.filter((x) => x.kind === 'pickup').length;
    const nD = active.filter((x) => x.kind === 'delivery').length;
    let pIdx = 0, dIdx = 0;
    active.forEach((s, i) => {
      const final = i === active.length - 1;
      const text = s.kind === 'pickup' ? `P${nP > 1 ? ++pIdx : ''}` : s.kind === 'via' ? '' : `D${nD > 1 ? ++dIdx : ''}`;
      const pin = s.kind === 'via'
        ? el(html`<div class="pin pin-via">${trusted(iconSvg('fuel'))}</div>`)
        : el(html`<div class="pin pin-b ${final ? 'final' : s.kind}"><svg viewBox="0 0 32 42"><path d="M16 1C7.7 1 1 7.6 1 15.8 1 27 16 41 16 41s15-14 15-25.2C31 7.6 24.3 1 16 1z"/></svg><b>${text}</b></div>`);
      const m = g.add(pin, [s.place!.lat, s.place!.lon], { z: 8, anchor: s.kind === 'via' ? 'center' : 'bottom', draggable: true });
      drag(m, s.place!, (p) => setStopPlace(s.id, p));
      stopMarkers.current.push(m);
    });
  }, [pinKey, ready > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- building outlines and the last meters from the truck entry to the building ----
  useEffect(() => {
    const acc = mapRef.current?.getSource('places-acc') as GeoJSONSource | undefined;
    const placed = [start, ...active.map((x) => x.place)].filter(Boolean) as Place[];
    acc?.setData({
      type: 'FeatureCollection',
      features: placed.flatMap((p): GeoJSON.Feature[] => [
        ...(p.footprint ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [p.footprint] } }] : []),
        ...(p.access && meters(p.access, p) > 8 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: [[p.access.lon, p.access.lat], [p.lon, p.lat]] } }] : []),
      ]),
    });
  }, [start, stops, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- requests from the panel: look at a spot / frame the route ----
  useEffect(() => {
    if (!focus || !mapRef.current) return;
    focusAt.current = Date.now();
    mapRef.current.flyTo({ center: [focus.lon, focus.lat], zoom: focus.zoom, padding: pad(), duration: reducedMotion() ? 0 : 1300, essential: true });
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!fit || !mapRef.current) return;
    focusAt.current = 0;
    mapRef.current.fitBounds(route ? boundsOf(route.coords) : boundsOf([[LOWER48[0][1], LOWER48[0][0]], [LOWER48[1][1], LOWER48[1][0]]]), { padding: pad(), duration: reducedMotion() ? 0 : 1000 });
  }, [fit]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- draw routes: the new line draws in from the truck, the truck riding its tip (~1.2 s) ----
  useEffect(() => {
    const map = mapRef.current;
    const alts = map?.getSource('route-alts') as GeoJSONSource | undefined;
    const main = map?.getSource('route-main') as GeoJSONSource | undefined;
    if (!map || !alts || !main) return;
    alts.setData({ type: 'FeatureCollection', features: routes.flatMap((r, i) => (i === sel ? [] : [{ ...line(r.coords), id: i, properties: {} }])) });
    if (!routes.length) { main.setData(EMPTY); lastFit.current = ''; return; }
    const r = routes[sel];
    // same addresses (only the entry point was refined): the line is swapped in place, no new fit or drawing
    const key = trip.get().routeFor || routes.map((x) => x.miles.toFixed(1)).join('|');
    const fresh = key !== lastFit.current;
    if (fresh) {
      lastFit.current = key;
      if (Date.now() - focusAt.current < 15_000) focusAt.current = 0; // keep looking at the address just picked
      else map.fitBounds(boundsOf(r.coords), { padding: pad(), duration: reducedMotion() ? 0 : 900, maxZoom: 12 });
    }
    if (!fresh || reducedMotion() || document.hidden) { main.setData(line(r.coords)); return; }
    const t0 = performance.now();
    const n = r.coords.length;
    const truck = truckMarker(map, r.coords[0]);
    let deg = n > 1 ? bearing(r.coords[0], r.coords[Math.min(n - 1, 3)]) : 0;
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 1200);
      const e = 1 - (1 - k) ** 3;
      const end = Math.max(2, Math.ceil(n * e));
      main.setData(line(r.coords.slice(0, end)));
      const tip = r.coords[end - 1];
      const back = r.coords[Math.max(0, end - 6)];
      if (tip !== back) deg = turnToward(deg, bearing(back, tip), 0.25);
      truck.setLngLat([tip[1], tip[0]]).setRotation(deg);
      if (k < 1) raf = requestAnimationFrame(step);
      else { truck.getElement().animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }).finished.then(() => truck.remove(), () => truck.remove()); }
    };
    raf = requestAnimationFrame(step);
    const onHide = () => { if (document.hidden) { cancelAnimationFrame(raf); main.setData(line(r.coords)); truck.remove(); } };
    document.addEventListener('visibilitychange', onHide);
    return () => { cancelAnimationFrame(raf); truck.remove(); document.removeEventListener('visibilitychange', onHide); main.setData(line(r.coords)); };
  }, [routes, sel, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const planOk = !!(plan && route && Math.abs(plan.miles - route.miles) <= 2);

  // ---- HOS plan on the route: resets, stops, rush hour, arrival times ----
  useEffect(() => {
    const g = groups.plan;
    g.clear();
    const map = mapRef.current;
    if (!map) return;
    const undo: (() => void)[] = [];
    let etaPop: Popup | null = null;
    const rushSrc = map.getSource('rush') as GeoJSONSource | undefined;
    rushSrc?.setData(EMPTY);
    if (planOk && plan && route) {
      const cum = cumulative(route.coords);
      const mi = milesAt(route, cum);
      const slice = (a: number, b: number): LL[] => {
        const pts: LL[] = [pointAtMiles(route, cum, a)];
        route.coords.forEach((c, i) => { if (mi[i] > a && mi[i] < b) pts.push(c); });
        pts.push(pointAtMiles(route, cum, b));
        return pts;
      };
      const jams = plan.segments.filter((x) => x.type === 'drive' && x.traffic);
      rushSrc?.setData({ type: 'FeatureCollection', features: jams.map((x) => line(slice(x.milesFromStart, x.milesFromStart + x.miles))) });
      const seen = new Set<string>();
      for (const x of jams) {
        if (seen.has(x.traffic!)) continue;
        seen.add(x.traffic!);
        const m = g.add(el(html`<div class="chip-pin bad">${trusted(iconSvg('traffic'))}<span>${x.traffic}</span></div>`), pointAtMiles(route, cum, x.milesFromStart + x.miles / 2), { z: 4, anchor: 'bottom' });
        g.tip(m, () => html`<b>${tRef.current.rushSeg(x.traffic!)}</b><br>${formatTimeInTz(x.startMs, tz, locale)}–${formatTimeInTz(x.endMs, tz, locale)} ${formatDayInTz(x.startMs, tz, locale)}`, 26);
      }
      for (const s of plan.segments) {
        if (s.type === 'drive' || s.type === 'work') continue;
        const rest = s.type === 'reset' || s.type === 'restart';
        const m = g.add(el(html`<div class="seg-pin ${s.type}">${trusted(iconSvg(rest ? 'bed' : 'coffee'))}${rest ? html`<b>${s.type === 'reset' ? '10h' : '34h'}</b>` : ''}</div>`), pointAtMiles(route, cum, s.milesFromStart), { z: rest ? 5 : 2 });
        g.tip(m, () => html`<b>${tRef.current.seg[s.type]}</b><br>${formatTimeInTz(s.startMs, tz, locale)} ${formatDayInTz(s.startMs, tz, locale)} · ${Math.round(s.milesFromStart)} mi`, 16);
      }
      plan.arrivals.forEach((a, i) => {
        const m = stopMarkers.current[i];
        if (!m) return;
        const at = () => { const p = m.getLngLat(); return [p.lng, p.lat] as [number, number]; };
        if (a.final) {
          etaPop = new Popup({ closeButton: false, closeOnClick: false, className: 'map-tip eta-tip', offset: 46 })
            .setLngLat(at()).setHTML(html`ETA ${formatInTz(a.arriveMs, tz, locale)}`.value).addTo(map);
        } else {
          undo.push(hoverTip(map, m.getElement(), at, () => html`<b>${a.label ?? ''}</b><br>${tRef.current.arrive} ${formatInTz(a.arriveMs, tz, locale)}<br>${tRef.current.depart} ${formatInTz(a.departMs!, tz, locale)}`, 44));
        }
      });
    }
    return () => { undo.forEach((f) => f()); (etaPop as Popup | null)?.remove(); };
  }, [plan, route, tz, locale, planOk, pinKey, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- truck stops along the route (precomputed; this only shows / hides and filters) ----
  useEffect(() => {
    const map = mapRef.current;
    const src = map?.getSource('along') as GeoJSONSource | undefined;
    if (!map || !src) return;
    const list = showStops ? along.list.filter((s) => matchesFilter(s, filter)) : [];
    src.setData({
      type: 'FeatureCollection',
      features: list.map((s, i) => ({ type: 'Feature', id: i + 1, properties: { id: s.id, tag: BRAND_TAG[s.brand] }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })),
    });
  }, [along, showStops, filter, ready]);
  // the picked stop is amber on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource('along')) return;
    map.removeFeatureState({ source: 'along' });
    if (!hi || !showStops) return;
    const list = along.list.filter((s) => matchesFilter(s, filter));
    const i = list.findIndex((s) => s.id === hi);
    if (i >= 0) map.setFeatureState({ source: 'along', id: i + 1 }, { hi: true });
  }, [hi, along, filter, showStops, ready]);

  // ---- weather along the route ----
  useEffect(() => {
    const g = groups.wx;
    g.clear();
    if (!mapRef.current || wx.state !== 'ok') return;
    // about 8 chips so they do not pile up; every hazard is always shown
    const every = Math.max(1, Math.ceil(wx.points.length / 8));
    for (const [i, p] of wx.points.entries()) {
      if (!p.hazard && i % every !== 0 && i !== wx.points.length - 1) continue;
      const m = g.add(el(html`<div class="chip-pin ${p.hazard ? 'bad' : ''}">${trusted(iconSvg(iconFor(p)))}<span>${p.tempF}°</span></div>`), [p.lat, p.lon], { z: p.hazard ? 2 : 1, anchor: 'bottom' });
      g.tip(m, () => html`<b>${tRef.current.wx[p.kind]}</b> · ${p.tempF}°F · ${p.windMph} mph<br>${formatInTz(p.atMs, tz, locale)} · ${Math.round(p.mile)} mi`, 26);
    }
  }, [wx, tz, locale, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopsBtn = route && (
    <button className={`mapBtn stopsBtn ${showStops ? 'on' : ''}`} onClick={() => trip.set((s) => ({ showStops: !s.showStops }))}
      aria-pressed={showStops} title={t.stopsBtn} aria-label={`${t.stopsBtn}${along.state === 'ok' ? `: ${along.list.length}` : ''}`}>
      <Icon name="fuel" />
      {along.state === 'ok' ? <b className="num">{along.list.length}</b> : <span className="num">…</span>}
      {(along.state === 'loading' || along.osm === 'loading') && <i className="progress" aria-hidden="true" />}
    </button>
  );

  return (
    <div className="mapRoot" data-layer={layer}>
      <div ref={boxRef} className="mapBox" />
      {mapFail && (
        <div className="mapFail" role="status"><Icon name={mapFail === t.noWebGL ? 'warn' : 'offline'} /><span>{mapFail}</span>
          {mapFail !== t.noWebGL && <button className="textBtn" onClick={() => window.location.reload()}><Icon name="retry" />{t.retry}</button>}
        </div>
      )}
      {!mapFail && (
        <div className="mapTools">
          <button className="mapBtn labelled" onClick={() => setLayer(layer === 'satellite' ? 'scheme' : 'satellite')}
            title={keyHint(layer === 'satellite' ? t.layerScheme : t.layerSatellite, 'M', touchScreen())} aria-label={layer === 'satellite' ? t.layerScheme : t.layerSatellite}>
            <Icon name={layer === 'satellite' ? 'map' : 'satellite'} /><span>{layer === 'satellite' ? t.layerSchemeShort : t.layerSatShort}</span>
          </button>
          <button className="mapBtn" onClick={() => trip.set((s) => ({ fit: s.fit + 1 }))} title={t.fitTitle} aria-label={t.fitTitle}><Icon name="fit" /></button>
          {stopsBtn}
        </div>
      )}
      {playing && route && plan && planOk && <Playback map={mapRef.current} route={route} pad={pad} />}
    </div>
  );
}

/**
 * "Play the trip": the truck drives the route in ~10 s with the HOS clock and miles,
 * pausing at each reset. Pause / close; stops when the tab is hidden; reduced motion shows the end.
 */
function Playback({ map, route, pad }: { map: MLMap | null; route: Route; pad: () => { top: number; right: number; bottom: number; left: number } }) {
  const { t, locale } = useI18n();
  const plan = useTrip((s) => s.plan)!;
  const tz = useTrip((s) => s.tz);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const clockRef = useRef<HTMLSpanElement>(null);
  const milesRef = useRef<HTMLSpanElement>(null);
  const stateRef = useRef<HTMLSpanElement>(null);
  const close = () => trip.set({ playing: false });

  useEffect(() => {
    if (!map) return;
    const cum = cumulative(route.coords);
    const mi = milesAt(route, cum);
    // timeline: driving takes 9 s in all (by miles), each rest pauses 0.9 s, short stops 0.15 s
    type K = { dur: number; m0: number; m1: number; t0: number; t1: number; rest: string | null };
    const totalMi = Math.max(1, plan.miles);
    const keys: K[] = plan.segments.map((s) => {
      const rest = s.type === 'reset' || s.type === 'restart' ? t.seg[s.type] : null;
      const dur = s.type === 'drive' ? (s.miles / totalMi) * 9000 : rest ? 900 : 150;
      return { dur, m0: s.milesFromStart, m1: s.milesFromStart + (s.type === 'drive' ? s.miles : 0), t0: s.startMs, t1: s.endMs, rest };
    });
    const total = keys.reduce((a, k) => a + k.dur, 0);
    map.fitBounds(boundsOf(route.coords), { padding: { ...pad(), bottom: Math.max(pad().bottom, 110) }, duration: reducedMotion() ? 0 : 600 });
    const first = posAt(route, mi, 0);
    const truck = truckMarker(map, first.at);
    let deg = first.deg;
    const show = (ms: number) => {
      let acc = 0;
      let k = keys[keys.length - 1], f = 1;
      for (const x of keys) { if (ms <= acc + x.dur) { k = x; f = x.dur ? (ms - acc) / x.dur : 1; break; } acc += x.dur; }
      const mile = k.m0 + (k.m1 - k.m0) * f;
      const at = k.t0 + (k.t1 - k.t0) * f;
      const p = posAt(route, mi, Math.min(route.miles, mile));
      deg = turnToward(deg, p.deg, 0.2);
      truck.setLngLat([p.at[1], p.at[0]]).setRotation(deg);
      if (clockRef.current) clockRef.current.textContent = `${formatInTz(at, tz, locale)}`;
      if (milesRef.current) milesRef.current.textContent = `${Math.round(mile)} / ${Math.round(route.miles)} mi`;
      if (stateRef.current) stateRef.current.textContent = k.rest ?? t.seg.drive;
    };
    if (reducedMotion()) { show(total); return () => truck.remove(); }
    let raf = 0, last = performance.now(), ms = 0;
    const tick = (now: number) => {
      if (!pausedRef.current && !document.hidden) ms += Math.min(64, now - last);
      last = now;
      show(Math.min(ms, total));
      if (ms < total) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onHide = () => { if (document.hidden) setPaused(true); };
    document.addEventListener('visibilitychange', onHide);
    return () => { cancelAnimationFrame(raf); truck.remove(); document.removeEventListener('visibilitychange', onHide); };
  }, [map, route, plan, tz, locale, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useEscape(close);

  return (
    <div className="playBar" role="group" aria-label={t.playTrip}>
      <div className="pbText"><span ref={stateRef} className="pbState" /><b ref={clockRef} className="num" /><span ref={milesRef} className="num muted" /></div>
      <button className="iconBtn" onClick={() => setPaused(!paused)} aria-label={paused ? t.resume : t.pause} title={paused ? t.resume : t.pause}><Icon name={paused ? 'play' : 'pause'} /></button>
      <button className="iconBtn" onClick={close} aria-label={t.close} title={t.close} autoFocus><Icon name="close" /></button>
    </div>
  );
}
