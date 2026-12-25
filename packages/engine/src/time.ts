export const TZ = 'America/Los_Angeles';

export interface TzOption {
  id: string;
  /** Short label for the switch: Las Vegas, +1, +2, +3 (hours ahead of Las Vegas). */
  label: string;
  iana: string;
  name: string;
}

/** Selectable display zones. IANA ids keep DST correct (all US zones shift together). */
export const TIMEZONES: TzOption[] = [
  { id: 'pt', label: 'Las Vegas', iana: 'America/Los_Angeles', name: 'Pacific' },
  { id: 'mt', label: '+1', iana: 'America/Denver', name: 'Mountain' },
  { id: 'ct', label: '+2', iana: 'America/Chicago', name: 'Central' },
  { id: 'et', label: '+3', iana: 'America/New_York', name: 'Eastern' },
];

/**
 * Hours input -> minutes. Accepts "H:MM" / "HH:MM" and a bare number of hours
 * ("5" = 5:00). Returns null if invalid.
 */
export function parseHHMM(s: string | null | undefined): number | null {
  if (s == null) return null;
  const hm = /^\s*(\d{1,3}):([0-5]\d)\s*$/.exec(s);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const h = /^\s*(\d{1,3})\s*$/.exec(s);
  if (h) return Number(h[1]) * 60;
  return null;
}

export function formatHHMM(min: number): string {
  const total = Math.max(0, Math.round(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

type Kind = 'full' | 'time' | 'day' | 'zone';
const cache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string, kind: Kind, locale: string): Intl.DateTimeFormat {
  const key = `${tz}|${kind}|${locale}`;
  let f = cache.get(key);
  if (!f) {
    const en = locale === 'en-US';
    const opts: Intl.DateTimeFormatOptions =
      kind === 'full'
        ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(en ? { timeZoneName: 'short' } : {}) }
        : kind === 'time'
          ? { hour: 'numeric', minute: '2-digit', ...(en ? { timeZoneName: 'short' } : {}) }
          : kind === 'day'
            ? { weekday: 'short', month: 'short', day: 'numeric' }
            : { hour: 'numeric', timeZoneName: 'short' };
    f = new Intl.DateTimeFormat(kind === 'zone' ? 'en-US' : locale, { timeZone: tz, ...opts });
    cache.set(key, f);
  }
  return f;
}

/** US zone abbreviation ("PST", "CDT") even when the rest is in another language. */
function zoneAbbr(ms: number, tz: string): string {
  return fmt(tz, 'zone', 'en-US').formatToParts(ms).find((p) => p.type === 'timeZoneName')?.value ?? '';
}

function withZone(ms: number, tz: string, kind: 'full' | 'time', locale: string): string {
  const s = fmt(tz, kind, locale).format(ms);
  return locale === 'en-US' ? s : `${s} ${zoneAbbr(ms, tz)}`;
}

/** "Wed, Dec 9, 3:45 PM PST" in the given IANA zone (DST-aware). Other locales keep the US zone abbreviation. */
export const formatInTz = (ms: number, tz: string = TZ, locale = 'en-US') => withZone(ms, tz, 'full', locale);
/** "3:45 PM PST" */
export const formatTimeInTz = (ms: number, tz: string = TZ, locale = 'en-US') => withZone(ms, tz, 'time', locale);
/** "Wed, Dec 9" */
export const formatDayInTz = (ms: number, tz: string = TZ, locale = 'en-US') => fmt(tz, 'day', locale).format(ms);

export const formatPT = (ms: number) => formatInTz(ms, TZ);
export const formatPTTime = (ms: number) => formatTimeInTz(ms, TZ);
export const formatPTDay = (ms: number) => formatDayInTz(ms, TZ);
