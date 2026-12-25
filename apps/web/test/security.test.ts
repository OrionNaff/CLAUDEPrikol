import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanPlace, cleanText, esc, html, trusted } from '../src/safe';
import { cleanStop, MAX_STOPS } from '../src/share';
// @ts-ignore plain JS modules
import censusHandler, { censusLookup, clientKey, makeLimiter, validAddress } from '../../../api/census.mjs';
// @ts-ignore plain JS modules
import { CSP, HTTPS_ONLY, SECURITY_HEADERS } from '../../../security/headers.mjs';

describe('XSS: html template escapes data', () => {
  const evil = '<img src=x onerror=alert(1)>"\'`&';
  it('escapes every interpolated value', () => {
    expect(html`<b>${evil}</b>`.value).toBe('<b>&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&#96;&amp;</b>');
  });
  it('escapes values inside attributes', () => {
    expect(html`<div class="${'" onmouseover="x'}"></div>`.value).not.toContain('" onmouseover');
  });
  it('keeps nested safe pieces and trusted constants, still escaping their data', () => {
    expect(html`<b>${'A'}</b>${html`<br>${evil}`}${trusted('<svg></svg>')}`.value)
      .toBe('<b>A</b><br>&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&#96;&amp;<svg></svg>');
  });
  it('esc handles null/undefined/numbers', () => {
    expect(esc(null)).toBe('');
    expect(esc(5)).toBe('5');
  });
});

describe('untrusted places (share links, storage)', () => {
  it('rejects bad coordinates and non-objects', () => {
    expect(cleanPlace(null)).toBeNull();
    expect(cleanPlace({ lat: 'x', lon: 1 })).toBeNull();
    expect(cleanPlace({ lat: 999, lon: 1 })).toBeNull();
    expect(cleanPlace({ lat: NaN, lon: 1 })).toBeNull();
  });
  it('turns text into short plain text without control / bidi characters', () => {
    const p = cleanPlace({ lat: 36, lon: -115, label: 'a\u202Eb\u0000c'.repeat(100), sub: 5 })!;
    expect(p.label.length).toBeLessThanOrEqual(160);
    expect(p.label).not.toMatch(/[\u0000\u202E]/);
    expect(p.sub).toBe('5');
  });
  it('keeps only known flags', () => {
    expect(cleanPlace({ lat: 1, lon: 2, label: 'x', exact: 'yes', coords: true, extra: 1 })).toEqual({ lat: 1, lon: 2, label: 'x', sub: '', coords: true });
  });
  it('stops: bad ids replaced, dwell clamped, kind whitelisted', () => {
    const s = cleanStop({ id: '<script>', place: { lat: 1, lon: 2, label: 'x' }, kind: 'evil', dwellMin: 1e9 })!;
    expect(s.id).toMatch(/^[a-z0-9]+$/);
    expect(s.kind).toBe('delivery');
    expect(s.dwellMin).toBe(1440);
    expect(cleanStop({ place: { lat: 'bad' } })).toBeNull();
    expect(MAX_STOPS).toBeLessThanOrEqual(20);
  });
  it('cleanText limits length', () => {
    expect(cleanText('x'.repeat(500), 10)).toHaveLength(10);
  });
});

