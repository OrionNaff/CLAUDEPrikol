import { describe, expect, it } from 'vitest';
import { parseUsAddress } from '../src/addressMatch';
import { approachOf } from '../src/geo';
import { ambiguous, meters, mergeSame, order, rate } from '../src/precise';
import { insideRing, pickAccess, pickBuilding } from '../src/entry';
import { cleanPlace } from '../src/safe';

// shapes taken from real Census / Nominatim answers (24.12.2026)
const census = (address: string, city: string, state: string, zip: string, lat: number, lon: number) => {
  const p = parseUsAddress(address);
  return { label: address, sub: `${city}, ${state} ${zip}`, lat, lon, precision: 'range' as const, src: ['census'], number: p.number, street: p.street, cand: { number: p.number, street: p.street, city, state, zip } };
};
const osm = (number: string | undefined, street: string, city: string, state: string, zip: string, lat: number, lon: number, precision: 'building' | 'point' | 'range' | 'street') =>
  ({ label: `${number ?? ''} ${street}`.trim(), sub: `${city}, ${state} ${zip}`, lat, lon, precision, src: ['osm'], number, street, cand: { number, street, city, state, zip } });

describe('resolving "123 Main St, Dallas, TX 75201"', () => {
  const want = parseUsAddress('123 Main St, Dallas, TX 75201');
  const list = order(mergeSame(rate(want, [
    census('123 W Main St', 'Dallas', 'TX', '75208', 32.77629, -96.82443),
    osm('123', 'Main Street', 'Garland', 'TX', '75040', 32.91271, -96.63249, 'range'),
  ])));
  it('does not call either answer exact: one is another ZIP, the other another town', () => {
    expect(list.every((p) => !p.exact)).toBe(true);
    expect(list[0].issues).toEqual(['zip']);
    expect(list[1].issues).toEqual(['zip', 'city']);
  });
});

describe('resolving "100 N Main St, Memphis, TN 38103"', () => {
  const want = parseUsAddress('100 N Main St, Memphis, TN 38103');
  const list = order(mergeSame(rate(want, [
    census('100 N Main St', 'Memphis', 'TN', '38103', 35.148041, -90.051616),
    osm('100', 'North Main Street', 'Memphis', 'TN', '38103', 35.152081, -90.049235, 'range'),
  ])));
  it('merges both answers into one and keeps the official Census point (OSM range is 500 m off)', () => {
    expect(list).toHaveLength(1);
    expect(list[0].exact).toBe(true);
    expect(list[0].lat).toBeCloseTo(35.148041, 5);
    expect(list[0].src).toEqual(['census', 'osm']);
  });
});

describe('resolving "350 5th Ave, New York, NY 10118"', () => {
  const want = parseUsAddress('350 5th Ave, New York, NY 10118');
  const list = order(mergeSame(rate(want, [
    census('350 5th Ave', 'New York', 'NY', '10118', 40.747851, -73.985076),
    osm('350', '5th Avenue', 'New York', 'NY', '10118', 40.748442, -73.985659, 'building'),
  ])));
  it('uses the OSM building over the street-range point, with the Census wording', () => {
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ exact: true, precision: 'building', label: '350 5th Ave', lat: 40.748442 });
  });
});

describe('same number and street in different towns', () => {
  const want = parseUsAddress('100 Main St');
  const list = order(mergeSame(rate(want, [
    census('100 Main St', 'Springfield', 'IL', '62701', 39.80, -89.65),
    census('100 Main St', 'Springfield', 'MO', '65806', 37.21, -93.29),
  ])));
  it('both stay, and the user is asked to choose', () => {
    expect(list).toHaveLength(2);
    expect(ambiguous(list)).toBe(true);
  });
});

describe('one big property (campus) answered at several points in the same ZIP', () => {
  const want = parseUsAddress('2101 E Coliseum Blvd, Fort Wayne, IN 46805');
  const list = order(mergeSame(rate(want, [
    osm('2101', 'East Coliseum Boulevard', 'Fort Wayne', 'IN', '46805', 41.119504, -85.108602, 'building'),
    osm('2101', 'East Coliseum Boulevard', 'Fort Wayne', 'IN', '46805', 41.114348, -85.102189, 'point'),
    census('2101 Coliseum Blvd E', 'Fort Wayne', 'IN', '46805', 41.114699, -85.11611),
  ])));
  it('is one result, not a choice between towns', () => {
    expect(list).toHaveLength(1);
    expect(list[0].precision).toBe('building');
    expect(ambiguous(list)).toBe(false);
  });
});

describe('street-only answers are never exact', () => {
  it('a street without the house number', () => {
    const [p] = rate(parseUsAddress('1 Microsoft Way, Redmond, WA 98052'), [osm(undefined, 'NE One Microsoft Way', 'Redmond', 'WA', '98008', 47.64, -122.12, 'street')]);
    expect(p.exact).toBe(false);
    expect(p.issues).toContain('number');
  });
});

