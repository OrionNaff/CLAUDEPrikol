export type Mode = 'hurry' | 'normal';

/** Remaining HOS clocks, in minutes. */
export interface HosClocks {
  driveMin: number;
  shiftMin: number;
  cycleMin: number;
}

export interface StopSettings {
  everyDriveMin: number;
  durationMin: number;
}

export interface EtaInput {
  /** Epoch ms of "now" (injected, engine never reads the clock). */
  startMs: number;
  milesRemaining: number;
  clocks: HosClocks;
  mode: Mode;
  /** mph override; defaults to the mode's profile. */
  speedMph?: number;
  /** Normal-mode stop override. */
  stops?: Partial<StopSettings>;
  /**
   * Loading / unloading on the way (On Duty, not driving: burns Shift + Cycle, not Drive).
   * A stop at the final mile is ignored: the ETA is the arrival there.
   */
  work?: WorkStop[];
  /**
   * The driver is resting right now (Sleeper / Off Duty) and has already rested this many minutes.
   * The ETA first finishes the 10h reset (or the 34h restart when Cycle is out), then drives with fresh clocks.
   * 10h+ already done = fresh Drive + Shift; 34h+ = fresh Cycle too.
   */
  restingMin?: number;
  /** Stretches of the route that are slow at rush hour (local time of each stretch). */
  traffic?: TrafficZone[];
}

/** A metro on the route: from fromMile to toMile the truck goes speed × factor during the windows. */
export interface TrafficZone {
  fromMile: number;
  toMile: number;
  label: string;
  /** IANA zone of the metro: rush hour is local time. */
  tz: string;
  /** [start, end) in minutes after local midnight, e.g. [[390, 570], [930, 1140]]. */
  windows: [number, number][];
  /** 0.6 = 60 % of the normal speed. */
  factor: number;
  /** Rush hour only Monday–Friday (default true). */
  weekdaysOnly?: boolean;
}

export interface WorkStop {
  /** Miles from the start where the stop is. */
  atMile: number;
  minutes: number;
  kind: 'pickup' | 'delivery';
  label?: string;
}

export interface Arrival {
  atMile: number;
  arriveMs: number;
  /** null for the final destination */
  departMs: number | null;
  kind: 'pickup' | 'delivery';
  label?: string;
  final: boolean;
}

export type SegmentType = 'drive' | 'stop' | 'work' | 'reset' | 'restart';

export interface Segment {
  type: SegmentType;
  startMs: number;
  endMs: number;
  minutes: number;
  /** Miles driven in this segment (0 for non-driving). */
  miles: number;
  /** Miles already covered from the start when the segment begins. */
  milesFromStart: number;
  /** Miles still to go when the segment begins. */
  milesToGo: number;
  note?: string;
  /** Driving in rush-hour traffic in this metro. */
  traffic?: string;
}

export interface EtaResult {
  /** Extra minutes lost in rush-hour traffic. */
  trafficMin: number;
  etaMs: number;
  speedMph: number;
  totalMin: number;
  drivingMin: number;
  stopMin: number;
  restMin: number;
  segments: Segment[];
  /** true if the current clocks are not enough to reach the point */
  needsRest: boolean;
  needsReset: boolean;
  needsRestart: boolean;
  /** First moment the driver can drive again (end of first reset/restart), if any. */
  resumeAtMs: number | null;
  /** Miles the driver can cover with the current clocks before the first rest. */
  milesBeforeRest: number | null;
  /** On Duty minutes of loading / unloading. */
  workMin: number;
  /** Arrival at every pickup / delivery on the way, and at the destination (last). */
  arrivals: Arrival[];
}
