import { describe, expect, it } from 'vitest';
import { alongRoute, indexRoute, mergeDupes, project, restPicks, timeAtMile, type StopPoint } from '../src/alongRoute';
import { brandOf, overpassQuery, parseOverpass, parseStopsFile, simplifyLine } from '../src/stopsData';

const pt = (id: string, lat: number, lon: number, extra: Partial<StopPoint> = {}): StopPoint =>
  ({ id, name: id, brand: 'other', lat, lon, src: ['test'], ...extra });

// a straight east-west road along 35°N, 2 vertices only: 0..~566 mi
const STRAIGHT: [number, number][] = [[35, -100], [35, -90]];

describe('alongRoute: projection onto the line', () => {
  it('uses the nearest point on a segment, not the nearest vertex', () => {
    const ix = indexRoute(STRAIGHT, 566);
    const r = project(ix, 35.01, -95, 10)!;
    expect(r.d).toBeLessThan(1);
    expect(r.mile).toBeGreaterThan(280);
    expect(r.mile).toBeLessThan(286);
  });

  it('keeps 3 mi corridor, widens to 10 mi only where nothing is close', () => {
    const ix = indexRoute(STRAIGHT, 566);
    const list = alongRoute([
      pt('near', 35.02, -99), // ~1.4 mi off, mile ~57
      pt('far-but-alone', 35.1, -93), // ~6.9 mi off, mile ~396, nothing else in that window
      pt('far-next-to-near', 35.1, -99.1), // ~6.9 mi off in the same window as "near": dropped
      pt('too-far', 35.3, -95), // ~21 mi: never
    ], ix);
    expect(list.map((s) => s.id)).toEqual(['near', 'far-but-alone']);
    expect(list[0].wide).toBe(false);
    expect(list[1].wide).toBe(true);
    expect(list[1].off).toBeGreaterThan(3);
  });

  it('gives the right mile on a route that passes the same place twice', () => {
    // out east and back west on the same road: a stop at the turn-back side gets its first pass
    const coords: [number, number][] = [[35, -100], [35, -99], [35.0005, -100]];
    const ix = indexRoute(coords, 113);
    const r = project(ix, 35.001, -99.8, 5)!;
    expect(r.mile).toBeLessThan(20); // first pass (~11 mi), not the way back (~102 mi)
    const end = project(ix, 35.001, -99.02, 5)!;
    expect(end.mile).toBeGreaterThan(50);
    expect(end.mile).toBeLessThan(60);
  });

  it('is fast enough for a coast-to-coast route', () => {
    const coords: [number, number][] = [];
    for (let i = 0; i <= 28000; i++) coords.push([34 + 7 * Math.sin(i / 4000), -118 + (44 * i) / 28000]);
    const pts: StopPoint[] = [];
    for (let i = 0; i < 3000; i++) pts.push(pt(`p${i}`, 25 + ((i * 7919) % 2400) / 100, -124 + ((i * 104729) % 5700) / 100));
    const t0 = performance.now();
    const ix = indexRoute(coords, 2800);
    const list = alongRoute(pts, ix);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(100);
    expect(list.every((s, i) => i === 0 || list[i - 1].mile <= s.mile)).toBe(true);
  });
});

describe('duplicates', () => {
  it('merges the same truck stop from two sources and keeps both sources', () => {
    const out = mergeDupes([
      pt('osm/1', 35.0, -97.0, { name: "Love's Travel Stop #123", brand: 'loves', amen: ['diesel'], src: ['OpenStreetMap'] }),
      pt('ntad/1', 35.001, -97.001, { name: 'Love’s', brand: 'loves', spots: 80, src: ['NTAD'], date: '2019-04-09' }),
      pt('osm/2', 35.0, -97.003, { name: 'Pilot Travel Center', brand: 'pilot', src: ['OpenStreetMap'] }),
    ]);
    expect(out).toHaveLength(2);
    const loves = out.find((s) => s.brand === 'loves')!;
    expect(loves.spots).toBe(80);
    expect(loves.amen).toEqual(['diesel']);
    expect(loves.src.sort()).toEqual(['NTAD', 'OpenStreetMap']);
    expect(loves.date).toBe('2019-04-09');
  });

  it('keeps two different places that are far apart', () => {
    expect(mergeDupes([pt('a', 35, -97, { brand: 'ta' }), pt('b', 35.05, -97, { brand: 'ta' })])).toHaveLength(2);
  });
});

