/**
 * Weather along the route: Open-Meteo hourly forecast at the hour the truck passes each point
 * (free, no key) + active National Weather Service alerts (US only, free, no key).
 */

export type WxKind = 'snow' | 'ice' | 'storm' | 'fog' | 'wind' | 'rain' | 'ok';

export interface WxPoint {
  lat: number;
  lon: number;
  mile: number;
  atMs: number;
  tempF: number;
  windMph: number;
  code: number;
  kind: WxKind;
  /** true = may slow the truck down */
  hazard: boolean;
}

export interface WxAlert {
  id: string;
  event: string;
  severity: string;
  area: string;
  endsMs: number | null;
}

/** WMO weather code + wind -> what matters to a truck. */
export function classify(code: number, windMph: number): { kind: WxKind; hazard: boolean } {
  if ([56, 57, 66, 67].includes(code)) return { kind: 'ice', hazard: true };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { kind: 'snow', hazard: true };
  if (code >= 95) return { kind: 'storm', hazard: true };
  if (windMph >= 35) return { kind: 'wind', hazard: true };
  if (code === 45 || code === 48) return { kind: 'fog', hazard: true };
  if ([65, 82].includes(code)) return { kind: 'rain', hazard: true };
  if ((code >= 51 && code <= 63) || code === 80 || code === 81) return { kind: 'rain', hazard: false };
  return { kind: 'ok', hazard: false };
}

/** Icon names from icons.tsx (no emoji). */
export const WX_ICON: Record<WxKind, 'snow' | 'ice' | 'storm' | 'fog' | 'wind' | 'rain' | 'sun'> = {
  snow: 'snow', ice: 'ice', storm: 'storm', fog: 'fog', wind: 'wind', rain: 'rain', ok: 'sun',
};

export function iconFor(p: WxPoint): 'snow' | 'ice' | 'storm' | 'fog' | 'wind' | 'rain' | 'sun' | 'partly' | 'cloud' {
  if (p.kind !== 'ok') return WX_ICON[p.kind];
  if (p.code === 0 || p.code === 1) return 'sun';
  if (p.code === 2) return 'partly';
  return 'cloud';
}

export async function fetchRouteWeather(
  samples: { lat: number; lon: number; mile: number; atMs: number }[],
  signal?: AbortSignal,
): Promise<WxPoint[]> {
  if (!samples.length) return [];
  const lat = samples.map((s) => s.lat.toFixed(3)).join(',');
  const lon = samples.map((s) => s.lon.toFixed(3)).join(',');
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
    + '&hourly=temperature_2m,weather_code,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph'
    + '&forecast_days=10&timezone=GMT&timeformat=unixtime';
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`weather: ${r.status}`);
  const j = await r.json();
  const arr: any[] = Array.isArray(j) ? j : [j];
  const out: WxPoint[] = [];
  samples.forEach((s, i) => {
    const h = arr[i]?.hourly;
    if (!h?.time?.length) return;
    const target = s.atMs / 1000;
    if (target > h.time[h.time.length - 1] + 3600) return; // beyond the forecast
    let k = 0;
    while (k < h.time.length - 1 && Math.abs(h.time[k + 1] - target) <= Math.abs(h.time[k] - target)) k++;
    const code = h.weather_code[k] ?? 0;
    const windMph = h.wind_speed_10m[k] ?? 0;
    out.push({ ...s, tempF: Math.round(h.temperature_2m[k]), windMph: Math.round(windMph), code, ...classify(code, windMph) });
  });
  return out;
}

const SKIP = /marine|small craft|rip current|surf|beach|coastal|lake shore|gale|hurricane local|air quality|heat advisory|frost advisory|freeze watch/i;

export async function fetchAlerts(points: { lat: number; lon: number }[], signal?: AbortSignal): Promise<WxAlert[]> {
  const seen = new Map<string, WxAlert>();
  await Promise.all(points.map(async (p) => {
    try {
      const r = await fetch(`https://api.weather.gov/alerts/active?point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, {
        signal, headers: { Accept: 'application/geo+json' },
      });
      if (!r.ok) return;
      const j = await r.json();
      for (const f of j.features ?? []) {
        const a = f.properties ?? {};
        if (!a.event || SKIP.test(a.event)) continue;
        if (!['Extreme', 'Severe', 'Moderate'].includes(a.severity)) continue;
        const key = `${a.event}|${a.areaDesc}`;
        if (seen.has(key)) continue;
        seen.set(key, {
          id: a.id ?? key, event: a.event, severity: a.severity,
          area: String(a.areaDesc ?? '').split(';').slice(0, 2).join(', '),
          endsMs: a.ends ? Date.parse(a.ends) : a.expires ? Date.parse(a.expires) : null,
        });
      }
    } catch { /* one point failing is fine */ }
  }));
  const rank: Record<string, number> = { Extreme: 0, Severe: 1, Moderate: 2 };
  return [...seen.values()].sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3));
}
