import type { Mode } from './types';

/**
 * HOS limits per FMCSA (property-carrying drivers), in minutes.
 * Break (30 min after 8h) and sleeper split are intentionally NOT modelled
 * (dispatcher decision). Cycle never "drops off" days during the route.
 */
export const HOS_LIMITS = {
  driveMin: 11 * 60,
  shiftMin: 14 * 60,
  cycleMin: 70 * 60, // 70/8. Use 60*60 for 60/7 carriers.
  resetMin: 10 * 60, // 10h off duty: refills Drive + Shift
  restartMin: 34 * 60, // 34h restart: refills Cycle too
} as const;

/**
 * AVERAGE SPEED of a loaded tractor-trailer, mph (door-to-door moving average,
 * not cruise speed). Evidence:
 *  - FHWA Freight Performance Measures: truck average operating speed on
 *    interstates is 50-60 mph (I-5 52.8, I-15 56.7, I-10 57.4, I-80 57.7,
 *    I-40 58.6); below ~55 in urban areas, mountains, border crossings.
 *    Urban corridors: Los Angeles ~48, San Francisco ~47.5 (2015).
 *  - ATRI 2024: average truck speed in congested freight corridors 51.8 mph.
 * => 58 for Hurry (clear interstate, non-peak), 53 for Normal (mix of
 *    interstate, cities, grades, shipper/receiver approach).
 * Pure-cruise 62-65 mph is NOT an average. Calibrate on your own lanes:
 * the UI lets you override per calculation.
 */
export const SPEED_PROFILES: Record<Mode, number> = {
  hurry: 58,
  normal: 53,
};

/** Normal mode: fuel / restroom / food stop, counted as On Duty (burns Shift + Cycle, not Drive). */
export const NORMAL_STOPS = {
  everyDriveMin: 3 * 60,
  durationMin: 15,
} as const;