describe('best places for the rest', () => {
  const H = 3_600_000;
  const t0 = Date.UTC(2026, 0, 5, 14);
  // drive 0..550 mi in 10 h, then a 10 h reset at mile 550, then 200 more miles
  const segs = [
    { type: 'drive', startMs: t0, minutes: 600, miles: 550, milesFromStart: 0 },
    { type: 'reset', startMs: t0 + 10 * H, minutes: 600, miles: 0, milesFromStart: 550 },
    { type: 'drive', startMs: t0 + 20 * H, minutes: 220, miles: 200, milesFromStart: 550 },
  ];
  const eta = t0 + 20 * H + 220 * 60_000;
  const s = (id: string, mile: number) => ({ ...pt(id, 35, -97, { brand: 'ta' }), mile, off: 1, wide: false });

  it('time at a mile follows the drive segments', () => {
    expect(timeAtMile(segs, 275, eta)).toBe(t0 + 5 * H);
    expect(timeAtMile(segs, 650, eta)).toBe(t0 + 20 * H + 110 * 60_000);
  });

  it('takes stops reached 30+ min before the hours end, farthest first; later ones are marked', () => {
    const list = [s('a', 100), s('b', 500), s('c', 530), s('d', 545), s('e', 600)];
    const r = restPicks(list, segs, eta);
    // 30 min before the reset = mile 522.5: "c" (530) and "d" are too late
    expect(r.best.map((x) => x.id)).toEqual(['b', 'a']);
    expect(r.late(list[2])).toBe(true);
    expect(r.late(list[4])).toBe(true);
    expect(r.late(list[1])).toBe(false);
  });

  it('says nothing is needed when the hours reach the end', () => {
    const r = restPicks([s('a', 100)], [segs[0]], t0 + 10 * H);
    expect(r.rest).toBeNull();
    expect(r.best).toEqual([]);
  });
});

describe('stop data', () => {
  it('reads the NTAD file and rejects junk rows', () => {
    const list = parseStopsFile({ v: 1, src: 'FHWA', date: '2019-04-09', rows: [[35, -97, 'Okemah Rest Area', 30, 'I-40 EB', 'Okemah', 'OK'], ['x', 1], [36, -98, '<b>x</b>', -5, '', '', '']] });
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ brand: 'rest', spots: 30, hwy: 'I-40 EB', date: '2019-04-09' });
    expect(list[1].spots).toBeUndefined();
    expect(parseStopsFile({ v: 2, rows: [] })).toEqual([]);
  });

  it('knows the brands without logos', () => {
    expect(brandOf('Pilot Travel Center')).toBe('pilot');
    expect(brandOf('Flying J')).toBe('pilot');
    expect(brandOf("Love's Travel Stop")).toBe('loves');
    expect(brandOf('TA Express')).toBe('ta');
    expect(brandOf('Petro Stopping Center')).toBe('ta');
    expect(brandOf('Shell')).toBe('other');
  });

  it('reads a saved Overpass answer; amenities only when tagged', () => {
    const sample = {
      elements: [
        { type: 'node', id: 1, lat: 35.1, lon: -97.1, tags: { amenity: 'fuel', brand: "Love's", name: "Love's Travel Stop", 'fuel:diesel': 'yes', hgv: 'yes' } },
        { type: 'way', id: 2, center: { lat: 35.2, lon: -97.2 }, tags: { highway: 'rest_area', name: 'Rest Area', toilets: 'yes', 'capacity:hgv': '25' } },
        { type: 'node', id: 3, tags: { amenity: 'fuel' } },
      ],
    };
    const list = parseOverpass(sample, '2026-12-24');
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ brand: 'loves', amen: ['diesel'], src: ['OpenStreetMap'] });
    expect(list[1]).toMatchObject({ brand: 'rest', spots: 25, amen: ['toilets'] });
    expect(parseOverpass({ nope: 1 }, '')).toEqual([]);
  });

  it('asks Overpass once along a simplified line', () => {
    const coords: [number, number][] = [];
    for (let i = 0; i <= 20000; i++) coords.push([35, -118 + (40 * i) / 20000]);
    const line = simplifyLine(coords);
    expect(line.length).toBeLessThanOrEqual(180);
    const q = overpassQuery(line);
    expect(q.match(/\[out:json\]/g)).toHaveLength(1);
    expect(q).toContain('highway"="rest_area"');
    expect(q.length).toBeLessThan(40_000);
  });
});
