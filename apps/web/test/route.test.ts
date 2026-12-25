import { describe, expect, it, vi } from 'vitest';
import handler, { decodeFlexible, decodePoly6, encodePoly6, planRoute, validRequest } from '../../../api/route.mjs';
import { parseRouteAnswer } from '../src/routing';

const DALLAS: [number, number] = [32.7767, -96.797];
const ATLANTA: [number, number] = [33.749, -84.388];

describe('/api/route input', () => {
  it('takes 2..13 US points and clamps truck values', () => {
    const r = validRequest({ points: [DALLAS, ATLANTA], truck: { heightIn: 999, weightLb: 80000, axles: 5.4, hazmat: 'yes' } })!;
    expect(r.points).toHaveLength(2);
    expect(r.truck.heightIn).toBe(180);
    expect(r.truck.axles).toBe(5);
    expect(r.truck.hazmat).toBe(false);
    expect(r.alternatives).toBe(true);
  });
  it('rejects bad input', () => {
    expect(validRequest(null)).toBeNull();
    expect(validRequest({ points: [DALLAS] })).toBeNull();
    expect(validRequest({ points: Array(14).fill(DALLAS) })).toBeNull();
    expect(validRequest({ points: [DALLAS, [48.85, 2.35]] })).toBeNull(); // Paris
    expect(validRequest({ points: [DALLAS, ['33', '-84']] })).toBeNull();
    expect(validRequest({ points: [DALLAS, [NaN, -84]] })).toBeNull();
  });
  it('no alternatives with stops in between', () => {
    expect(validRequest({ points: [DALLAS, [33, -90], ATLANTA] })!.alternatives).toBe(false);
  });
});

describe('polylines', () => {
  it('round-trips 6-digit polylines', () => {
    const pts: [number, number][] = [[32.776701, -96.797001], [33.1, -95.5], [33.749, -84.388]];
    expect(decodePoly6(encodePoly6(pts))).toEqual(pts);
  });
  it('decodes the HERE flexible polyline example from its spec', () => {
    const pts = decodeFlexible('BFoz5xJ67i1B1B7PzIhaxL7Y');
    expect(pts).toEqual([[50.10228, 8.69821], [50.10201, 8.69567], [50.10063, 8.6915], [50.09878, 8.68752]]);
  });
});

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const fail = () => Promise.resolve(new Response('no', { status: 503 }));
const OSRM_ANSWER = {
  code: 'Ok',
  routes: [{ distance: 1_250_000, geometry: { coordinates: [[-96.797, 32.7767], [-90, 33], [-84.388, 33.749]] }, legs: [{ distance: 1_250_000, steps: [] }] }],
};

