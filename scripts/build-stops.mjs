#!/usr/bin/env node
/**
 * Builds apps/web/public/stops.json from the FHWA / BTS NTAD "Truck Stop Parking" dataset
 * (public rest areas, welcome centres and truck parking on the National Highway System, with truck spaces).
 * The data was compiled on 2019-04-09 (Jason's Law survey): some places may have changed since.
 *
 *   node scripts/build-stops.mjs
 *
 * Checks every record (US coordinates, sane space count, plain text), drops duplicates, writes a compact file.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LAYER = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NTAD_Truck_Stop_Parking/FeatureServer/0';
const OUT = fileURLToPath(new URL('../apps/web/public/stops.json', import.meta.url));
const PAGE = 1000;

const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

const meta = await getJson(`${LAYER}?f=json`);
const fields = new Set((meta.fields ?? []).map((f) => f.name));
for (const f of ['nhs_rest_stop', 'highway_route', 'municipality', 'state', 'latitude', 'longitude', 'number_of_spots']) {
  if (!fields.has(f)) throw new Error(`field ${f} is missing: the dataset changed, check the script`);
}

const rows = [];
for (let offset = 0; ; offset += PAGE) {
  const q = new URLSearchParams({ where: '1=1', outFields: '*', returnGeometry: 'false', orderByFields: 'OBJECTID', resultOffset: String(offset), resultRecordCount: String(PAGE), f: 'json' });
  const j = await getJson(`${LAYER}/query?${q}`);
  const feats = j.features ?? [];
  for (const { attributes: a } of feats) {
    const lat = Number(a.latitude), lon = Number(a.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 17.5 || lat > 72 || lon < -180 || lon > -64) continue;
    const spots = Number.isInteger(a.number_of_spots) && a.number_of_spots > 0 && a.number_of_spots < 3000 ? a.number_of_spots : 0;
    const name = text(a.nhs_rest_stop, 80) || 'Truck parking';
    rows.push([+lat.toFixed(5), +lon.toFixed(5), name, spots, text(a.highway_route, 30), text(a.municipality, 40), text(a.state, 2)]);
  }
  if (feats.length < PAGE && !j.exceededTransferLimit) break;
}

// the same place listed twice (same name, a few hundred metres apart)
const seen = new Set();
const clean = rows.filter((r) => {
  const k = `${r[2].toLowerCase()}|${r[0].toFixed(3)}|${r[1].toFixed(3)}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});

const out = {
  v: 1,
  src: 'FHWA / BTS NTAD Truck Stop Parking',
  date: '2019-04-09',
  fields: ['lat', 'lon', 'name', 'spots', 'highway', 'city', 'state'],
  rows: clean,
};
writeFileSync(OUT, JSON.stringify(out));
console.log(`stops.json: ${clean.length} places (${rows.length - clean.length} duplicates dropped)`);
