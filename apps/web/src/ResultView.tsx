import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { keyHint } from './keys';
import { isTouch } from './RoutePanel';
import { formatDayInTz, formatHHMM, formatInTz, formatTimeInTz, type EtaResult } from '@hos/engine';
import { fmtDuration, useI18n } from './i18n';
import { Icon } from './icons';
import { iconFor } from './weather';
import { BRAND_TAG } from './stopsData';
import { reducedMotion, TruckSide } from './truck';
import { focusOn, trip, useTrip } from './trip';

/** "Wed, Dec 9, 3:45 PM PST" -> ["Wed, Dec 9, 3:45 PM", "PST"]: the zone is shown smaller next to the time. */
export function splitZone(s: string): [string, string] {
  const i = s.lastIndexOf(' ');
  return i > 0 && /^[A-Z][A-Z0-9+:-]{1,8}$/.test(s.slice(i + 1)) ? [s.slice(0, i), s.slice(i + 1)] : [s, ''];
}

/** What the result says in words: on time / late when the delivery time is known, else whether the hours are enough. */
export function verdictOf(r: EtaResult, resting: boolean, deadlineMs: number | null) {
  const first = r.segments[0];
  const finishing = resting && !!first && first.type !== 'drive' && first.type !== 'stop' && first.type !== 'work' && first.milesFromStart === 0;
  const later = r.segments.filter((x, i) => (x.type === 'reset' || x.type === 'restart') && !(finishing && i === 0));
  const restart = later.some((x) => x.type === 'restart');
  const lateMin = deadlineMs !== null ? Math.max(0, Math.round((r.etaMs - deadlineMs) / 60000)) : null;
  return { finishing, later, restart, lateMin, bad: lateMin !== null ? lateMin > 0 : later.length > 0 };
}

