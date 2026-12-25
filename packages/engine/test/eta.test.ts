import { describe, expect, it } from 'vitest';
import { computeEta, formatPT, parseHHMM, formatHHMM, formatTimeInTz, TIMEZONES } from '../src';

const H = 60;
const MS = 60_000;
// 2026-12-09 12:00 PST (20:00Z)
const T0 = Date.UTC(2026, 11, 9, 20, 0);
const full = { driveMin: 11 * H, shiftMin: 14 * H, cycleMin: 70 * H };

describe('computeEta', () => {
  it('hours are enough: one drive segment, no rest', () => {
    const r = computeEta({ startMs: T0, milesRemaining: 290, clocks: full, mode: 'hurry', speedMph: 58 });
    expect(r.needsRest).toBe(false);
    expect(r.segments.map((s) => s.type)).toEqual(['drive']);
    expect(r.totalMin).toBeCloseTo((290 / 58) * 60, 6);
    expect(r.resumeAtMs).toBeNull();
  });

  it('not enough hours: drives, 10h reset, drives; reports resume time', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 400, mode: 'hurry', speedMph: 50,
      clocks: { driveMin: 2 * H, shiftMin: 14 * H, cycleMin: 70 * H },
    });
    expect(r.segments.map((s) => s.type)).toEqual(['drive', 'reset', 'drive']);
    expect(r.milesBeforeRest).toBeCloseTo(100);
    expect(r.resumeAtMs).toBe(T0 + 12 * H * MS);
    expect(r.etaMs).toBe(T0 + 18 * H * MS); // 2h + 10h + 6h
    expect(r.segments[2].milesFromStart).toBeCloseTo(100);
  });

  it('Shift (14h window) can be the binding clock', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 300, mode: 'hurry', speedMph: 50,
      clocks: { driveMin: 11 * H, shiftMin: 3 * H, cycleMin: 70 * H },
    });
    expect(r.segments[0].minutes).toBe(3 * H);
    expect(r.segments[1].type).toBe('reset');
    expect(r.segments[1].note).toContain('Shift');
    expect(r.etaMs).toBe(T0 + (3 + 10 + 3) * H * MS);
  });

  it('crosses midnight Pacific', () => {
    const start = Date.UTC(2026, 11, 10, 6, 0); // Dec 9 22:00 PST
    const r = computeEta({ startMs: start, milesRemaining: 250, clocks: full, mode: 'hurry', speedMph: 50 });
    const label = formatPT(r.etaMs);
    expect(label).toContain('Dec 10');
    expect(label).toContain('3:00 AM');
    expect(label).toContain('PST');
  });

  it('reset in the middle of a long route (>11h of driving)', () => {
    const r = computeEta({ startMs: T0, milesRemaining: 1000, clocks: full, mode: 'hurry', speedMph: 50 });
    // 20h driving: 11h + reset 10h + 9h
    expect(r.segments.map((s) => s.type)).toEqual(['drive', 'reset', 'drive']);
    expect(r.drivingMin).toBe(20 * H);
    expect(r.totalMin).toBe(30 * H);
  });

  it('Cycle exhausted -> 34h restart (not 10h reset)', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 200, mode: 'hurry', speedMph: 50,
      clocks: { driveMin: 11 * H, shiftMin: 14 * H, cycleMin: 1 * H },
    });
    expect(r.segments.map((s) => s.type)).toEqual(['drive', 'restart', 'drive']);
    expect(r.needsRestart).toBe(true);
    expect(r.resumeAtMs).toBe(T0 + 35 * H * MS);
  });

  it('all clocks zero at start: rest first', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 50, mode: 'hurry', speedMph: 50,
      clocks: { driveMin: 0, shiftMin: 5 * H, cycleMin: 70 * H },
    });
    expect(r.segments[0].type).toBe('reset');
    expect(r.milesBeforeRest).toBe(0);
    expect(r.etaMs).toBe(T0 + 11 * H * MS);
  });

  it('Normal mode: 15 min stop per 3h of driving, none after arrival', () => {
    const r = computeEta({ startMs: T0, milesRemaining: 500, clocks: full, mode: 'normal', speedMph: 50 });
    // 10h drive -> stops after 3h, 6h, 9h
    expect(r.segments.filter((s) => s.type === 'stop')).toHaveLength(3);
    expect(r.totalMin).toBe(10 * H + 45);
    expect(r.segments.at(-1)!.type).toBe('drive');
  });

  it('Normal stops burn Shift but not Drive', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 200, mode: 'normal', speedMph: 50,
      clocks: { driveMin: 3.5 * H, shiftMin: 14 * H, cycleMin: 70 * H },
    });
    expect(r.segments.map((s) => [s.type, s.minutes])).toEqual([
      ['drive', 180], ['stop', 15], ['drive', 30], ['reset', 600], ['drive', 30],
    ]);
  });

  it('Normal stop is skipped when clocks are out anyway (reset covers it)', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 300, mode: 'normal', speedMph: 50,
      clocks: { driveMin: 3 * H, shiftMin: 14 * H, cycleMin: 70 * H },
    });
    expect(r.segments.map((s) => s.type)).toEqual(['drive', 'reset', 'drive']);
  });

  it('DST: 10h reset across spring-forward keeps real elapsed time', () => {
    const start = Date.UTC(2027, 2, 14, 9, 0); // Mar 14 2027 01:00 PST, DST starts 02:00
    const r = computeEta({
      startMs: start, milesRemaining: 50, mode: 'hurry', speedMph: 50,
      clocks: { driveMin: 0, shiftMin: 14 * H, cycleMin: 70 * H },
    });
    expect(r.etaMs - start).toBe(11 * H * MS);
    const label = formatPT(r.etaMs);
    expect(label).toContain('1:00 PM'); // 12h wall-clock later, because the hour was skipped
    expect(label).toContain('PDT');
  });

  it('zero miles -> ETA is now; invalid input throws', () => {
    expect(computeEta({ startMs: T0, milesRemaining: 0, clocks: full, mode: 'hurry' }).etaMs).toBe(T0);
    expect(() => computeEta({ startMs: T0, milesRemaining: -1, clocks: full, mode: 'hurry' })).toThrow();
    expect(() => computeEta({ startMs: T0, milesRemaining: 5, clocks: full, mode: 'hurry', speedMph: 0 })).toThrow();
  });

  it('fractional miles / exact boundary does not add a phantom reset', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 550, mode: 'hurry', speedMph: 50,
      clocks: full, // exactly 11h of driving
    });
    expect(r.needsRest).toBe(false);
  });
});