describe('building from OpenStreetMap data', () => {
  const sq = (lat: number, lon: number, d = 0.0002) => [
    { lat, lon }, { lat, lon: lon + d }, { lat: lat + d, lon: lon + d }, { lat: lat + d, lon }, { lat, lon },
  ];
  const want = parseUsAddress('500 S Buena Vista St, Burbank, CA 91521');
  it('takes the building tagged with the number on the same street, not a neighbour or another street', () => {
    const hit = pickBuilding([
      { type: 'way', id: 1, tags: { building: 'yes', 'addr:housenumber': '500', 'addr:street': 'North Buena Vista Street' }, geometry: sq(34.1552, -118.3266) },
      { type: 'way', id: 2, tags: { building: 'yes', 'addr:housenumber': '502', 'addr:street': 'South Buena Vista Street' }, geometry: sq(34.1550, -118.3262) },
      { type: 'way', id: 3, tags: { building: 'office', 'addr:housenumber': '500', 'addr:street': 'South Buena Vista Street', 'addr:postcode': '91521' }, geometry: sq(34.1549, -118.3268) },
    ], want, { lat: 34.15513, lon: -118.32654 });
    expect(hit?.precision).toBe('building');
    expect(hit?.footprint?.[0]).toEqual([-118.3268, 34.1549]);
    expect(insideRing(hit!, hit!.footprint!)).toBe(true);
  });
  it('an address point inside an unnumbered building gives that building', () => {
    const hit = pickBuilding([
      { type: 'node', id: 9, lat: 34.15500, lon: -118.32670, tags: { 'addr:housenumber': '500', 'addr:street': 'S Buena Vista St' } },
      { type: 'way', id: 4, tags: { building: 'yes' }, geometry: sq(34.1549, -118.3268) },
    ], want, { lat: 34.155, lon: -118.3267 });
    expect(hit?.precision).toBe('building');
  });
  it('nothing with that number on that street: no building is made up', () => {
    expect(pickBuilding([{ type: 'way', id: 1, tags: { building: 'yes', 'addr:housenumber': '501', 'addr:street': 'South Buena Vista Street' }, geometry: sq(34.155, -118.3266) }], want, { lat: 34.155, lon: -118.3266 })).toBeNull();
  });
});

describe('truck entry point', () => {
  // OSRM /nearest for the Empire State Building: the closest road is W 33rd St, the address is on 5th Ave
  const wps = [
    { name: 'West 33rd Street', distance: 39.4, location: [-73.985887, 40.748132] as [number, number] },
    { name: 'West 34th Street', distance: 46.3, location: [-73.985391, 40.748806] as [number, number] },
    { name: '5th Avenue', distance: 81.8, location: [-73.98481, 40.748088] as [number, number] },
  ];
  it('arrives on the address’s own street', () => {
    expect(pickAccess(wps, '5th Ave')).toEqual({ lat: 40.748088, lon: -73.98481, road: '5th Avenue' });
  });
  it('falls back to the nearest road when the street is not in the road data', () => {
    expect(pickAccess(wps, 'Broadway')?.road).toBe('West 33rd Street');
  });
});

describe('approach from OSRM steps (real route into North Las Vegas)', () => {
  const steps = [
    { maneuver: { type: 'depart' }, name: 'Las Vegas Blvd' },
    { maneuver: { type: 'on ramp', modifier: 'slight right' }, name: '', destinations: 'I 15 North' },
    { maneuver: { type: 'merge', modifier: 'slight left' }, name: 'Las Vegas Freeway', ref: 'I 15' },
    { maneuver: { type: 'off ramp', modifier: 'slight right' }, name: '', exits: '45', destinations: 'Lake Mead Boulevard' },
    { maneuver: { type: 'turn', modifier: 'right' }, name: 'East Lake Mead Boulevard South' },
    { maneuver: { type: 'turn', modifier: 'left' }, name: '5th Street' },
    { maneuver: { type: 'arrive', modifier: 'right' }, name: '5th Street' },
  ];
  it('names the highway, the exit and the side of the street', () => {
    expect(approachOf(steps)).toEqual({ highway: 'I 15', exit: '45', toward: 'Lake Mead Boulevard', road: '5th Street', side: 'right' });
  });
});

describe('stored precise places are validated', () => {
  it('keeps a nearby entry point and outline, drops far or malformed ones', () => {
    const p = cleanPlace({
      label: 'x', sub: '', lat: 36.2, lon: -115.1, precision: 'building', issues: ['zip', 'evil'], number: '3750', street: 'N 5th St',
      access: { lat: 36.2001, lon: -115.1001, road: '5th Street' },
      footprint: [[-115.1, 36.2], [-115.0999, 36.2], [-115.0999, 36.2001], [-115.1, 36.2]],
    })!;
    expect(p.precision).toBe('building');
    expect(p.issues).toEqual(['zip']);
    expect(p.access?.road).toBe('5th Street');
    expect(p.footprint).toHaveLength(4);
    const far = cleanPlace({ label: 'x', sub: '', lat: 36.2, lon: -115.1, access: { lat: 40, lon: -100, road: 'x' }, footprint: [[0, 0], [1, 1], [2, 2], [0, 0]], number: '<b>', precision: 'exact!' })!;
    expect(far.access).toBeUndefined();
    expect(far.footprint).toBeUndefined();
    expect(far.number).toBeUndefined();
    expect(far.precision).toBeUndefined();
  });
  it('meters is about right', () => {
    expect(Math.round(meters({ lat: 35.148041, lon: -90.051616 }, { lat: 35.152081, lon: -90.049235 }))).toBeGreaterThan(450);
  });
});