/** Result, in this order: the answer in words, the ETA, one line of facts, two actions, then the closed details. */
export function ResultView({ r, tzIana, resting, updating, onBroker, onCopy, deadline }: {
  r: EtaResult; tzIana: string; resting: boolean; updating: boolean; onBroker: () => void; onCopy: () => void;
  /** the final delivery's last on-time moment and how to show it */
  deadline: { ms: number; label: string } | null;
}) {
  const { t, locale } = useI18n();
  const { finishing, later, restart, lateMin, bad } = verdictOf(r, resting, deadline?.ms ?? null);
  const first = r.segments[0];
  const restH = restart ? '34 h' : '10 h';
  const words = lateMin !== null
    ? (lateMin > 0 ? t.lateBy(fmtDuration(lateMin, t)) : t.onTime)
    : later.length ? t.needRest(restH) : finishing ? t.finishingRestShort : t.hoursEnough;
  const wx = useTrip((s) => s.wx);
  const along = useTrip((s) => s.along.list);
  const hasRoute = useTrip((s) => !!s.routes[s.sel]);
  const hazards = wx.points.filter((p) => p.hazard);
  const danger = hazards.length + wx.alerts.length;
  const wxRef = useRef<HTMLDetailsElement>(null);
  const line = [
    `${Math.round(r.segments.reduce((a, x) => a + x.miles, 0)).toLocaleString('en-US')} mi`,
    t.inRoute(fmtDuration(r.totalMin, t)),
    later.length ? t.restAt(restH, Math.round(later[0].milesFromStart)) : null,
  ].filter(Boolean).join(' · ');

  return (
    <section className={`result ${updating ? 'updating' : ''}`} aria-labelledby="h-eta">
      <h2 id="h-eta" className="visually-hidden">{t.resultTitle}</h2>
      <div className={`verdict big ${bad ? 'bad' : 'good'}`} role="status">
        <Icon name={bad ? (lateMin ? 'clock' : 'bed') : 'check'} />{words}
        {updating && <span className="upd"><span className="spin" aria-hidden="true" />{t.updating}</span>}
      </div>
      <div className="etaBig num" aria-live="polite" aria-atomic="true">
        <span className="etaLbl" aria-hidden="true">ETA</span>
        {splitZone(formatInTz(r.etaMs, tzIana, locale))[0]}
        <span className="tzTag">{splitZone(formatInTz(r.etaMs, tzIana, locale))[1]}</span>
      </div>
      <div className="resLine num">{line}</div>
      {deadline && <div className="small muted">{deadline.label}</div>}
      {finishing && <div className="small muted">{t.finishingRest(t.seg[first.type as 'reset' | 'restart'], formatInTz(first.endMs, tzIana, locale))}</div>}
      {danger > 0 && (
        <div className="srcNote car" role="status">
          <Icon name="warn" /><span>{t.weatherWarn(danger)}</span>
          <button className="linkBtn" onClick={() => { const d = wxRef.current; if (d) { d.open = true; d.scrollIntoView({ block: 'nearest' }); } }}>{t.learnMore}</button>
        </div>
      )}

      <div className="resActions">
        <button className="secondary" onClick={onCopy} title={keyHint(t.copyEta, 'C', isTouch())}><Icon name="copy" />{t.copyEta}</button>
        <button className="secondary" onClick={onBroker} title={keyHint(t.bkOpen, 'B', isTouch())}><Icon name="message" />{t.bkOpen}</button>
      </div>

      <details className="more">
        <summary><Icon name="clock" />{t.details}</summary>
        <TripBar r={r} />
        <div className="stats">
          <div><b className="num">{formatHHMM(r.drivingMin)}</b><span>{t.netDriving}</span></div>
          <div><b className="num">{formatHHMM(r.totalMin)}</b><span>{t.totalToArrival}</span></div>
          <div><b className="num">{formatHHMM(r.stopMin)}</b><span>{t.stops}</span></div>
          <div><b className="num">{formatHHMM(r.restMin)}</b><span>{t.resetRestart}</span></div>
        </div>
        {r.arrivals.length > 1 && (
          <div className="arrList">
            {r.arrivals.map((a, i) => (
              <div key={i} className={`arr ${a.final ? 'final' : a.kind}`}>
                <i>{a.final ? 'ETA' : a.kind === 'pickup' ? t.pickupShort : t.deliveryShort}</i>
                <div>
                  <b>{a.final ? t.delivery : a.label}</b>
                  <span className="num">{a.final ? formatInTz(a.arriveMs, tzIana, locale) : `${t.arrive} ${formatInTz(a.arriveMs, tzIana, locale)} · ${t.depart} ${formatTimeInTz(a.departMs!, tzIana, locale)}`}</span>
                </div>
              </div>
            ))}
            {r.workMin > 0 && <div className="muted small">{t.workTotal(formatHHMM(r.workMin))}</div>}
          </div>
        )}
        {r.trafficMin >= 1 && (
          <div className="note"><Icon name="traffic" />{t.rushDelay(formatHHMM(Math.round(r.trafficMin)), [...new Set(r.segments.filter((x) => x.traffic).map((x) => x.traffic!))].join(', '))}</div>
        )}
        {later.length > 0 && (
          <div className="alert">
            <b>{t.notEnough}</b> {restart ? t.needRestart : t.needReset}
            <div className="num">{t.canResume} {formatInTz(later[0].endMs, tzIana, locale)}. {t.hoursCover(Math.round(later[0].milesFromStart))}</div>
          </div>
        )}
        {later.length > 0 && along.length > 0 && later.map((seg, i) => {
          const near = along.filter((s) => s.mile >= seg.milesFromStart - 40 && s.mile <= seg.milesFromStart + 3)
            .sort((a, b) => (a.brand === 'other' ? 1 : 0) - (b.brand === 'other' ? 1 : 0) || b.mile - a.mile).slice(0, 3);
          return (
            <div key={i} className="restBlock">
              <div className="small num">{t.resetAt(t.seg[seg.type as 'reset' | 'restart'], `${formatTimeInTz(seg.startMs, tzIana, locale)} ${formatDayInTz(seg.startMs, tzIana, locale)}`, Math.round(seg.milesFromStart))}</div>
              {!near.length && <div className="muted small">{t.noStops}</div>}
              {near.map((s) => (
                <button key={s.id} className="miniStop" onClick={() => { trip.set({ hi: s.id, showStops: true }); focusOn(s.lat, s.lon, 13.5); }}>
                  <span className={`brandTag ${s.brand}`}>{BRAND_TAG[s.brand]}</span><b>{s.name}</b><span className="num">{t.mileAt(Math.round(s.mile))}</span>
                </button>
              ))}
            </div>
          );
        })}
        <h3>{t.schedule(r.segments.length)}</h3>
        <ol className="timeline">
          {r.segments.map((s, i) => (
            <li key={i} className={s.type}>
              <div className="t num">{formatTimeInTz(s.startMs, tzIana, locale)}<small>{formatDayInTz(s.startMs, tzIana, locale)}</small></div>
              <div className="d">
                <b>{s.type === 'reset' || s.type === 'restart' ? <Icon name="bed" /> : s.type === 'stop' ? <Icon name="coffee" /> : s.type === 'work' ? <Icon name="pickup" /> : <Icon name="wheel" />}{t.seg[s.type]}</b> · <span className="num">{formatHHMM(s.minutes)}</span>
                {s.type === 'drive'
                  ? <span className="num">{t.segDrive(Math.round(s.miles), Math.round(s.milesFromStart), Math.round(s.milesFromStart + s.miles))}{s.traffic && <em className="segRush"> · {t.rushSeg(s.traffic)}</em>}</span>
                  : <span className="num">{t.segAt(Math.round(s.milesFromStart), Math.round(s.milesToGo))}</span>}
              </div>
            </li>
          ))}
        </ol>
        <div className="muted small">{t.speedUsed(r.speedMph)}</div>
        {hasRoute && <button className="textBtn" onClick={() => trip.set((s) => ({ playing: !s.playing }))}><Icon name="play" />{t.playTrip}</button>}
      </details>

      {hasRoute && (
        <details className="more" ref={wxRef}>
          <summary>
            <Icon name="cloud" />{t.weather}
            {wx.state === 'ok' && (danger > 0 ? <em className="bad"> · {t.hazards(danger)}</em> : <em className="good"> · OK</em>)}
          </summary>
          {wx.state === 'loading' && <div className="status"><span className="spin" aria-hidden="true" />{t.weatherLoading}</div>}
          {wx.state === 'fail' && <div className="hint">{t.weatherFailed}</div>}
          {wx.state === 'ok' && !danger && <div className="hint good"><Icon name="check" />{t.weatherOk}</div>}
          {hazards.map((p, i) => (
            <button key={i} className="miniStop" onClick={() => focusOn(p.lat, p.lon, 9)}>
              <Icon name={iconFor(p)} />
              <b>{t.wx[p.kind]} · {p.tempF}°F · {p.windMph} mph</b><span className="num">{formatInTz(p.atMs, tzIana, locale)} · {Math.round(p.mile)} mi</span>
            </button>
          ))}
          {wx.alerts.length > 0 && <div className="small">{t.nwsAlerts}</div>}
          {wx.alerts.slice(0, 4).map((a) => (
            <div key={a.id} className={`alertItem ${a.severity.toLowerCase()}`}>
              <b><Icon name="warn" />{a.event}</b><span>{a.area}{a.endsMs ? ` · ${t.until(formatInTz(a.endsMs, tzIana, locale))}` : ''}</span>
            </div>
          ))}
          {wx.alerts.length > 4 && <div className="muted small">+{wx.alerts.length - 4}</div>}
          {danger > 0 && <div className="muted small">{t.mayDelay}</div>}
          {wx.beyond && <div className="muted small">{t.weatherBeyond}</div>}
        </details>
      )}
    </section>
  );
}