describe('route sources', () => {
  const req = validRequest({ points: [DALLAS, ATLANTA] })!;

  it('without keys uses OSRM and says it is a car route', async () => {
    const f = vi.fn((url: string) => (String(url).startsWith('https://router.project-osrm.org/') ? ok(OSRM_ANSWER) : fail()));
    const r = await planRoute(req, { fetchImpl: f as never });
    expect(r.source).toBe('osrm');
    expect(r.truck).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    expect(Math.round(r.routes[0].miles)).toBe(777);
  });

  it('length only: same source and points, no shape, steps or alternatives; the miles equal the full answer', async () => {
    const urls: string[] = [];
    const f = vi.fn((url: string) => { urls.push(String(url)); return ok(OSRM_ANSWER); });
    const light = validRequest({ points: [DALLAS, ATLANTA], detail: 'miles' })!;
    expect(light.detail).toBe('miles');
    expect(light.alternatives).toBe(false);
    const m = await planRoute(light, { fetchImpl: f as never });
    const full = await planRoute(req, { fetchImpl: f as never });
    expect(urls[0]).toContain('overview=false&steps=false&alternatives=false');
    expect(urls[1]).toContain('overview=full');
    expect(m.routes[0]).not.toHaveProperty('poly');
    expect(m.routes.length).toBe(1);
    expect(Math.abs(m.routes[0].miles - full.routes[0].miles)).toBeLessThan(0.1);
    expect(validRequest({ points: [DALLAS, ATLANTA], detail: 'weird' })!.detail).toBe('full');
  });

  it('names the sources that failed before the one that answered', async () => {
    const f = vi.fn((url: string) => (String(url).startsWith('https://router.project-osrm.org/') ? ok(OSRM_ANSWER) : fail()));
    const r = await planRoute(req, { hereKey: 'k', fetchImpl: f as never });
    expect(r.source).toBe('osrm');
    expect(r.failed).toEqual(['here']);
  });

  it('HERE first, with truck values in cm / kg; falls back when it fails', async () => {
    const urls: string[] = [];
    const f = vi.fn((url: string) => { urls.push(String(url)); return String(url).startsWith('https://router.hereapi.com/') ? fail() : ok(OSRM_ANSWER); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await planRoute(req, { hereKey: 'k', fetchImpl: f as never });
    expect(r.source).toBe('osrm');
    const here = new URL(urls[0]);
    expect(here.searchParams.get('transportMode')).toBe('truck');
    expect(here.searchParams.get('vehicle[height]')).toBe('411'); // 13'6"
    expect(here.searchParams.get('vehicle[width]')).toBe('259'); // 102"
    expect(here.searchParams.get('vehicle[length]')).toBe('2195'); // 72 ft
    expect(here.searchParams.get('vehicle[grossWeight]')).toBe('36287'); // 80,000 lb
    expect(here.searchParams.get('vehicle[axleCount]')).toBe('5');
    // the log says only which source failed: no points, no key
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/32\.77|apiKey|k&/);
    warn.mockRestore();
  });

  it('reads a HERE answer with a restriction notice', async () => {
    const here = { routes: [{ sections: [{ polyline: 'BFoz5xJ67i1B1B7PzIhaxL7Y', summary: { length: 1609.344 }, notices: [{ code: 'violatedVehicleRestriction', title: 'Height restriction', severity: 'critical' }] }] }] };
    const r = await planRoute(req, { hereKey: 'k', fetchImpl: (() => ok(here)) as never });
    expect(r.source).toBe('here');
    expect(r.truck).toBe(true);
    expect(r.routes[0].warnings[0]).toMatchObject({ code: 'violatedVehicleRestriction', critical: true });
    expect(r.routes[0].miles).toBeCloseTo(1, 5);
  });

  it('Valhalla only from an https address; units metres / tons', async () => {
    let sent: any = null;
    const f = vi.fn((url: string, init?: RequestInit) => {
      if (String(url).startsWith('https://valhalla.example.com/')) {
        sent = JSON.parse(String(init?.body));
        return ok({ trip: { legs: [{ shape: encodePoly6([DALLAS, ATLANTA]), summary: { length: 781 }, maneuvers: [{ type: 5, street_names: [] }] }] } });
      }
      return ok(OSRM_ANSWER);
    });
    const r = await planRoute(req, { valhallaUrl: 'https://valhalla.example.com', fetchImpl: f as never });
    expect(r.source).toBe('valhalla');
    expect(sent.costing).toBe('truck');
    expect(sent.costing_options.truck.height).toBeCloseTo(4.11, 2);
    expect(sent.costing_options.truck.weight).toBeCloseTo(36.29, 1);
    expect(r.routes[0].approach).toEqual({ side: 'right' });
    const r2 = await planRoute(req, { valhallaUrl: 'http://insecure.example.com', fetchImpl: (() => ok(OSRM_ANSWER)) as never });
    expect(r2.source).toBe('osrm');
  });

  it('the page reads the answer into one Route shape and rejects junk', () => {
    const page = parseRouteAnswer({ source: 'here', truck: true, routes: [{ poly: encodePoly6([DALLAS, ATLANTA]), miles: 781.4, legMiles: [781.4], via: 'I-20', warnings: [{ code: 'x', title: '<b>t</b>', critical: true }] }] });
    expect(page.routes[0].warnings?.[0].title).toBe('<b>t</b>'); // kept as text, shown with textContent
    expect(page?.routes[0].coords).toEqual([DALLAS, ATLANTA]);
    expect(page?.routes[0].source).toBe('here');
    expect(page?.routes[0].miles).toBe(781.4); // not rounded: only the screen rounds
    expect(parseRouteAnswer({ source: 'evil', truck: true, routes: [{ poly: 1, miles: -5 }] })).toEqual({ routes: [], source: 'osrm', truck: false, failed: [] });
  });
});

describe('/api/route handler', () => {
  function call(method: string, headers: Record<string, string>, body: unknown) {
    const out: { status?: number; body?: string; headers: Record<string, string> } = { headers: {} };
    const res = {
      statusCode: 0,
      setHeader: (k: string, v: string) => { out.headers[k.toLowerCase()] = v; },
      end: (b: string) => { out.status = res.statusCode; out.body = b; },
    };
    return handler({ method, headers, body, socket: { remoteAddress: '127.0.0.1' } }, res).then(() => out);
  }
  it('only POST JSON from this site, bad input is 400', async () => {
    expect((await call('GET', {}, null)).status).toBe(405);
    expect((await call('POST', { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, {})).status).toBe(403);
    expect((await call('POST', { 'content-type': 'text/plain' }, {})).status).toBe(415);
    expect((await call('POST', { 'content-type': 'application/json' }, { points: [DALLAS] })).status).toBe(400);
  });
});