describe('time helpers', () => {
  it('parses and formats HH:MM', () => {
    expect(parseHHMM('7:45')).toBe(465);
    expect(parseHHMM('07:05')).toBe(425);
    expect(parseHHMM('11:60')).toBeNull();
    expect(parseHHMM('abc')).toBeNull();
    expect(parseHHMM(null)).toBeNull();
    expect(parseHHMM('5')).toBe(300); // bare number = hours
    expect(parseHHMM(' 12 ')).toBe(720);
    expect(parseHHMM('0')).toBe(0);
    expect(parseHHMM('5.5')).toBeNull();
    expect(parseHHMM('')).toBeNull();
    expect(formatHHMM(465)).toBe('7:45');
  });

  it('formats in other zones (+1 Mountain, +3 Eastern)', () => {
    const t = Date.UTC(2026, 11, 9, 20, 0); // 12:00 PST
    expect(formatTimeInTz(t, TIMEZONES[1].iana)).toBe('1:00 PM MST');
    expect(formatTimeInTz(t, TIMEZONES[3].iana)).toBe('3:00 PM EST');
  });
});

describe('pickup / delivery stops', () => {
  it('loading burns Shift + Cycle, not Drive, and delays the ETA by its length', () => {
    const base = computeEta({ startMs: T0, milesRemaining: 290, clocks: full, mode: 'hurry', speedMph: 58 });
    const r = computeEta({
      startMs: T0, milesRemaining: 290, clocks: full, mode: 'hurry', speedMph: 58,
      work: [{ atMile: 116, minutes: 2 * H, kind: 'pickup', label: 'Shipper' }],
    });
    expect(r.etaMs - base.etaMs).toBe(2 * H * MS);
    expect(r.workMin).toBe(2 * H);
    expect(r.segments.map((x) => x.type)).toEqual(['drive', 'work', 'drive']);
    expect(r.segments[1].milesFromStart).toBeCloseTo(116, 6);
    expect(r.arrivals).toHaveLength(2);
    expect(r.arrivals[0]).toMatchObject({ kind: 'pickup', label: 'Shipper', final: false });
    expect(r.arrivals[0].arriveMs).toBe(T0 + 2 * H * MS); // 116 mi at 58 mph
    expect(r.arrivals[0].departMs).toBe(T0 + 4 * H * MS);
    expect(r.arrivals[1]).toMatchObject({ final: true, arriveMs: r.etaMs });
  });

  it('a long load eats the 14h window and forces a reset', () => {
    // 6h driving, 6h loading, then only 2h of Shift is left for 5h of driving.
    const r = computeEta({
      startMs: T0, milesRemaining: 550, clocks: full, mode: 'hurry', speedMph: 50,
      work: [{ atMile: 300, minutes: 6 * H, kind: 'pickup' }],
    });
    expect(r.segments.map((x) => x.type)).toEqual(['drive', 'work', 'drive', 'reset', 'drive']);
    expect(r.segments[2].minutes).toBe(2 * H);
  });

  it('work at mile 0 happens before driving; work at the destination is ignored', () => {
    const r = computeEta({
      startMs: T0, milesRemaining: 100, clocks: full, mode: 'hurry', speedMph: 50,
      work: [{ atMile: 0, minutes: H, kind: 'pickup' }, { atMile: 100, minutes: 3 * H, kind: 'delivery' }],
    });
    expect(r.segments.map((x) => x.type)).toEqual(['work', 'drive']);
    expect(r.etaMs).toBe(T0 + 3 * H * MS);
  });
  it('in the sleeper 4h: finishes the 6h left of the reset, then drives with fresh clocks', () => {
    const r = computeEta({ startMs: T0, milesRemaining: 290, clocks: { driveMin: 0, shiftMin: 0, cycleMin: 3000 }, mode: 'hurry', speedMph: 58, restingMin: 240 });
    expect(r.segments[0].type).toBe('reset');
    expect(r.segments[0].minutes).toBe(360);
    expect(r.segments[1].type).toBe('drive');
    expect(r.etaMs).toBe(T0 + (360 + 300) * 60_000);
  });

  it('off duty 12h: reset already done, drives right away', () => {
    const r = computeEta({ startMs: T0, milesRemaining: 290, clocks: { driveMin: 0, shiftMin: 0, cycleMin: 3000 }, mode: 'hurry', speedMph: 58, restingMin: 720 });
    expect(r.segments[0].type).toBe('drive');
    expect(r.needsRest).toBe(false);
  });

  it('cycle out while off duty 20h: finishes the 34h restart (14h left)', () => {
    const r = computeEta({ startMs: T0, milesRemaining: 290, clocks: { driveMin: 0, shiftMin: 0, cycleMin: 0 }, mode: 'hurry', speedMph: 58, restingMin: 1200 });
    expect(r.segments[0].type).toBe('restart');
    expect(r.segments[0].minutes).toBe(840);
  });
  describe('rush hour', () => {
    // T0 = Wed 12:00 PST; rush 11:00–13:00 local, half speed, miles 0–50
    const zone = { fromMile: 0, toMile: 50, label: 'Test City', tz: 'America/Los_Angeles', windows: [[660, 780]] as [number, number][], factor: 0.5 };
    it('slows down only while the local rush window is on', () => {
      const r = computeEta({ startMs: T0, milesRemaining: 50, clocks: full, mode: 'hurry', speedMph: 50, traffic: [zone] });
      // 60 min at 25 mph = 25 mi, then 25 mi at 50 mph = 30 min
      expect(r.totalMin).toBeCloseTo(90, 5);
      expect(r.trafficMin).toBeCloseTo(30, 5);
      expect(r.segments.map((x) => x.traffic ?? '-')).toEqual(['Test City', '-']);
    });
    it('no slowdown on a weekend', () => {
      const sat = Date.UTC(2026, 11, 12, 20, 0); // Sat 12:00 PST
      const r = computeEta({ startMs: sat, milesRemaining: 50, clocks: full, mode: 'hurry', speedMph: 50, traffic: [zone] });
      expect(r.totalMin).toBeCloseTo(60, 5);
      expect(r.trafficMin).toBe(0);
    });
    it('traffic outside the zone does not matter', () => {
      const r = computeEta({ startMs: T0, milesRemaining: 40, clocks: full, mode: 'hurry', speedMph: 50, traffic: [{ ...zone, fromMile: 60, toMile: 80 }] });
      expect(r.totalMin).toBeCloseTo(48, 5);
      expect(r.segments.length).toBe(1);
    });
  });
});
