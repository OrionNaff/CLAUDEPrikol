import { useEffect, useRef, useState } from 'react';
import { fmtDuration, useI18n } from './i18n';
import { Icon } from './icons';
import { cityState, PlaceInput } from './PlaceInput';
import { MAX_STOPS, routeLink, type StopKind } from './share';
import { TruckSide } from './truck';
import { TRUCK_MPH, type Place } from './geo';
import { fetchMiles, routePoints } from './routing';
import { apptTimes, type Appt, type StopInfo, type Where } from './apptTime';
import {
  currentMiles, addStop, clearRoute, flash, focusOn, patchStop, removeStop, reverseRoute, setStart, setStopPlace, trip, useTrip,
  type TripState,
} from './trip';

const DWELL_OPTIONS = [0, 30, 60, 90, 120, 180, 240, 300, 360, 480];
const SRC_NAME = { here: 'HERE', valhalla: 'Valhalla', osrm: 'OSRM' } as const;

/** "Dallas, TX → Atlanta, GA · 781 mi": the filled route in one line. */
export function routeLine(s: TripState): string {
  const placed = s.stops.filter((x) => x.place).map((x) => cityState(x.place!));
  const pts = [s.start ? cityState(s.start) : '…', ...placed];
  const shown = pts.length > 3 ? [pts[0], '…', pts[pts.length - 1]] : pts;
  const m = currentMiles(s);
  return `${shown.join(' → ')}${m ? ` · ${Math.round(m.miles).toLocaleString('en-US')} mi` : ''}`;
}

