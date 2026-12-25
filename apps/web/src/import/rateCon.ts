/**
 * Rate confirmation fields from plain text, by ordinary rules: labels, position on the page, and the shapes
 * of dates, times, addresses, ZIP codes and money. No AI, nothing leaves the browser.
 *
 * Nothing is guessed: a field that is not found stays empty; several different answers become a choice;
 * every field keeps how sure the rule is (0..1) and where in the document it was read.
 */
import type { Appt } from '../apptTime';

/** One line of the document. Position (0..1 of the page, top-left origin) is known for PDF and OCR, not for text. */
export interface Line { text: string; page: number; x: number; y: number; w: number; h: number; /** OCR: how sure the reader is of this line, 0..1 */ conf?: number }
export interface Spot { page: number; x: number; y: number; w: number; h: number }
export interface Found<T> { value: T; conf: number; at?: Spot; options?: T[] }

export interface RcStop {
  kind: 'pickup' | 'delivery';
  name?: Found<string>;
  address?: Found<string>;
  /** date and time as written + parsed parts */
  when?: Found<string>;
  appt?: Appt;
  ref?: Found<string>;
  phone?: Found<string>;
  at?: Spot;
}
export interface RateCon {
  load?: Found<string>;
  stops: RcStop[];
  rate?: Found<string>;
  weight?: Found<string>;
  commodity?: Found<string>;
  trailer?: Found<string>;
  brokerMiles?: Found<number>;
  broker?: Found<string>;
  contact?: Found<string>;
  phone?: Found<string>;
  email?: Found<string>;
}

/** Below this the field is marked "Check". */
export const SURE = 0.7;

export const textLines = (text: string): Line[] =>
  text.replace(/\r\n?/g, '\n').split('\n').map((t, i) => ({ text: t, page: 1, x: -1, y: i, w: 0, h: 0 }));

const spot = (l: Line): Spot | undefined => (l.x >= 0 ? { page: l.page, x: l.x, y: l.y, w: l.w, h: l.h } : undefined);

// ---- reading errors of the recognizer: letters inside numbers ----
const LOOK = { O: '0', o: '0', I: '1', l: '1', '|': '1', S: '5' } as Record<string, string>;
/**
 * In a number-like token every letter that looks like a digit is that digit (0/O, 1/I, 5/S).
 * Only when all its letters are such look-alikes: "4S7O1" is a number, "BM7731" or "SR-3390" stay as written.
 */
export function fixDigits(token: string): string {
  const digits = (token.match(/\d/g) ?? []).length;
  const letters = token.match(/[A-Za-z|]/g) ?? [];
  if (!digits || !letters.length || letters.some((c) => !(c in LOOK))) return token;
  return [...token].map((c) => LOOK[c] ?? c).join('');
}
/** Same for every number-like token of a line (dates, times, ZIP codes, money, phones). */
const numLine = (s: string) => s.replace(/[A-Za-z0-9|$.,:/-]+/g, (tok) => (/\d/.test(tok) ? fixDigits(tok) : tok));

