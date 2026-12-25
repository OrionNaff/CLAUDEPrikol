import { describe, expect, it } from 'vitest';
import { apptTimes, deadlineOf } from '../src/apptTime';
import { formFrom, routeFrom } from '../src/import/fill';
import { pasteAction, LONG_TEXT } from '../src/import/paste';
import { kindOf, MAX_BYTES, MAX_PAGES } from '../src/import/read';
import { parseRateCon } from '../src/import/rateCon';
import { verdictOf } from '../src/ResultView';
import { DOCS } from './fixtures/rateCons';

const NOW = Date.UTC(2026, 11, 20, 18);
const clip = (text: string, files: File[] = []) => ({ files, getData: (t: string) => (t === 'text/plain' ? text : '') });
const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])], 'shot.png', { type: 'image/png' });

describe('paste rules', () => {
  it('plain text pasted into a field stays in the field', () => {
    expect(pasteAction(clip(DOCS[0].text), true).kind).toBe('none');
  });
  it('a picture or file opens the import even from a field', () => {
    expect(pasteAction(clip('', [png]), true)).toMatchObject({ kind: 'files' });
    expect(pasteAction(clip('', [png]), false)).toMatchObject({ kind: 'files' });
  });
  it('long text outside a field opens the import; short text does nothing', () => {
    expect(pasteAction(clip(DOCS[0].text), false).kind).toBe('text');
    expect(pasteAction(clip('Dallas, TX'), false).kind).toBe('none');
    expect(pasteAction(clip('x'.repeat(LONG_TEXT - 1)), false).kind).toBe('none');
  });
});

describe('file kinds and limits', () => {
  const b = (...x: number[]) => new Uint8Array(x);
  it('by the first bytes, not the name', () => {
    expect(kindOf(b(0x25, 0x50, 0x44, 0x46, 0x2d), 'x.txt')).toBe('pdf');
    expect(kindOf(b(0x89, 0x50, 0x4e, 0x47), 'scan.pdf')).toBe('image');
    expect(kindOf(b(0xff, 0xd8, 0xff, 0xe0), 'p')).toBe('image');
    expect(kindOf(b(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50), 'p.webp')).toBe('image');
    expect(kindOf(b(0x50, 0x4b, 3, 4), 'rc.docx')).toBe('docx');
    expect(kindOf(b(0xd0, 0xcf, 0x11, 0xe0), 'rc.doc')).toBe('doc');
    expect(kindOf(new TextEncoder().encode('Load # 1234\nPickup'), 'rc')).toBe('text');
    expect(kindOf(b(0, 1, 2, 3, 0, 0, 7), 'blob.bin')).toBe('unknown');
  });
  it('limits are 20 MB and 10 pages', () => {
    expect(MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_PAGES).toBe(10);
  });
});

describe('filling the route', () => {
  const multi = () => formFrom(parseRateCon(DOCS.find((d) => d.id === 'multi')!.text, NOW));
  let n = 0;
  const id = () => `s${++n}`;
  it('2 pickups + 2 deliveries in document order; the truck location is not part of it', () => {
    const { stops, load } = routeFrom(multi(), id, NOW);
    expect(stops.map((s) => s.kind)).toEqual(['pickup', 'pickup', 'delivery', 'delivery']);
    expect(stops[0].draft!.text).toBe('88 Riverside Dr, Memphis, TN 38103');
    expect(stops.every((s) => s.place === null)).toBe(true); // addresses go through the strict check first
    expect(stops[3].dwellMin).toBe(0);
    expect(load).toMatchObject({ number: '600712', rate: '$3,100.00' });
  });
  it('a pickup marked "already picked up" is left out', () => {
    const f = multi();
    f.stops[0].picked = true;
    const { stops } = routeFrom(f, id, NOW);
    expect(stops.map((s) => s.draft!.text)[0]).toBe('1500 Commerce Rd, Little Rock, AR 72202');
    expect(stops).toHaveLength(3);
  });
  it('an edited time is read again; a deleted one gives no deadline (never invented)', () => {
    const f = multi();
    f.stops[3].when = { ...f.stops[3].when, value: '12/28/2026 18:00-22:00' };
    f.stops[2].when = { ...f.stops[2].when, value: '' };
    const { stops } = routeFrom(f, id, NOW);
    expect(stops[3].info!.appt!.to).toEqual({ h: 22, mi: 0 });
    expect(stops[2].info!.appt).toBeUndefined();
  });
  it('broker miles are kept apart from our miles', () => {
    const f = formFrom(parseRateCon(DOCS[0].text, NOW));
    expect(routeFrom(f, id, NOW).load.brokerMiles).toBe(781);
  });
});