describe('/api/census proxy', () => {
  it('accepts real addresses, refuses everything else', () => {
    expect(validAddress('3750 N 5th St Las Vegas, NV 89032')).toBe('3750 N 5th St Las Vegas, NV 89032');
    expect(validAddress('Las Vegas')).toBeNull(); // no house number
    expect(validAddress('1 <script>alert(1)</script>')).toBeNull();
    expect(validAddress('1 a\nb')).toBe('1 a b');
    expect(validAddress('1 ' + 'a'.repeat(300))).toBeNull();
    expect(validAddress(['1 Main St'])).toBeNull();
    expect(validAddress('1 x?benchmark=evil&format=jsonp')).toBeNull();
  });
  it('always calls the fixed Census host, with the address encoded', async () => {
    let called = '';
    const fake = (async (u: string) => { called = u; return new Response(JSON.stringify({ result: { addressMatches: [] } }), { status: 200 }); }) as unknown as typeof fetch;
    await censusLookup('1 Main St & x=1, Town, TX', fake);
    const u = new URL(called);
    expect(u.origin).toBe('https://geocoding.geo.census.gov');
    expect(u.searchParams.get('address')).toBe('1 Main St & x=1, Town, TX');
    expect(u.searchParams.getAll('benchmark')).toEqual(['Public_AR_Current']);
  });
  it('returns only the needed, checked fields', async () => {
    const fake = (async () => new Response(JSON.stringify({ result: { addressMatches: [
      { matchedAddress: '3750 N 5TH ST, N LAS VEGAS, NV, 89032', coordinates: { x: -115.13, y: 36.22 }, addressComponents: { city: 'N LAS VEGAS', state: 'NV', zip: '89032' }, secret: 'x' },
      { matchedAddress: 'bad', coordinates: { x: 'NaN', y: 999 } },
    ] } }))) as unknown as typeof fetch;
    const r = await censusLookup('3750 N 5th St', fake);
    expect(r).toEqual([{ address: '3750 N 5TH ST, N LAS VEGAS, NV, 89032', city: 'N LAS VEGAS', state: 'NV', zip: '89032', lat: 36.22, lon: -115.13 }]);
  });
  it('rate limiter blocks after the limit and resets after the window', () => {
    const lim = makeLimiter(3, 1000);
    expect([lim('ip', 0), lim('ip', 1), lim('ip', 2), lim('ip', 3)]).toEqual([true, true, true, false]);
    expect(lim('other', 3)).toBe(true);
    expect(lim('ip', 2000)).toBe(true);
  });
  const call = async (method: string, url: string, ip = '10.0.0.1', headers: Record<string, string> = {}) => {
    const res = { statusCode: 0, headers: {} as Record<string, string>, body: '', setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; }, end(b: string) { this.body = b; } };
    await censusHandler({ method, url, headers, socket: { remoteAddress: ip } }, res);
    return res;
  };
  it('handler: refuses calls made by other websites', async () => {
    expect((await call('GET', '/api/census?a=1 Main St', '10.0.0.3', { 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
  });
  it('rate-limit key cannot be spoofed with forwarding headers outside Vercel', () => {
    const req = { headers: { 'x-forwarded-for': '1.2.3.4', 'x-real-ip': '5.6.7.8' }, socket: { remoteAddress: '9.9.9.9' } };
    expect(clientKey(req, false)).toBe('9.9.9.9');
    expect(clientKey(req, true)).toBe('5.6.7.8');
  });
  it('handler: only GET, bad input 400 without details, nosniff', async () => {
    expect((await call('POST', '/api/census?a=1 Main St')).statusCode).toBe(405);
    const r = await call('GET', '/api/census?a=%3Cscript%3E', '10.0.0.2');
    expect(r.statusCode).toBe(400);
    expect(r.body).toBe('{"error":"input"}');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
  it('handler: rate limits one client', async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await call('GET', '/api/census?a=x', '10.9.9.9', { 'x-forwarded-for': `1.1.1.${i}` })).statusCode;
    expect(last).toBe(429);
  });
});

describe('security headers', () => {
  it('CSP: scripts only from this site, no inline / eval, no framing, no plugins', () => {
    const script = CSP.split(';').map((x: string) => x.trim()).find((x: string) => x.startsWith('script-src'));
    // WebAssembly for the on-device document reader is the only addition; never eval or inline scripts
    expect(script).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(CSP.replace("'wasm-unsafe-eval'", '')).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    expect(CSP).toContain("frame-ancestors 'none'");
    expect(CSP).toContain("object-src 'none'");
    expect(CSP).toContain("base-uri 'none'");
  });
  it('vercel.json sends exactly the same headers (+ HSTS without preload)', () => {
    const v = JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8'));
    const all = v.headers.find((h: any) => h.source === '/(.*)').headers as { key: string; value: string }[];
    expect(Object.fromEntries(all.map((h) => [h.key, h.value]))).toEqual({ ...SECURITY_HEADERS, ...HTTPS_ONLY });
    expect(HTTPS_ONLY['Strict-Transport-Security']).not.toContain('preload');
  });
  it('the page itself has no inline script', () => {
    const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(page).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(page).not.toMatch(/\son[a-z]+=/i);
  });
});