// ---- shapes ----
const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';
const CITY_LINE = new RegExp(`([A-Za-z][A-Za-z .'-]{1,40}),?\\s+(${STATES})\\.?,?\\s+(\\d{5})(?:-\\d{4})?\\b`);
/** First three ZIP digits -> state (USPS ranges), for a city line whose state letters were misread. */
const ZIP3: [number, number, string][] = [
  [10, 27, 'MA'], [28, 29, 'RI'], [30, 38, 'NH'], [39, 49, 'ME'], [50, 59, 'VT'], [60, 69, 'CT'], [70, 89, 'NJ'], [100, 149, 'NY'],
  [150, 196, 'PA'], [197, 199, 'DE'], [200, 205, 'DC'], [206, 219, 'MD'], [220, 246, 'VA'], [247, 268, 'WV'], [270, 289, 'NC'],
  [290, 299, 'SC'], [300, 319, 'GA'], [320, 349, 'FL'], [350, 369, 'AL'], [370, 385, 'TN'], [386, 397, 'MS'], [398, 399, 'GA'],
  [400, 427, 'KY'], [430, 458, 'OH'], [460, 479, 'IN'], [480, 499, 'MI'], [500, 528, 'IA'], [530, 549, 'WI'], [550, 567, 'MN'],
  [570, 577, 'SD'], [580, 588, 'ND'], [590, 599, 'MT'], [600, 629, 'IL'], [630, 658, 'MO'], [660, 679, 'KS'], [680, 693, 'NE'],
  [700, 714, 'LA'], [716, 729, 'AR'], [730, 732, 'OK'], [733, 733, 'TX'], [734, 749, 'OK'], [750, 799, 'TX'], [800, 816, 'CO'],
  [820, 831, 'WY'], [832, 838, 'ID'], [840, 847, 'UT'], [850, 865, 'AZ'], [870, 884, 'NM'], [885, 885, 'TX'], [889, 898, 'NV'],
  [900, 961, 'CA'], [967, 968, 'HI'], [970, 979, 'OR'], [980, 994, 'WA'], [995, 999, 'AK'],
];
export const zipState = (zip: string): string | null => {
  const n = +zip.slice(0, 3);
  return ZIP3.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
};
/** "Denver, 0 80216": a city, a few misread characters, then a ZIP. */
const CITY_LOOSE = /^\s*([A-Za-z][A-Za-z .'-]{1,40}?),?\s+(?:\S{1,3}\s+)?(\d{5})(?:-\d{4})?\s*$/;
const STREET = /\b\d{1,6}[A-Z]?(?:-\d+)?\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.' -]{2,60}?\b(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|hwy|highway|pkwy|parkway|ct|court|pl|place|cir|circle|trl|trail|pike|loop|fwy|freeway|expy|row|ter|terrace|sq|plaza|run|crossing|xing)\b\.?(?:\s+(?:NE|NW|SE|SW|N|S|E|W)\b\.?)?(?:\s+\d{1,5}\b)?(?:\s+(?:suite|ste|unit|bldg|dock|#)\s*[A-Z0-9-]+)?/i;
const PHONE = /(?:\+?1[-.\s]?)?\(?\b(\d{3})\)?[-.\s]?(\d{3})[-.\s](\d{4})\b(?:\s*(?:x|ext\.?)\s*\d{1,5})?/i;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const MONEY = /\$\s*([\d,]+(?:\.\d{2})?)|\b(?:USD|US\$)\s*([\d,]+(?:\.\d{2})?)|\b([\d]{1,3}(?:,\d{3})+(?:\.\d{2})?|\d{3,6}\.\d{2})\b/;
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Section headers. Their own lines start a stop; other headers end it (so broker / billing addresses are never stops). */
const PICK_HEAD = /^\s*(?:stop\s*#?\s*\d+\s*[:\-–]?\s*)?(?:pick[\s-]?up|pu|shipper|origin|load(?:ing)?\s+at|pickup\s+location)\s*(?:#?\s*\d{1,2})?\s*(?:[:\-–]|information|info|details|location|$|\s)/i;
const DROP_HEAD = /^\s*(?:stop\s*#?\s*\d+\s*[:\-–]?\s*)?(?:deliver(?:y|ies)?|drop(?:\s*off)?|del|consignee|receiver|destination|unload(?:ing)?\s+at|delivery\s+location|so)\s*(?:#?\s*\d{1,2})?\s*(?:[:\-–]|information|info|details|location|$|\s)/i;
const STOP_N = /^\s*stop\s*#?\s*(\d+)\b/i;
const END_HEAD = /^\s*(?:broker|carrier|bill(?:ing)?\s*to|remit(?:\s*to)?|payment|pay\s*to|invoice|invoicing|factoring|mail\s+invoices|customer|terms(?:\s+and\s+conditions)?|notes|special\s+instructions|instructions|charges|rates?\b|total|load\s+(?:info|information|details)|equipment|commodity|accessorials?|driver\s+info|dispatch(?:er)?\b|signature|accepted\s+by)\b/i;
const NOT_PAY = /detention|lumper|layover|tonu|truck\s*order\s*not\s*used|late\s*fee|penalt|fine\b|fuel\s*(?:surcharge|sc)|\bfsc\b|per\s*(?:hour|hr|day|mile)|\/\s*(?:hr|hour|day|mi)|accessorial|stop\s*off|extra\s*stop|driver\s*assist|reefer\s*fuel|deadhead/i;

const LOAD_LABELS: [RegExp, number][] = [
  [/\b(?:load|load\s*id)\s*(?:#|no\.?|number|num)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.95],
  [/\bload\s*id\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.95],
  [/\b(?:order|order\s*id)\s*(?:#|no\.?|number)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.9],
  [/\b(?:shipment|shipment\s*id)\s*(?:#|no\.?|number)?\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.85],
  [/\b(?:confirmation|conf\.?|rate\s*confirmation|load\s*confirmation)\s*(?:#|no\.?|number)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.85],
  [/\b(?:trip|tender)\s*(?:#|no\.?|number)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.8],
  [/\bpro\s*(?:#|no\.?|number)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.75],
  [/\b(?:reference|ref)\s*(?:#|no\.?|number)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.65],
  [/^\s*(?:load|order)\s*[:#]\s*([A-Z0-9][A-Z0-9-]{2,19})\b/i, 0.9],
];
/** Numbers that are not load numbers when written next to them. */
const NOT_LOAD = /\b(?:mc|dot|usdot|ein|fein|scac|phone|tel|fax|cell|zip|po\s*box|pu\s*#|del\s*#|bol|bill\s*of\s*lading|seal|trailer\s*#|truck\s*#)\s*[#:]?\s*$/i;

function clean(s: string) { return s.replace(/\s+/g, ' ').replace(/^[\s:;,.#-]+|[\s:;,|-]+$/g, '').trim(); }

/** A value written right after a label on the same line ("Weight: 42,000 lbs"). */
function after(line: string, label: RegExp): string | null {
  const m = label.exec(line);
  if (!m) return null;
  const v = clean(line.slice(m.index + m[0].length));
  return v || null;
}

// ---- dates and times ----
export interface DT { date: { y: number | null; mo: number; d: number } | null; from: { h: number; mi: number } | null; to: { h: number; mi: number } | null; fcfs: boolean; appt: boolean }

function parseDate(s: string): { y: number | null; mo: number; d: number } | null {
  let m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(s);
  if (m) return { y: +m[1], mo: +m[2], d: +m[3] };
  m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(s);
  if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return { y: m[3].length === 2 ? 2000 + +m[3] : +m[3], mo: +m[1], d: +m[2] };
  m = /(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(s);
  if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return { y: null, mo: +m[1], d: +m[2] };
  m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b,?(?:\s+(\d{4}))?/i.exec(s);
  if (m && +m[2] <= 31) return { y: m[3] ? +m[3] : null, mo: MONTHS[m[1].toLowerCase()], d: +m[2] };
  m = /\b(\d{1,2})[\s-](jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s,-]+(\d{4}|\d{2})?/i.exec(s);
  if (m && +m[1] <= 31) return { y: m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null, mo: MONTHS[m[2].toLowerCase()], d: +m[1] };
  return null;
}

function hm(h: string, mi: string | undefined, ap: string | undefined): { h: number; mi: number } | null {
  let hh = +h; const mm = mi ? +mi : 0;
  if (ap) { const pm = /p/i.test(ap); if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
  return hh <= 23 && mm <= 59 ? { h: hh, mi: mm } : null;
}

/** Times on a line: "08:00", "8:00 AM", "0800-1600", "8am - 4pm", "by 14:00". */
export function parseTimes(s: string): { from: { h: number; mi: number } | null; to: { h: number; mi: number } | null } {
  // dates out of the way, so a year is never read as a time
  const t = s.replace(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})|\d{4}-\d{1,2}-\d{1,2}/g, ' ')
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?\b,?(?:\s+\d{4})?/gi, ' ')
    .replace(/\b\d{1,2}[\s-](?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s,-]+(?:\d{4}|\d{2})?/gi, ' ')
    .replace(/(?:^|[^\d/])\d{1,2}\/\d{1,2}(?![\d/:])/g, ' ');
  const re = /\b(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?|\b(\d{1,2})\s*([ap]\.?m\.?)|\b([01]\d|2[0-3])([0-5]\d)\s*(?:hrs?|h\b)?(?=\s*(?:-|–|to|$|\s))/gi;
  const found: { h: number; mi: number }[] = [];
  for (let m; (m = re.exec(t));) {
    const v = m[1] !== undefined ? hm(m[1], m[2], m[3]) : m[4] !== undefined ? hm(m[4], undefined, m[5]) : hm(m[6], m[7], undefined);
    if (v) found.push(v);
    if (found.length === 2) break;
  }
  // "8:00 - 4:00 PM": the second carries the PM, the first is before it
  return { from: found[0] ?? null, to: found[1] ?? null };
}

export function parseWhen(s: string): DT {
  const fcfs = /\bfcfs\b|first[\s-]come|open\s*(?:hours|dock)|walk[\s-]?in/i.test(s);
  const appt = /\bappt\b|appointment|\bby\b|\bmust\b/i.test(s);
  const { from, to } = parseTimes(s);
  return { date: parseDate(s), from, to, fcfs, appt };
}

/** A year for "12/26" with no year: the one that puts the date closest to now. */
function withYear(d: { y: number | null; mo: number; d: number }, now: number): { y: number; mo: number; d: number } {
  if (d.y) return { y: d.y, mo: d.mo, d: d.d };
  const y0 = new Date(now).getUTCFullYear();
  const best = [y0 - 1, y0, y0 + 1].map((y) => ({ y, dist: Math.abs(Date.UTC(y, d.mo - 1, d.d) - now) })).sort((a, b) => a.dist - b.dist)[0];
  return { y: best.y, mo: d.mo, d: d.d };
}

// ---- two columns side by side (Pickup | Delivery) ----
/** Splits lines into left / right when the pickup and delivery headers sit on one row. */
function splitColumns(lines: Line[]): Line[] {
  const out: Line[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // plain text: "Shipper:            Consignee:" with a tab or a wide gap
    const parts = l.text.split(/\t+| {3,}/).map((x) => x.trim());
    if (parts.length === 2 && PICK_HEAD.test(parts[0]) && DROP_HEAD.test(parts[1])) {
      const left: Line[] = [], right: Line[] = [];
      let j = i;
      for (; j < lines.length; j++) {
        const p = lines[j].text.split(/\t+| {3,}/).map((x) => x.trim());
        if (j > i && (!lines[j].text.trim() || (p.length === 1 && END_HEAD.test(p[0])))) break;
        left.push({ ...lines[j], text: p[0] ?? '' });
        right.push({ ...lines[j], text: p.slice(1).join(' ') });
      }
      out.push(...left, { ...l, text: '' }, ...right);
      i = j - 1;
      continue;
    }
    out.push(l);
  }
  if (out.every((l) => l.x < 0) || out.length !== lines.length) return out;
  // positioned text (PDF, OCR): headers on one row -> everything below, until a full-width line, goes by x
  const res: Line[] = [];
  const done = new Set<Line>();
  for (const l of out) {
    if (done.has(l)) continue;
    const mate = out.find((o) => o !== l && o.page === l.page && Math.abs(o.y - l.y) < Math.max(l.h, 0.01) && o.x > l.x + 0.2 && DROP_HEAD.test(o.text));
    if (l.x >= 0 && PICK_HEAD.test(l.text) && mate) {
      const split = (l.x + l.w + mate.x) / 2;
      const block = out.filter((o) => o.page === l.page && o.y >= l.y - 0.002 && !done.has(o));
      const stopAt = block.find((o) => o.y > l.y + 0.005 && END_HEAD.test(o.text) && o.x < split)?.y ?? Infinity;
      const inBlock = block.filter((o) => o.y < stopAt);
      inBlock.forEach((o) => done.add(o));
      res.push(...inBlock.filter((o) => o.x < split).sort((a, b) => a.y - b.y || a.x - b.x), ...inBlock.filter((o) => o.x >= split).sort((a, b) => a.y - b.y || a.x - b.x));
      continue;
    }
    done.add(l);
    res.push(l);
  }
  return res;
}

/** PDF / OCR words on one visual row become one line, left to right; a wide gap is kept as 3 spaces (a column edge). */
export function joinRows(words: Line[]): Line[] {
  const sorted = [...words].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const rows: Line[][] = [];
  for (const w of sorted) {
    // same row: vertical centres close; rows are then sorted left to right
    const row = rows.find((r) => r[0].page === w.page && Math.abs((r[0].y + r[0].h / 2) - (w.y + w.h / 2)) < Math.max(r[0].h, w.h) * 0.5);
    if (row) row.push(w); else rows.push([w]);
  }
  return rows.map((r) => {
    r.sort((a, b) => a.x - b.x);
    let text = '';
    r.forEach((w, i) => {
      if (i) {
        const prev = r[i - 1];
        const gap = w.x - (prev.x + prev.w);
        const charW = prev.w / Math.max(1, prev.text.length);
        text += gap > charW * 2.5 ? '   ' : gap > charW * 0.25 || !/\s$/.test(prev.text) ? ' ' : '';
      }
      text += w.text;
    });
    const conf = r.some((w) => w.conf !== undefined) ? Math.min(...r.map((w) => w.conf ?? 1)) : undefined;
    return {
      text: text.replace(/ {4,}/g, '   '), page: r[0].page, x: r[0].x, y: Math.min(...r.map((w) => w.y)),
      w: Math.max(...r.map((w) => w.x + w.w)) - r[0].x, h: Math.max(...r.map((w) => w.h)), ...(conf !== undefined ? { conf } : {}),
    };
  }).sort((a, b) => a.page - b.page || a.y - b.y);
}

// ---- the stops ----
/** Edit distance up to 2 (enough for one or two misread letters). */
function near(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** A header line the text reader got one letter wrong in ("DELIV RY INFORMATION", "SHIPPFR"). */
function fuzzyKind(t: string): 'pickup' | 'delivery' | null {
  const m = /^\s*([A-Za-z ]{5,12}?)\s*(?:information|info|location|details)?\s*:?\s*$/i.exec(t);
  if (!m) return null;
  const w = m[1].replace(/\s/g, '').toUpperCase();
  if (['PICKUP', 'SHIPPER'].some((x) => near(w, x) <= 1)) return 'pickup';
  if (['DELIVERY', 'CONSIGNEE', 'RECEIVER'].some((x) => near(w, x) <= 1)) return 'delivery';
  return null;
}

function stopKind(text: string): 'pickup' | 'delivery' | null {
  const t = text.trim();
  if (!t || t.length > 80) return null;
  const m = PICK_HEAD.exec(t) ?? DROP_HEAD.exec(t);
  if (!m) return fuzzyKind(t);
  // "Pickup Date: ...", "Deliver 2026-12-28 13:00", "PU# 5510": a detail line, not a new stop
  const rest = t.slice(m[0].length);
  if (/^\s*(?:date|time|appt|appointment|hours|window|#|no\.|number|ref)/i.test(rest) || parseDate(rest) || /\d{1,2}:\d{2}/.test(rest)) return null;
  return PICK_HEAD.test(t) ? 'pickup' : 'delivery';
}

function readStop(kind: 'pickup' | 'delivery', head: Line, body: Line[], now: number): RcStop {
  const st: RcStop = { kind, at: spot(head) };
  const all = [head, ...body];
  // the header line may carry the name: "Shipper: ACME FOODS"
  const headVal = clean(head.text.replace(PICK_HEAD, '').replace(DROP_HEAD, '').replace(/^\s*(?:name|company)\s*[:-]/i, ''));

  // address: "123 Main St" then "City, ST 12345" (or both on one line)
  for (let i = 0; i < all.length; i++) {
    const n = numLine(all[i].text);
    let city = CITY_LINE.exec(n);
    let cityConf = 1;
    if (!city) {
      // state letters misread: the ZIP tells the state, the user is asked to check
      const loose = CITY_LOOSE.exec(n);
      const st = loose && zipState(loose[2]);
      if (!loose || !st || stopKind(loose[1]) || /\d/.test(loose[1])) continue;
      city = Object.assign([loose[0], loose[1], st, loose[2]], { index: loose.index, input: n }) as unknown as RegExpExecArray;
      cityConf = 0.6;
    }
    const street = STREET.exec(n);
    let addr = '';
    let conf = 0.9;
    if (street && street.index < city.index) addr = `${clean(street[0])}, ${clean(city[1])}, ${city[2]} ${city[3]}`;
    else {
      const prev = i > 0 ? numLine(all[i - 1].text) : '';
      const ps = STREET.exec(prev) ?? (/^\s*\d{1,6}\s+\S+/.test(prev) && !PHONE.test(prev) ? { 0: prev, index: 0 } as unknown as RegExpExecArray : null);
      if (ps) addr = `${clean(ps[0])}, ${clean(city[1])}, ${city[2]} ${city[3]}`;
      else { addr = `${clean(city[1])}, ${city[2]} ${city[3]}`; conf = 0.6; } // only the city: the user checks
    }
    st.address = { value: addr.replace(/\s+,/g, ','), conf: Math.min(conf, cityConf), at: spot(all[i]) };
    break;
  }

  // name: labelled, or the first line that is not an address / date / phone / label
  const named = all.map((l) => after(l.text, /^\s*(?:name|company|facility|location\s*name|shipper\s*name|consignee\s*name|receiver\s*name)\s*[:-]/i)).find(Boolean);
  const plain = [headVal, ...body.map((l) => l.text)].map(clean).find((t) => t && t.length >= 3 && !/^\d/.test(t) && !CITY_LINE.test(numLine(t)) && !PHONE.test(t) && !parseDate(t) && !/[:#]/.test(t.slice(0, 18)) && /[A-Za-z]{3}/.test(t) && !stopKind(t));
  if (named) st.name = { value: named, conf: 0.9, at: spot(all.find((l) => l.text.includes(named))!) };
  else if (plain) st.name = { value: plain, conf: 0.6, at: spot(all.find((l) => clean(l.text).includes(plain)) ?? head) };

  // date / time / FCFS: labelled lines first, then any line with a date
  const timeLines = all.filter((l) => /\b(?:date|time|appt|appointment|window|hours|fcfs|eta|ready|pick\s*up\s*(?:date|time)|deliver(?:y)?\s*(?:date|time)|scheduled|open)\b/i.test(l.text) || parseDate(numLine(l.text)));
  if (timeLines.length) {
    const text = clean(timeLines.map((l) => l.text).join(' '));
    const dt = parseWhen(numLine(text));
    if (dt.date || dt.from || dt.fcfs) {
      const date = dt.date ? withYear(dt.date, now) : null;
      st.appt = { date, from: dt.from, to: dt.to, fcfs: dt.fcfs, text };
      // a window whose end was not read ("10:00-12 00") would give a too early deadline: ask to check
      const brokenWindow = !!dt.from && !dt.to && /\d\s*-\s*\d/.test(text.replace(/\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}/g, ''));
      st.when = { value: text, conf: brokenWindow ? 0.5 : date && (dt.from || dt.fcfs) ? 0.85 : 0.55, at: spot(timeLines[0]) };
    }
  }

  // PU / DEL / reference number
  for (const l of all) {
    const m = /\b(?:pu|pick[\s-]?up|del|delivery|ref(?:erence)?|po|appt|confirmation)\s*(?:#|no\.?|number)\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{2,24})\b/i.exec(numLine(l.text));
    if (m) { st.ref = { value: m[1], conf: 0.8, at: spot(l) }; break; }
  }
  for (const l of all) {
    const m = PHONE.exec(numLine(l.text));
    if (m) { st.phone = { value: m[0].trim(), conf: 0.85, at: spot(l) }; break; }
  }
  return st;
}

// ---- the whole document ----
export function parseRateCon(input: Line[] | string, now = Date.now()): RateCon {
  const raw = typeof input === 'string' ? textLines(input) : input;
  const lines = splitColumns(raw.map((l) => ({ ...l, text: l.text.normalize('NFKC').replace(/\u00a0/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[ \t]+$/g, '') })));
  const out: RateCon = { stops: [] };

  // stops: a header line starts one; the next header (any kind) ends it
  type Sec = { kind: 'pickup' | 'delivery'; head: Line; body: Line[] };
  const secs: Sec[] = [];
  let cur: Sec | null = null;
  let stopNKind: 'pickup' | 'delivery' | null = null;
  for (const l of lines) {
    const t = l.text.trim();
    const n = STOP_N.exec(t);
    let kind = stopKind(t);
    if (n && !kind) {
      // "Stop 2" with the kind on its own line below: decided by the next lines
      stopNKind = null;
      cur = { kind: 'delivery', head: l, body: [] };
      secs.push(cur);
      (cur as Sec & { open?: boolean }).open = true;
      continue;
    }
    if (cur && (cur as Sec & { open?: boolean }).open && kind && cur.body.length < 2) {
      cur.kind = kind; (cur as Sec & { open?: boolean }).open = false; continue;
    }
    if (kind) { cur = { kind, head: l, body: [] }; secs.push(cur); continue; }
    if (cur && END_HEAD.test(t) && !/^\s*(?:dock|appt|appointment|date|time|hours)/i.test(t)) { cur = null; continue; }
    if (cur && cur.body.length < 14) cur.body.push(l);
  }
  void stopNKind;
  for (const s of secs) {
    const st = readStop(s.kind, s.head, s.body.filter((l) => l.text.trim()), now);
    if (st.address || st.appt || (st.name && st.name.conf >= SURE)) out.stops.push(st);
  }

  // load number: by label strength; values that are really MC / DOT / phone / ZIP never count
  const loads: Found<string>[] = [];
  for (const l of lines) {
    const t = numLine(l.text);
    for (const [re, conf] of LOAD_LABELS) {
      const m = re.exec(t);
      if (!m) continue;
      const v = m[1].toUpperCase();
      const before = t.slice(0, m.index);
      if (!/\d/.test(v) || NOT_LOAD.test(before) || PHONE.test(v) || /^\d{5}$/.test(v) && new RegExp(`\\b(${STATES})\\s+${v}`).test(t)) continue;
      loads.push({ value: v, conf, at: spot(l) });
      break;
    }
  }
  if (loads.length) {
    loads.sort((a, b) => b.conf - a.conf);
    const vals = [...new Set(loads.map((x) => x.value))];
    out.load = { ...loads[0], options: vals.length > 1 ? vals : undefined, conf: vals.length > 1 ? Math.min(loads[0].conf, 0.65) : loads[0].conf };
  }

  // rate: a total wins; line haul alone is less sure; detention, lumper, fuel ... never
  const pays: Found<string>[] = [];
  for (const l of lines) {
    const t = numLine(l.text);
    if (NOT_PAY.test(t) && !/\btotal\b/i.test(t)) continue;
    const label = /\b(total\s*(?:carrier\s*)?(?:pay|rate|amount|charges|cost|due)?|agreed\s*(?:rate|amount)|carrier\s*(?:pay|rate)|flat\s*rate|all[\s-]in|line\s*haul|linehaul|rate|amount)\b/i.exec(t);
    if (!label) continue;
    const m = MONEY.exec(t.slice(label.index));
    if (!m) continue;
    const v = (m[1] ?? m[2] ?? m[3]).replace(/,/g, '');
    if (!(+v >= 50 && +v <= 100000)) continue;
    const isTotal = /total|agreed|all[\s-]in|flat/i.test(label[1]);
    if (NOT_PAY.test(t) && isTotal && /detention|lumper|layover|fuel/i.test(t.slice(0, label.index))) continue;
    pays.push({ value: `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: v.includes('.') ? 2 : 0 })}`, conf: isTotal ? 0.9 : 0.7, at: spot(l) });
  }
  if (pays.length) {
    pays.sort((a, b) => b.conf - a.conf);
    const top = pays.filter((p) => p.conf === pays[0].conf);
    const vals = [...new Set(top.map((p) => p.value))];
    out.rate = { ...top[top.length - 1], options: vals.length > 1 ? vals : undefined, conf: vals.length > 1 ? 0.6 : top[0].conf };
  }

  for (const l of lines) {
    const t = numLine(l.text);
    if (!out.weight) {
      const m = /\b(?:weight|wt|gross\s*weight)\b\.?\s*[:\-]?\s*([\d,]{3,7})\s*(lbs?|pounds|#|kg)?/i.exec(t) ?? /\b([\d,]{4,7})\s*(lbs|pounds)\b/i.exec(t);
      if (m) out.weight = { value: `${m[1]} ${m[2] ? m[2].replace(/^#$/, 'lbs') : 'lbs'}`, conf: 0.85, at: spot(l) };
    }
    if (!out.commodity) {
      const v = after(l.text, /\b(?:commodity|description|product|freight\s*description|contents)\s*[:\-]/i);
      if (v) out.commodity = { value: v.split(/\s{2,}|\t/)[0], conf: 0.8, at: spot(l) };
    }
    if (!out.trailer) {
      const v = after(l.text, /\b(?:equipment(?:\s*type)?|trailer\s*type|trailer|mode)\s*[:\-]/i);
      const k = /\b(dry\s*van|reefer|refrigerated|flat\s*bed|flatbed|step\s*deck|conestoga|power\s*only|box\s*truck|hot\s*shot)\b(?:\s*\d{2}'?)?|\b(53|48)\s*'?\s*(?:ft|foot)?\s*(van|reefer|flatbed)\b/i.exec(l.text);
      if (v) out.trailer = { value: v.split(/\s{2,}|\t/)[0], conf: 0.85, at: spot(l) };
      else if (k) out.trailer = { value: clean(k[0]), conf: 0.6, at: spot(l) };
    }
    if (!out.brokerMiles) {
      const m = /\b(?:total\s*|loaded\s*|trip\s*)?(?:miles|mileage)\b\s*[:\-]?\s*([\d,]{1,6})\b/i.exec(t);
      if (m && !/deadhead|empty|dh\b/i.test(t) && +m[1].replace(/,/g, '') > 0) out.brokerMiles = { value: +m[1].replace(/,/g, ''), conf: 0.8, at: spot(l) };
    }
    if (!out.email) { const m = EMAIL.exec(l.text); if (m) out.email = { value: m[0], conf: 0.9, at: spot(l) }; }
    if (!out.contact) {
      const v = after(l.text, /\b(?:contact|dispatcher|agent|broker\s*rep|rep|carrier\s*rep|account\s*manager|booked\s*by)\s*(?:name)?\s*[:\-]/i);
      if (v) out.contact = { value: v.replace(PHONE, '').replace(EMAIL, '').replace(/[|,;]+$/, '').trim(), conf: 0.8, at: spot(l) };
    }
  }

  // broker: labelled, else the company name in the letterhead (a line with MC# or the first line)
  const stopLines = new Set(secs.flatMap((s) => [s.head, ...s.body]));
  for (const l of lines) {
    const v = after(l.text, /^\s*(?:broker|broker\s*name|brokerage|customer|shipper\s*of\s*record)\s*[:\-]/i);
    if (v && !/^\d/.test(v)) { out.broker = { value: v.split(/\s{2,}|\t|\bMC\b/i)[0].trim(), conf: 0.85, at: spot(l) }; break; }
  }
  if (!out.broker) {
    const head = lines.slice(0, 8).filter((l) => !stopLines.has(l));
    const firm = head.find((l) => /\b(?:llc|inc\.?|corp|logistics|freight|transport|brokerage|express|solutions|group|co\.)\b/i.test(l.text) && !/carrier/i.test(l.text));
    if (firm) out.broker = { value: clean(firm.text.split(/\s{2,}|\t|\bMC\b/i)[0]), conf: 0.6, at: spot(firm) };
  }
  // the broker's phone: in the letterhead or next to the broker / contact, never a stop's
  for (const l of lines) {
    if (stopLines.has(l)) continue;
    const m = PHONE.exec(numLine(l.text));
    if (m && !/\b(?:carrier|driver|fax)\b/i.test(l.text)) { out.phone = { value: m[0].trim(), conf: 0.75, at: spot(l) }; break; }
  }
  return out;
}

/** Fields read from a line the text reader was unsure of are marked for checking. */
export function lowerForOcr(rc: RateCon, lines: Line[]): RateCon {
  const unsure = lines.filter((l) => l.conf !== undefined && l.conf < 0.75);
  if (!unsure.length) return rc;
  const hit = (at?: Spot) => !!at && unsure.some((l) => l.page === at.page && Math.abs(l.y - at.y) < 1e-6 && Math.abs(l.x - at.x) < 1e-6);
  const fix = <T,>(f?: Found<T>) => { if (f && hit(f.at)) f.conf = Math.min(f.conf, 0.6); };
  for (const k of ['load', 'rate', 'weight', 'commodity', 'trailer', 'brokerMiles', 'broker', 'contact', 'phone', 'email'] as const) fix(rc[k] as Found<unknown> | undefined);
  for (const s of rc.stops) { fix(s.name); fix(s.address); fix(s.when); fix(s.ref); fix(s.phone); }
  return rc;
}
