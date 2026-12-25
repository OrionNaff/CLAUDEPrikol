import { describe, expect, it } from 'vitest';
import { fixDigits, parseRateCon } from '../src/import/rateCon';
import { DOCS, score } from './fixtures/rateCons';

const NOW = Date.UTC(2026, 11, 20, 18); // Dec 20, 2026

describe('rate confirmation text', () => {
  for (const d of DOCS) {
    it(`reads "${d.id}"`, () => {
      const bad = score(parseRateCon(d.text, NOW), d.want).filter(([, ok]) => !ok).map(([f]) => f);
      expect(bad).toEqual([]);
    });
  }
  it('every field keeps a confidence; unsure ones are below the "check" line', () => {
    const r = parseRateCon(DOCS.find((d) => d.id === 'two-load-numbers')!.text, NOW);
    expect(r.load!.conf).toBeLessThan(0.7); // two different numbers: the user chooses
    const ok = parseRateCon(DOCS[0].text, NOW);
    expect(ok.load!.conf).toBeGreaterThanOrEqual(0.7);
  });
  it('letters read instead of digits are fixed only inside numbers', () => {
    expect(fixDigits('4S7O1')).toBe('45701');
    expect(fixDigits('I2/24/2O26')).toBe('12/24/2026');
    expect(fixDigits('SOLO')).toBe('SOLO'); // a word stays a word
    expect(fixDigits('Main')).toBe('Main');
  });
  it('never guesses: an empty text gives empty fields', () => {
    const r = parseRateCon('Thank you for your business!', NOW);
    expect(r.stops).toEqual([]);
    expect(r.load).toBeUndefined();
    expect(r.rate).toBeUndefined();
  });
});

describe('half-read time windows', () => {
  it('"10:00-12 00" keeps the start but is marked for checking (a lost end would make the deadline too early)', () => {
    const r = parseRateCon('Pick Up\nLakeshore Beverage\n6100 S Pulaski Rd\nChicago, IL 60629\n12/26/2026 10:00-12 00\n', Date.UTC(2026, 11, 20));
    expect(r.stops[0].appt!.from).toEqual({ h: 10, mi: 0 });
    expect(r.stops[0].when!.conf).toBeLessThan(0.7);
  });
});
