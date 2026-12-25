import { useEffect, useMemo, useRef } from 'react';
import { formatInTz } from '@hos/engine';
import { fmtDuration, useI18n } from './i18n';
import { Icon } from './icons';
import { matchesFilter, restPicks, timeAtMile, type AlongStop } from './alongRoute';
import { BRAND_TAG } from './stopsData';
import { TRUCK_MPH } from './geo';
import { addStopAtMile, flash, focusOn, trip, useTrip, type StopFilter } from './trip';

const FILTERS: StopFilter[] = ['all', 'ta', 'pilot', 'loves', 'rest'];

/** Truck stops and rest areas along the route, in driving order. Already computed in the background. */
export function StopsList() {
  const { t, locale } = useI18n();
  const along = useTrip((s) => s.along);
  const filter = useTrip((s) => s.stopFilter);
  const hi = useTrip((s) => s.hi);
  const plan = useTrip((s) => s.plan);
  const tz = useTrip((s) => s.tz);
  const route = useTrip((s) => s.routes[s.sel] ?? null);
  const fLabel: Record<StopFilter, string> = { all: t.fAll, ta: t.fTa, pilot: t.fPilot, loves: t.fLoves, rest: t.fRest };

  const planOk = !!(plan && route && Math.abs(plan.miles - route.miles) <= 2);
  const counts = useMemo(() => {
    const c: Record<StopFilter, number> = { all: along.list.length, ta: 0, pilot: 0, loves: 0, rest: 0 };
    for (const s of along.list) if (s.brand !== 'other') c[s.brand] += 1;
    return c;
  }, [along.list]);
  const list = useMemo(() => along.list.filter((s) => matchesFilter(s, filter)), [along.list, filter]);
  const picks = useMemo(() => (planOk && plan ? restPicks(list, plan.segments, plan.etaMs) : null), [list, plan, planOk]);

  const now = Date.now();
  const arriveAt = (s: AlongStop) => (planOk && plan ? timeAtMile(plan.segments, s.mile, plan.etaMs) : now + (s.mile / TRUCK_MPH) * 3_600_000);

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hi) return;
    listRef.current?.querySelector(`[data-id="${CSS.escape(hi)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [hi]);

  const row = (s: AlongStop, best = false) => {
    const at = arriveAt(s);
    const late = picks?.late(s) ?? false;
    return (
      <div key={(best ? 'b-' : '') + s.id} data-id={best ? undefined : s.id} className={`stopItem ${hi === s.id ? 'on' : ''} ${late ? 'late' : ''}`}>
        <button className="stopMain" onClick={() => { trip.set({ hi: s.id }); focusOn(s.lat, s.lon, 13.5); }} aria-pressed={hi === s.id}>
          <span className={`brandTag ${s.brand}`}>{BRAND_TAG[s.brand]}</span>
          <span className="stopText">
            <b>{s.name}</b>
            <span className="num">
              {t.mileAt(Math.round(s.mile))} · {t.inTime(fmtDuration(Math.max(0, (at - now) / 60_000), t))} · {t.offRoute(s.off.toFixed(1))}
            </span>
            {planOk && <span className="num">{t.arriveHos(formatInTz(at, tz, locale))}</span>}
            {(s.spots || s.amen?.length || s.wide || late) && (
              <span className="chips">
                {late && <em className="bad"><Icon name="warn" />{t.lateTag}</em>}
                {s.spots ? <em><Icon name="parking" />{t.spots(s.spots)}</em> : null}
                {s.amen?.map((a) => <em key={a}>{a === 'diesel' ? <Icon name="fuel" /> : a === 'shower' ? <Icon name="shower" /> : null}{t.amen[a] ?? a}</em>)}
                {s.wide && <em>{t.wideTag}</em>}
              </span>
            )}
          </span>
        </button>
        {hi === s.id && !best && (
          <div className="stopMore">
            <span className="muted small">{t.dataFrom(s.src.join(' + '), s.date ?? '')}{s.hwy ? ` · ${s.hwy}` : ''}{s.city ? ` · ${s.city}` : ''}{s.state ? `, ${s.state}` : ''}. {t.noSpaceGuarantee}.</span>
            <button className="textBtn" onClick={() => {
              if (!route) return;
              addStopAtMile({ label: s.name, sub: [s.city, s.state].filter(Boolean).join(', '), lat: s.lat, lon: s.lon }, s.mile, route.legMiles);
              flash(t.addedStop);
            }}><Icon name="plus" />{t.addAsStop}</button>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="sect" aria-labelledby="h-stops">
      <div className="sectHead">
        <h2 id="h-stops"><Icon name="fuel" />{t.stopsTitle}</h2>
        <button className="iconBtn" onClick={() => trip.set({ showStops: false })} title={t.close} aria-label={t.close}><Icon name="close" /></button>
      </div>
      <div className="filters" role="group" aria-label={t.stopsTitle}>
        {FILTERS.map((f) => (
          <button key={f} className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => trip.set({ stopFilter: f })}>
            {fLabel[f]} <span className="num">{counts[f]}</span>
          </button>
        ))}
      </div>
      {along.state === 'loading' && <div className="status"><span className="spin" aria-hidden="true" />{t.stopsCounting}</div>}
      {along.osm === 'fail' && <div className="hint"><Icon name="info" />{t.stopsOsmFail}</div>}

      {along.state === 'ok' && (
        <div className="bestBlock">
          <h3>{t.bestRest}</h3>
          {!planOk ? <div className="hint">{t.calcForBest}</div>
            : !picks?.rest ? <div className="hint good"><Icon name="check" />{t.noRestNeeded}</div>
              : picks.rest.milesFromStart < 1 ? <div className="hint bad"><Icon name="bed" />{t.restNow}</div>
              : picks.best.length ? <><div className="muted small">{t.bestRestHint}</div>{picks.best.map((s) => row(s, true))}</>
                : <div className="hint bad"><Icon name="warn" />{t.stopsFilterEmpty}</div>}
        </div>
      )}

      <div className="stopList" ref={listRef}>
        {along.state === 'ok' && !list.length && <div className="empty">{along.list.length ? t.stopsFilterEmpty : t.stopsEmpty}</div>}
        {list.map((s) => row(s))}
      </div>
    </section>
  );
}