describe('appointment times: local time of the stop', () => {
  const at = (text: string, lat: number, lon: number) => ({ text, lat, lon });
  it('a time without a zone is local time of that stop (Atlanta = Eastern)', () => {
    const appt = parseRateCon(DOCS[0].text, NOW).stops[1].appt!;
    const t = apptTimes(appt, at('2250 Fulton Industrial Blvd SW, Atlanta, GA 30336', 33.75, -84.55));
    expect(t.tz).toBe('America/New_York');
    expect(new Date(t.fromMs!).toISOString()).toBe('2026-12-23T15:00:00.000Z'); // 10:00 EST
  });
  it('another zone: Phoenix (no daylight saving) and Los Angeles', () => {
    const rc = parseRateCon(DOCS.find((d) => d.id === 'columns')!.text, NOW);
    const p = apptTimes(rc.stops[0].appt!, at('900 E Buckeye Rd, Phoenix, AZ 85034', 33.43, -112.06));
    expect(p.tz).toBe('America/Phoenix');
    expect(new Date(p.fromMs!).toISOString()).toBe('2026-12-29T13:00:00.000Z'); // 06:00 MST
    const la = apptTimes(rc.stops[1].appt!, at('Los Angeles, CA 90023', 34.02, -118.2));
    expect(new Date(la.toMs!).toISOString()).toBe('2026-12-30T17:00:00.000Z'); // window end 09:00 PST
  });
  it('daylight saving: the same 08:00 is a different UTC hour in July and in January', () => {
    const base = { from: { h: 8, mi: 0 }, to: null, fcfs: false, text: '' };
    const w = at('Chicago, IL', 41.88, -87.63);
    const jul = apptTimes({ ...base, date: { y: 2026, mo: 7, d: 10 } }, w).fromMs!;
    const jan = apptTimes({ ...base, date: { y: 2027, mo: 1, d: 10 } }, w).fromMs!;
    expect(new Date(jul).getUTCHours()).toBe(13); // CDT
    expect(new Date(jan).getUTCHours()).toBe(14); // CST
  });
  it('the deadline is the window end; on time vs late', () => {
    const appt = parseRateCon(DOCS[0].text, NOW).stops[0].appt!; // 08:00 - 14:00 Dallas
    const dl = deadlineOf(appt, at('Dallas, TX 75207', 32.78, -96.82))!;
    expect(new Date(dl).toISOString()).toBe('2026-12-22T20:00:00.000Z'); // 14:00 CST
    const r = (eta: number) => ({ etaMs: eta, segments: [] } as unknown as Parameters<typeof verdictOf>[0]);
    expect(verdictOf(r(dl - 60_000), false, dl)).toMatchObject({ lateMin: 0, bad: false }); // "on time"
    expect(verdictOf(r(dl + 80 * 60_000), false, dl).lateMin).toBe(80); // "late by 1 h 20 min"
  });
  it('no date in the document: no deadline at all', () => {
    expect(deadlineOf({ date: null, from: { h: 8, mi: 0 }, to: null, fcfs: false, text: '08:00' }, at('Dallas, TX', 32.78, -96.82))).toBeNull();
  });
});
