import { HOS_LIMITS, NORMAL_STOPS, SPEED_PROFILES } from './config';
import type { Arrival, EtaInput, EtaResult, Segment, SegmentType, TrafficZone, WorkStop } from './types';

const fmtCache = new Map<string, Intl.DateTimeFormat>();
/** Local weekday (0 = Sun) and minutes after midnight in an IANA zone. */
function localClock(ms: number, tz: string): { dow: number; min: number } {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/** Is rush hour on in this zone at ms, and how many minutes until that changes. */
function rushState(z: TrafficZone, ms: number): { on: boolean; changeIn: number } {
  const { dow, min } = localClock(ms, z.tz);
  const weekdaysOnly = z.weekdaysOnly ?? true;
  const dayOk = (d: number) => !weekdaysOnly || (d >= 1 && d <= 5);
  if (dayOk(dow)) {
    for (const [a, b] of z.windows) if (min >= a && min < b) return { on: true, changeIn: b - min };
  }
  // minutes to the next window start, looking up to a week ahead
  for (let day = 0; day < 8; day++) {
    if (!dayOk((dow + day) % 7)) continue;
    for (const [a] of [...z.windows].sort((x, y) => x[0] - y[0])) {
      const inMin = day * 1440 + a - min;
      if (inMin > 0) return { on: false, changeIn: inMin };
    }
  }
  return { on: false, changeIn: Infinity };
}

const EPS = 1e-6;
const MIN = 60_000;

/**
 * Pure HOS-aware ETA simulation.
 * Rules: Drive 11h, Shift 14h (wall-clock, keeps running during stops),
 * Cycle 70h (Driving + On Duty). When any clock hits 0 -> 10h reset
 * (refills Drive + Shift). If Cycle is 0 -> 34h restart (refills all).
 * Normal mode adds an On Duty stop every N driving minutes.
 */
export function computeEta(input: EtaInput): EtaResult {
  const { startMs, milesRemaining, mode } = input;
  const speed = input.speedMph ?? SPEED_PROFILES[mode];
  if (!Number.isFinite(startMs)) throw new Error('startMs must be finite');
  if (!Number.isFinite(milesRemaining) || milesRemaining < 0) throw new Error('milesRemaining must be >= 0');
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('speedMph must be > 0');

  const stop = { ...NORMAL_STOPS, ...input.stops };
  let drive = Math.max(0, input.clocks.driveMin);
  let shift = Math.max(0, input.clocks.shiftMin);
  let cycle = Math.max(0, input.clocks.cycleMin);

  let t = startMs;
  let milesLeft = milesRemaining;
  let milesDone = 0;
  let sinceStop = 0;
  const segments: Segment[] = [];
  const arrivals: Arrival[] = [];
  // Work stops strictly before the destination, in route order.
  const work: WorkStop[] = (input.work ?? [])
    .filter((w) => Number.isFinite(w.atMile) && w.atMile >= 0 && w.atMile < milesRemaining - EPS && w.minutes >= 0)
    .sort((a, b) => a.atMile - b.atMile);
  let wi = 0;
  const traffic = (input.traffic ?? []).filter((z) => z.toMile > z.fromMile && z.factor > 0 && z.factor <= 1);
  let trafficMin = 0;

  const push = (type: SegmentType, minutes: number, miles: number, note?: string) => {
    segments.push({
      type, startMs: t, endMs: t + minutes * MIN, minutes, miles,
      milesFromStart: milesDone, milesToGo: milesLeft, note,
    });
    t += minutes * MIN;
  };

  /** Loading / unloading: On Duty, so Shift + Cycle burn, Drive does not. Rest at a shipper counts as a stop. */
  const doWork = (w: WorkStop) => {
    const arriveMs = t;
    if (w.minutes > 0) {
      push('work', w.minutes, 0, w.label ?? w.kind);
      shift = Math.max(0, shift - w.minutes);
      cycle = Math.max(0, cycle - w.minutes);
      if (w.minutes >= stop.durationMin) sinceStop = 0;
    }
    arrivals.push({ atMile: w.atMile, arriveMs, departMs: t, kind: w.kind, label: w.label, final: false });
  };
  // Already resting: finish the reset / restart that is under way.
  if (input.restingMin !== undefined && Number.isFinite(input.restingMin)) {
    const done = Math.max(0, input.restingMin);
    if (done >= HOS_LIMITS.restartMin - EPS) {
      cycle = HOS_LIMITS.cycleMin;
    } else if (cycle <= EPS) {
      push('restart', HOS_LIMITS.restartMin - done, 0, 'Finishing the 34h restart');
      cycle = HOS_LIMITS.cycleMin;
    } else if (done < HOS_LIMITS.resetMin - EPS) {
      push('reset', HOS_LIMITS.resetMin - done, 0, 'Finishing the 10h reset');
    }
    drive = HOS_LIMITS.driveMin;
    shift = HOS_LIMITS.shiftMin;
  }
  while (wi < work.length && work[wi].atMile <= milesDone + EPS) doWork(work[wi++]);

  for (let guard = 0; milesLeft > EPS; guard++) {
    if (guard > 10_000) throw new Error('simulation did not converge');
    const avail = Math.min(drive, shift, cycle);

    if (avail <= EPS) {
      if (cycle <= EPS) {
        push('restart', HOS_LIMITS.restartMin, 0, 'Cycle исчерпан: рестарт 34ч');
        cycle = HOS_LIMITS.cycleMin;
      } else {
        push('reset', HOS_LIMITS.resetMin, 0, drive <= EPS ? 'Drive исчерпан: ресет 10ч' : 'Shift исчерпан: ресет 10ч');
      }
      drive = HOS_LIMITS.driveMin;
      shift = HOS_LIMITS.shiftMin;
      sinceStop = 0;
      continue;
    }

    // Drive to the next work stop or to the destination, whichever comes first.
    const nextWork = wi < work.length ? work[wi] : null;
    const target = nextWork ? Math.min(milesLeft, nextWork.atMile - milesDone) : milesLeft;
    // Rush hour: slower inside a metro while its local rush window is on; split at zone edges and window changes.
    const zone = traffic.find((z) => milesDone >= z.fromMile - EPS && milesDone < z.toMile - EPS);
    let edge = Infinity;
    for (const z of traffic) {
      if (z.fromMile > milesDone + EPS) edge = Math.min(edge, z.fromMile);
      if (z === zone) edge = Math.min(edge, z.toMile);
    }
    const rush = zone ? rushState(zone, t) : null;
    const eff = rush?.on ? speed * zone!.factor : speed;
    const distCap = Math.min(target, edge - milesDone);
    const needCap = (distCap / eff) * 60;
    let chunk = Math.min(avail, needCap, rush ? rush.changeIn : Infinity);
    if (mode === 'normal') chunk = Math.min(chunk, stop.everyDriveMin - sinceStop);

    const hitCap = chunk >= needCap - EPS;
    const miles = hitCap ? distCap : (chunk * eff) / 60;
    const reached = hitCap && distCap >= target - EPS;
    push('drive', chunk, miles);
    if (rush?.on) {
      segments[segments.length - 1].traffic = zone!.label;
      trafficMin += chunk - (miles / speed) * 60;
    }
    milesDone += miles;
    milesLeft = reached && target >= milesLeft - EPS ? 0 : milesLeft - miles;
    drive -= chunk; shift -= chunk; cycle -= chunk; sinceStop += chunk;
    if (milesLeft <= EPS) break;
    if (reached && nextWork) {
      while (wi < work.length && work[wi].atMile <= milesDone + EPS) doWork(work[wi++]);
      continue;
    }

    if (mode === 'normal' && sinceStop >= stop.everyDriveMin - EPS) {
      // Skip the stop if clocks are already out: the reset covers it.
      if (Math.min(drive, shift, cycle) > EPS) {
        push('stop', stop.durationMin, 0, 'Остановка (fuel / туалет / еда), On Duty');
        shift = Math.max(0, shift - stop.durationMin);
        cycle = Math.max(0, cycle - stop.durationMin);
      }
      sinceStop = 0;
    }
  }

  // Splits at metro edges / rush windows are bookkeeping: join neighbouring drive pieces of the same kind.
  for (let i = segments.length - 1; i > 0; i--) {
    const a = segments[i - 1], b = segments[i];
    if (a.type === 'drive' && b.type === 'drive' && a.traffic === b.traffic && Math.abs(a.endMs - b.startMs) < 1) {
      a.endMs = b.endMs; a.minutes += b.minutes; a.miles += b.miles;
      segments.splice(i, 1);
    }
  }

  const sum = (types: SegmentType[]) =>
    segments.filter((s) => types.includes(s.type)).reduce((a, s) => a + s.minutes, 0);
  const firstRest = segments.find((s) => s.type === 'reset' || s.type === 'restart');

  arrivals.push({ atMile: milesRemaining, arriveMs: t, departMs: null, kind: 'delivery', final: true });

  return {
    etaMs: t,
    trafficMin,
    speedMph: speed,
    totalMin: (t - startMs) / MIN,
    drivingMin: sum(['drive']),
    stopMin: sum(['stop']),
    restMin: sum(['reset', 'restart']),
    segments,
    needsRest: !!firstRest,
    needsReset: segments.some((s) => s.type === 'reset'),
    needsRestart: segments.some((s) => s.type === 'restart'),
    resumeAtMs: firstRest ? firstRest.endMs : null,
    milesBeforeRest: firstRest ? firstRest.milesFromStart : null,
    workMin: sum(['work']),
    arrivals,
  };
}