/** The platform's paste key, for the hint under the import button. */
export const pasteKey = () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'Cmd+V' : 'Ctrl+V');
export const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/** Step 1: where the truck is, pickups / deliveries, the rate confirmation button, and what the router found. */
export function RouteStep({ onField, onImport, onClear }: { onField?: (el: HTMLElement) => void; onImport: () => void; onClear: () => void }) {
  const { t } = useI18n();
  const start = useTrip((s) => s.start);
  const stops = useTrip((s) => s.stops);
  const state = useTrip((s) => s.routeState);
  const err = useTrip((s) => s.routeErr);
  const source = useTrip((s) => s.source);
  const rm = useTrip(currentMiles);
  const quick = useTrip((s) => s.quick);
  const route = useTrip((s) => s.routes[s.sel] ?? null);
  const shape = useTrip((s) => s.shape);
  const refining = useTrip((s) => s.pending || s.entryCheck > 0);
  const fmt = (m: number) => fmtDuration(m, t);
  const placedN = stops.filter((s) => s.place).length;
  const [carOpen, setCarOpen] = useState(false);
  const touch = isTouch();

  // while an address is being chosen: the miles to its one confirmed answer are asked ahead (one request, cancelled when it changes)
  const pre = useRef<{ key: string; ac: AbortController } | null>(null);
  const release = () => { const c = pre.current; pre.current = null; if (c) window.setTimeout(() => c.ac.abort(), 3000); };
  useEffect(() => () => release(), []);
  function preview(slot: string, cand: Place | null) {
    if (!cand) { release(); return; }
    const s = trip.get();
    const pts = [slot === 'start' ? cand : s.start, ...s.stops.map((x) => (x.id === slot ? cand : x.place))].filter((x): x is Place => !!x);
    if (pts.length < 2 || !pts.includes(cand)) return;
    const key = JSON.stringify(routePoints(pts));
    if (pre.current?.key === key) return;
    release();
    const ac = new AbortController();
    pre.current = { key, ac };
    fetchMiles(pts, s.truck, ac.signal).catch(() => { /* only a head start */ });
  }

  const kindName = (k: StopKind) => (k === 'pickup' ? t.kindPickup : k === 'via' ? t.kindVia : t.kindDelivery);
  const warnings = (quick ?? route)?.warnings ?? [];

  return (
    <div className="stepBody">
      <div className="stopsEd">
        <div className="stopBlock">
          <div className="stopHead"><span className="kindTag start"><Icon name="truck" />{t.truckAt}</span></div>
          <PlaceInput value={start} label={t.truckNow} placeholder={t.truckNow} onFocusField={onField} onPreview={(p) => preview('start', p)} inputId="addr-start"
            onPick={(p) => { setStart(p); if (p) focusOn(p.lat, p.lon, p.exact ? 16 : 11); }} />
        </div>
        {stops.map((s, i) => {
          const last = i === stops.length - 1;
          const name = kindName(s.kind);
          return (
            <div className="stopBlock" key={s.id}>
              <div className="stopHead">
                <label className={`kindSel ${s.kind}`}>
                  <span className="visually-hidden">{t.kindLabel}</span>
                  <select value={s.kind} onChange={(e) => patchStop(s.id, { kind: e.target.value as StopKind })}>
                    <option value="pickup">{t.kindPickup}</option>
                    <option value="delivery">{t.kindDelivery}</option>
                    <option value="via">{t.kindVia}</option>
                  </select>
                  <Icon name="chevronDown" />
                </label>
                {!last && s.kind !== 'via' && (
                  <select className="dwell" value={s.dwellMin} title={t.dwell} aria-label={t.dwell}
                    onChange={(e) => patchStop(s.id, { dwellMin: Number(e.target.value) })}>
                    {DWELL_OPTIONS.map((m) => <option key={m} value={m}>{m === 0 ? `0 ${t.min.trim()}` : fmt(m)}</option>)}
                  </select>
                )}
                {stops.length > 1 && (
                  <button className="iconBtn sm" onClick={() => removeStop(s.id)} title={t.removeStop} aria-label={`${t.removeStop}: ${name}`}><Icon name="close" /></button>
                )}
              </div>
              <PlaceInput value={s.place} label={t.stopPh(name)} placeholder={t.stopPh(name)} onFocusField={onField} onPreview={(p) => preview(s.id, p)}
                draft={s.draft} inputId={`addr-${s.id}`}
                onPick={(p) => { setStopPlace(s.id, p); if (p) focusOn(p.lat, p.lon, p.exact ? 16.5 : p.coords ? 15 : 11); }} />
              {s.info && (s.info.name || s.info.phone || s.info.appt) && <StopInfoLine info={s.info} where={whereOf(s.place, s.draft?.text)} />}
            </div>
          );
        })}
        <div className="rowActions">
          <button className="textBtn quiet" onClick={() => addStop()} disabled={stops.length >= MAX_STOPS}><Icon name="plus" />{t.addStop}</button>
          {(start || placedN > 0) && <button className="textBtn quiet" onClick={onClear}><Icon name="close" />{t.newTrip}</button>}
          {/* with a route already there the import stays reachable, quietly */}
          {(start || placedN > 0) && <button className="textBtn quiet" onClick={onImport} title={t.importBtn} aria-label={t.importBtn}><Icon name="pickup" />Rate con</button>}
        </div>
      </div>

      {!start && !placedN && (
        <div className="importBox">
          <button className="secondary importBtn" onClick={onImport}><Icon name="pickup" />{t.importBtn}</button>
          <span className="muted small">{touch ? t.importHintPhone : t.importHintKey(pasteKey())}</span>
        </div>
      )}

      <div aria-live="polite">
        {state === 'loading' && <div className="status"><TruckSide className="loading" /><span>{t.building}</span></div>}
        {state === 'fail' && (
          <div className="status bad" role="alert">
            <Icon name={err === 'offline' ? 'offline' : 'warn'} />
            <span>{err === 'offline' ? t.routeOffline : err === 'notfound' ? t.routeNotFound : t.routeFailed}</span>
            <button className="textBtn" onClick={() => trip.set((s) => ({ retry: s.retry + 1 }))}><Icon name="retry" />{t.retry}</button>
          </div>
        )}
      </div>

      {rm && state !== 'fail' && (
        <div className="routeSum">
          <div className="rsMain">
            <b className="num">{Math.round(rm.miles).toLocaleString('en-US')} mi</b>
            <span className="num">{fmt((rm.miles / TRUCK_MPH) * 60)}</span>
            {refining && <span className="refineNote" role="status"><span className="spin" aria-hidden="true" />{t.refining}</span>}
          </div>
          {shape === 'fail' && quick && (
            <div className="srcNote" role="status">
              <Icon name="warn" /><span>{t.shapeFail}</span>
              <button className="textBtn" onClick={() => trip.set((s) => ({ retry: s.retry + 1 }))}><Icon name="retry" />{t.retry}</button>
            </div>
          )}
          {source === 'osrm' && (
            <div className="srcNote car">
              <Icon name="warn" />
              <span>{t.carRouteShort}{carOpen && <span className="muted"> {t.carRouteLong}</span>}</span>
              {!carOpen && <button className="linkBtn" onClick={() => setCarOpen(true)}>{t.learnMore}</button>}
            </div>
          )}
          {warnings.length > 0 && (
            <div className="srcNote car" role="status">
              <Icon name="warn" /><span><b>{t.routerWarnings}:</b> {warnings.map((w) => w.title || w.code).join('; ')}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StopInfoLine({ info, where }: { info: StopInfo; where: Where }) {
  const { t, locale } = useI18n();
  const parts: string[] = [];
  if (info.name) parts.push(info.name);
  if (info.ref) parts.push(`#${info.ref}`);
  if (info.appt) parts.push(apptText(info.appt, where, locale, t));
  return (
    <div className="stopInfo small">
      <span>{parts.join(' · ')}</span>
      {info.phone && <a href={`tel:${info.phone.replace(/[^\d+]/g, '')}`}>{info.phone}</a>}
    </div>
  );
}

/** "Fri, Dec 26, 8:00 AM – 4:00 PM CST" in the stop's own zone, FCFS marked; as written when there is no time. */
export function apptText(a: Appt, where: Where, locale: string, t: { apptWindow: (a: string, b: string) => string; fcfs: string; tzGuess: string }): string {
  const { fromMs, toMs, tz, guessed } = apptTimes(a, where);
  const f = (ms: number, withDay: boolean) => new Intl.DateTimeFormat(locale, {
    timeZone: tz, ...(withDay ? { weekday: 'short', month: 'short', day: 'numeric' } : {}), hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(ms);
  const day = (ms: number) => new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(ms);
  let s = a.text;
  if (fromMs !== null && toMs !== null && toMs !== fromMs) s = t.apptWindow(f(fromMs, true), f(toMs, day(toMs) !== day(fromMs)));
  else if (fromMs !== null) s = f(fromMs, true);
  else if (a.date) s = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(Date.UTC(a.date.y, a.date.mo - 1, a.date.d, 12));
  return `${s}${a.fcfs ? ` · ${t.fcfs}` : ''}${guessed && fromMs !== null ? ` (${t.tzGuess})` : ''}`;
}

/** Where a stop is, for its time zone. */
export const whereOf = (p: Place | null, text = ''): Where => ({ text: p ? `${p.label}, ${p.sub}` : text, lat: p?.lat ?? null, lon: p?.lon ?? null });

/** Under "More": the rarely needed route things (order, link, alternatives, exit, side of the street, data source). */
export function RouteMore() {
  const { t } = useI18n();
  const routes = useTrip((s) => s.routes);
  const sel = useTrip((s) => s.sel);
  const source = useTrip((s) => s.source);
  const failed = useTrip((s) => s.failed);
  const quick = useTrip((s) => s.quick);
  const start = useTrip((s) => s.start);
  const placedN = useTrip((s) => s.stops.filter((x) => x.place).length);
  const load = useTrip((s) => s.load);
  const route = routes[sel] ?? null;
  const fmt = (m: number) => fmtDuration(m, t);

  async function copyLink() {
    const s = trip.get();
    const url = routeLink({ start: s.start, stops: s.stops });
    try { await navigator.clipboard.writeText(url); flash(t.linkCopied); } catch { window.prompt(t.copyLink, url); }
  }
  if (!start && !placedN) return null;
  return (
    <div className="moreGroup">
      <h3>{t.routeDetails}</h3>
      <div className="rowActions">
        <button className="textBtn" onClick={reverseRoute} disabled={!start && !placedN}><Icon name="swap" />{t.reverseOrder}</button>
        {route && <button className="textBtn" onClick={() => trip.set((s) => ({ fit: s.fit + 1 }))}><Icon name="fit" />{t.fitTitle}</button>}
        <button className="textBtn" onClick={copyLink}><Icon name="link" />{t.copyLink}</button>
      </div>
      {route && !quick && route.via && <div className="small muted">{t.pureDriving(TRUCK_MPH)}{t.via(route.via)}</div>}
      {route && !quick && route.approach && (route.approach.exit || route.approach.side) && (
        <div className="small">
          {[route.approach.exit || route.approach.highway ? t.exitLine(route.approach.highway ?? '', route.approach.exit ?? '', route.approach.toward ?? '') : '',
            route.approach.side ? t.sideLine(route.approach.side, route.approach.road ?? '') : ''].filter(Boolean).join(' · ')}
        </div>
      )}
      {source && source !== 'osrm' && <div className="small muted">{t.truckRoute(SRC_NAME[source])}. {t.checkSigns}</div>}
      {failed.length > 0 && source && (
        <div className="small muted">{t.fallbackSrc(failed.map((f) => (f === 'server' ? 'API' : SRC_NAME[f])).join(', '), SRC_NAME[source])}</div>
      )}
      {load?.brokerMiles ? <div className="small muted">{t.brokerMilesNote(load.brokerMiles)}</div> : null}
      {routes.length > 1 && !quick && (
        <>
          <h3>{t.otherRoutes}</h3>
          <div className="alts" role="radiogroup" aria-label={t.otherRoutes}>
            {routes.map((r, i) => (
              <button key={i} role="radio" aria-checked={i === sel} className={i === sel ? 'on' : ''} onClick={() => trip.set({ sel: i })}>
                <b className="num">{fmt(r.truckMin)}</b><span>{Math.round(r.miles)} mi{r.via && ` · ${r.via.split(',')[0]}`}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export { clearRoute };
