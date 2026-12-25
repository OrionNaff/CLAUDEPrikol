import { describe, expect, it } from 'vitest';
import { compareAddress, parseStreet, parseUsAddress, sameStreet } from '../src/addressMatch';

describe('parseUsAddress', () => {
  it.each([
    ['3750 N 5th St Las Vegas, NV 89032', { number: '3750', street: 'N 5th St', city: 'Las Vegas', state: 'NV', zip: '89032' }],
    ['123 Main Street, Dallas, TX 75201, USA', { number: '123', street: 'Main Street', city: 'Dallas', state: 'TX', zip: '75201' }],
    ['3750 north fifth street las vegas nevada', { number: '3750', street: 'north fifth street', city: 'las vegas', state: 'NV' }],
    ['2101 E Coliseum Blvd E, Fort Wayne, IN 46805-1499', { number: '2101', street: 'E Coliseum Blvd E', city: 'Fort Wayne', state: 'IN', zip: '46805' }],
    ['500 S Buena Vista St Suite 200, Burbank CA 91521', { number: '500', street: 'S Buena Vista St', city: 'Burbank', state: 'CA', zip: '91521', unit: 'Suite 200' }],
    ['4500 W Hwy 30 Fremont NE', { number: '4500', street: 'W Hwy 30', city: 'Fremont', state: 'NE' }],
    ['5500 I-40 Frontage Rd Amarillo TX 79106', { number: '5500', street: 'I-40 Frontage Rd', city: 'Amarillo', state: 'TX', zip: '79106' }],
    ['1200 US Hwy 95 Boulder City NV', { number: '1200', street: 'US Hwy 95', city: 'Boulder City', state: 'NV' }],
    ['3750 N 5th St 89032', { number: '3750', street: 'N 5th St', zip: '89032' }],
    ['1 Bowerman Dr, Beaverton, OR 97005', { number: '1', street: 'Bowerman Dr', city: 'Beaverton', state: 'OR', zip: '97005' }],
    ['12 Dock St Apt 4B, Seattle WA', { number: '12', street: 'Dock St', city: 'Seattle', state: 'WA', unit: 'Apt 4B' }],
    ['77 Elm Ave #12, Austin, TX', { number: '77', street: 'Elm Ave', city: 'Austin', state: 'TX', unit: '#12' }],
  ])('%s', (raw, want) => {
    expect(parseUsAddress(raw)).toEqual(want);
  });
  it('a place without a house number is not an address', () => {
    expect(parseUsAddress('Dallas, TX').number).toBeUndefined();
  });
});

describe('streets', () => {
  it('normalizes directions, ordinals and types', () => {
    expect(parseStreet('N. Fifth Street')).toEqual({ dir: 'n', core: '5th', type: 'st' });
    expect(parseStreet('Coliseum Blvd E')).toEqual({ dir: 'e', core: 'coliseum', type: 'blvd' });
  });
  it('same street written differently', () => {
    expect(sameStreet('N 5th St', '5th Street')).toBe(true); // OSM often drops the N
    expect(sameStreet('S Buena Vista St', 'South Buena Vista Street')).toBe(true);
    expect(sameStreet('E Coliseum Blvd', 'Coliseum Blvd E')).toBe(true);
    expect(sameStreet('W Interstate 40', 'I- 40 Frontage Rd')).toBe(true);
    expect(sameStreet('US Hwy 95', 'US 95')).toBe(true);
    expect(sameStreet('State Highway 18', 'SR 18')).toBe(true);
  });
  it('different streets are different', () => {
    expect(sameStreet('N 5th St', 'S 5th St')).toBe(false); // opposite sides of town
    expect(sameStreet('5th St', '5th Ave')).toBe(false);
    expect(sameStreet('Main St', 'Front St')).toBe(false);
    expect(sameStreet('I 40', 'I 44')).toBe(false);
    expect(sameStreet('US 95', 'SR 95')).toBe(false);
  });
});

describe('compareAddress', () => {
  const want = parseUsAddress('123 Main St, Dallas, TX 75201');
  it('flags a different ZIP and city (Garland result for a Dallas request)', () => {
    expect(compareAddress(want, { number: '123', street: 'Main Street', city: 'Garland', state: 'Texas', zip: '75040' })).toEqual(['zip', 'city']);
  });
  it('flags a different street (W Main vs Main is fine, Elm is not)', () => {
    expect(compareAddress(want, { number: '123', street: 'Elm St', city: 'Dallas', state: 'TX', zip: '75201' })).toEqual(['street']);
  });
  it('flags another house number and another state', () => {
    expect(compareAddress(want, { number: '125', street: 'Main St', city: 'Dallas', state: 'OK', zip: '75201' })).toEqual(['number', 'state']);
  });
  it('accepts a full match, even when the city is written as its suburb', () => {
    const w2 = parseUsAddress('3750 N 5th St Las Vegas, NV 89032');
    expect(compareAddress(w2, { number: '3750', street: '5th Street', city: 'North Las Vegas', state: 'Nevada', zip: '89032' })).toEqual([]);
  });
});