/**
 * The trip as one line from now to the delivery: driving, stops, loading, rests (bed icons).
 * The truck drives it once and stops at the end; no loop. Reduced motion: it is just there.
 */
function TripBar({ r }: { r: EtaResult }) {
  const { t } = useI18n();
  const t0 = r.segments[0]?.startMs ?? r.etaMs;
  const span = Math.max(1, r.etaMs - t0);
  const parts = useMemo(() => r.segments.map((s) => ({ s, x: ((s.startMs - t0) / span) * 100, w: ((s.endMs - s.startMs) / span) * 100 })), [r, t0, span]);
  const trackRef = useRef<HTMLDivElement>(null);
  const truckRef = useRef<HTMLDivElement>(null);
  const key = `${r.etaMs}|${r.segments.length}`;

  useLayoutEffect(() => {
    const track = trackRef.current, truck = truckRef.current;
    if (!track || !truck) return;
    const end = Math.max(0, track.clientWidth - truck.clientWidth);
    truck.style.transform = `translateX(${end}px)`;
    if (reducedMotion() || document.hidden || !truck.animate) return;
    const a = truck.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${end}px)` }], { duration: 1500, easing: 'cubic-bezier(.4,0,.2,1)' });
    return () => a.cancel();
  }, [key]);
  // the end position follows the width (panel resized)
  useEffect(() => {
    const track = trackRef.current, truck = truckRef.current;
    if (!track || !truck || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { truck.style.transform = `translateX(${Math.max(0, track.clientWidth - truck.clientWidth)}px)`; });
    ro.observe(track);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="tripBar" aria-hidden="true">
      <div className="tbTruck" ref={trackRef}><div ref={truckRef} className="tbTruckIn"><TruckSide /></div></div>
      <div className="tbTrack">
        {parts.map(({ s, x, w }, i) => (
          <span key={i} className={`tbSeg ${s.type}`} style={{ left: `${x}%`, width: `${Math.max(w, s.type === 'drive' ? 0 : 0.8)}%` }}>
            {(s.type === 'reset' || s.type === 'restart') && w > 3 && <Icon name="bed" />}
          </span>
        ))}
      </div>
      <div className="tbLegend"><span><i className="tbKey drive" />{t.seg.drive}</span><span><i className="tbKey reset" />{t.legendReset}</span><span><i className="tbKey stop" />{t.legendStop}</span></div>
    </div>
  );
}
