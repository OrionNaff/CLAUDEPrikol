import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { keyAction, keyHint, KEY_LIST, useEscape, type KeyAction } from './keys';
import {
  computeEta, formatHHMM, formatInTz, formatTimeInTz, parseHHMM,
  NORMAL_STOPS, SPEED_PROFILES, TIMEZONES, type EtaResult, type Mode, type WorkStop,
} from '@hos/engine';
import { loadSaved, newId, persistSaved, type SavedEta } from './saved';
// The map (and its 1 MB library) loads after the panel is already on screen.
// the import (document readers, rules) loads only when it is first opened
const Importer = lazy(() => import('./Importer').then((m) => ({ default: m.Importer })));
const MapView = lazy(() => import('./MapView').then((m) => ({ default: m.MapView })));
import { BrokerSheet } from './Broker';
import { RestPicker, StatusPicker, type DriverStatus } from './DriverStatus';
import { cumulative, TRUCK_MPH } from './geo';
import { DICTS, fmtDuration, I18nCtx, initialLang, LANGS, LOCALE, useI18n, type I18n, type Lang } from './i18n';
import { Icon } from './icons';
import { apptText, isTouch, RouteMore, routeLine, RouteStep, whereOf } from './RoutePanel';
import { deadlineOf } from './apptTime';
import { StopsList } from './StopsList';
import { ResultView, splitZone, verdictOf } from './ResultView';
import { cityState, short } from './PlaceInput';
import { trafficZones } from './traffic';
import { DEFAULT_TRUCK, type TruckSpec } from './routing';
import { reducedMotion, TruckSide } from './truck';
import { clearRoute, currentMiles, trip, useTrip } from './trip';
import type { ImportInput } from './Importer';
import type { LoadInfo } from './trip';
import type { RouteStop } from './share';
import { isField, pasteAction } from './import/paste';
import { useTripEffects } from './tripEffects';

type FieldKey = 'miles' | 'drive' | 'cycle' | 'speed';
type View = 'trip' | 'saved' | 'settings';
type Snap = 'peek' | 'half' | 'full';

const ls = {
  get: (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

interface Calc { r: EtaResult; resting: boolean; snap: { miles: number; drive: string; cycle: string; mode: Mode } }

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  const i18n = useMemo<I18n>(() => ({ lang, t: DICTS[lang], locale: LOCALE[lang] }), [lang]);
  useEffect(() => { document.documentElement.lang = lang; ls.set('lang', lang); }, [lang]);
  return (
    <I18nCtx.Provider value={i18n}>
      <Shell lang={lang} setLang={setLang} />
    </I18nCtx.Provider>
  );
}

const isWide = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;

function Shell({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  const { t, locale } = useI18n();
  useTripEffects();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(i); }, []);
  const [tzId, setTzId] = useState(ls.get('tz', 'pt'));
  const tz = TIMEZONES.find((z) => z.id === tzId) ?? TIMEZONES[0];
  useEffect(() => { trip.set({ tz: tz.iana }); }, [tz.iana]);

  const [view, setView] = useState<View>('trip');
  const [wide, setWide] = useState(isWide);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const f = () => setWide(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  const [open, setOpenRaw] = useState(() => ls.get('panel.open', '1') === '1');
  const setOpen = (v: boolean) => { setOpenRaw(v); ls.set('panel.open', v ? '1' : '0'); };
  const [snap, setSnap] = useState<Snap>('half');
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // ---- inputs ----
  const [vals, setVals] = useState<Record<FieldKey, string>>({ miles: '', drive: '', cycle: '', speed: '' });
  const set = (k: FieldKey, v: string) => setVals((p) => ({ ...p, [k]: v }));
  const [mode, setMode] = useState<Mode>('normal');
  const [stopEvery, setStopEvery] = useState(String(NORMAL_STOPS.everyDriveMin / 60));
  const [stopMin, setStopMin] = useState(String(NORMAL_STOPS.durationMin));
  const [rush, setRushRaw] = useState(() => ls.get('rush', '1') === '1');
  const setRush = (v: boolean) => { setRushRaw(v); ls.set('rush', v ? '1' : '0'); };
  const [status, setStatusRaw] = useState<DriverStatus>(() => {
    const s = ls.get('status', 'drive');
    return s === 'sleeper' || s === 'off' ? s : 'drive';
  });
  const setStatus = (s: DriverStatus) => { setStatusRaw(s); ls.set('status', s); };
  const [restMin, setRestMin] = useState(0);

  // ---- route (miles, work stops, rush-hour zones come from it) ----
  const route = useTrip((s) => s.routes[s.sel] ?? null);
  // miles of the newest route: its length comes before its shape
  const rm = useTrip(currentMiles);
  const routeState = useTrip((s) => s.routeState);
  const stops = useTrip((s) => s.stops);
  const start = useTrip((s) => s.start);
  const placed = stops.filter((s) => s.place);
  const work = useMemo<WorkStop[]>(() => {
    if (!rm) return [];
    let acc = 0;
    return placed.slice(0, -1).flatMap((s, i) => {
      acc += rm.legMiles[i] ?? 0;
      return s.kind === 'via' ? [] : [{ atMile: acc, minutes: s.dwellMin, kind: s.kind, label: `${s.kind === 'pickup' ? t.pickup : t.delivery}: ${short(s.place!)}` }];
    });
  }, [rm, stops, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const zones = useMemo(() => (route ? trafficZones(route, cumulative(route.coords)) : []), [route]);
  const manual = vals.miles.trim() !== '';
  const [manualOpen, setManualOpen] = useState(false);

  // ---- validation: each field says what is wrong ----
  const parsed = useMemo(() => {
    const miles = manual ? Number(vals.miles.replace(',', '.')) : rm ? rm.miles : NaN; // route miles stay unrounded
    const drive = vals.drive.trim() === '' ? 0 : parseHHMM(vals.drive);
    const cycle = vals.cycle.trim() === '' ? 70 * 60 : parseHHMM(vals.cycle);
    const speed = vals.speed.trim() === '' ? undefined : Number(vals.speed.replace(',', '.'));
    const errs: Partial<Record<FieldKey, string>> = {};
    // while the route is still being built the miles are not missing, they are on their way
    if (!(miles >= 0 && miles <= 6000) && (manual || routeState !== 'loading')) errs.miles = t.errMiles;
    if (status === 'drive' && (drive === null || drive > 11 * 60)) errs.drive = t.errDrive;
    if (cycle === null || cycle > 70 * 60) errs.cycle = t.errCycle;
    if (speed !== undefined && !(speed >= 20 && speed <= 80)) errs.speed = t.errSpeed;
    return { miles, drive, cycle, speed, errs };
  }, [vals, rm, manual, status, t, routeState]);

  const [calcOn, setCalcOn] = useState(false);
  // steps 1 and 2 shrink to one line after a calculation; a tap opens them again
  const [folded, setFolded] = useState<{ route: boolean; hours: boolean }>({ route: false, hours: false });
  // rate confirmation import: a paste / drop / button opens it; nothing changes before "Fill in the route"
  const [importIn, setImportIn] = useState<ImportInput | null>(null);
  const openImport = (files?: File[], text?: string) => setImportIn((p) => ({ n: (p?.n ?? 0) + 1, files, text }));
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      // another window is open (save, broker, settings): its fields get the paste as usual
      if (document.querySelector('.overlay:not(.imp)')) return;
      const a = pasteAction(e.clipboardData, isField(e.target));
      if (a.kind === 'none') return;
      e.preventDefault();
      if (a.kind === 'files') openImport(a.files); else openImport(undefined, a.text);
    };
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    let depth = 0;
    const onEnter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true); } };
    const onLeave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDragging(false); } };
    const onOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; setDragging(false);
      const files = Array.from(e.dataTransfer!.files);
      if (files.length) openImport(files);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragenter', onEnter); window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver); window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragenter', onEnter); window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver); window.removeEventListener('drop', onDrop);
    };
  }, []);
  const [calc, setCalc] = useState<Calc | null>(null);
  const [showErrs, setShowErrs] = useState(false);
  const errs = showErrs || calcOn ? parsed.errs : {};
  const hasErrs = Object.keys(parsed.errs).length > 0;

  function compute(): Calc | null {
    if (hasErrs) return null;
    const ts = Date.now();
    const fromRoute = !manual && !!rm;
    const r = computeEta({
      startMs: ts, milesRemaining: parsed.miles, mode, speedMph: parsed.speed,
      // Driving: Shift is taken as at least 3h longer than Drive (max 14h).
      // Sleeper / Off Duty: the engine finishes the reset under way, then starts fresh.
      clocks: status === 'drive'
        ? { driveMin: parsed.drive!, shiftMin: Math.min(14 * 60, parsed.drive! + 180), cycleMin: parsed.cycle! }
        : { driveMin: 0, shiftMin: 0, cycleMin: parsed.cycle! },
      restingMin: status === 'drive' ? undefined : restMin,
      stops: { everyDriveMin: Number(stopEvery) * 60 || undefined, durationMin: Number(stopMin) || undefined },
      work: fromRoute ? work : [],
      traffic: rush && fromRoute ? zones : [],
    });
    return {
      r, resting: status !== 'drive',
      snap: {
        miles: parsed.miles,
        drive: status === 'drive' ? vals.drive.trim() || '0:00' : `${status === 'sleeper' ? 'SB' : 'OFF'} ${Math.floor(restMin / 60)}:${String(restMin % 60).padStart(2, '0')}`,
        cycle: vals.cycle.trim() || '70:00', mode,
      },
    };
  }

  function calculate() {
    setNow(Date.now());
    setShowErrs(true);
    if (hasErrs) {
      const first = (['miles', 'drive', 'cycle', 'speed'] as FieldKey[]).find((k) => parsed.errs[k]);
      if (first === 'miles' || first === 'speed') { setManualOpen(true); (document.querySelector('details.params') as HTMLDetailsElement | null)?.setAttribute('open', ''); }
      if (first === 'drive' || first === 'cycle') setFolded((f) => ({ ...f, hours: false }));
      window.setTimeout(() => document.getElementById(`f-${first}`)?.focus(), 30);
      return;
    }
    setCalcOn(true);
    setCalc(compute());
    setFolded({ route: !!(start && placed.length) || manual, hours: true });
    if (!wide) setSnap('half');
    // the answer comes into view (and the screen reader reads it from the live region)
    // (only the panel's own list scrolls: scrollIntoView would also shift the whole fixed layout)
    window.setTimeout(() => {
      const body = document.querySelector('.pbody'), res = document.querySelector('.result');
      if (!body || !res) return;
      const top = body.scrollTop + res.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
      body.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }, 60);
  }

  // after the first calculation the ETA follows every change by itself;
  // while a new route is on its way, the old ETA stays, marked "updating"
  const updating = calcOn && routeState === 'loading';
  useEffect(() => {
    if (!calcOn || routeState === 'loading') return;
    setCalc(compute());
  }, [calcOn, parsed, mode, stopEvery, stopMin, rush, status, restMin, work, zones, routeState]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    trip.set({ plan: calc ? { segments: calc.r.segments, etaMs: calc.r.etaMs, miles: calc.snap.miles, arrivals: calc.r.arrivals } : null });
  }, [calc]);

  // ---- saved ETAs ----
  const [saved, setSaved] = useState<SavedEta[]>(loadSaved);
  const [saveSheet, setSaveSheet] = useState(false);
  const [saveFx, setSaveFx] = useState<'' | 'shake' | 'saved'>('');
  const [broker, setBroker] = useState(false);
  const toast = useTrip((s) => s.toast);
  const [toastOpen, setToastOpen] = useState(false);
  const [toastUndo, setToastUndo] = useState(false);
  const say = (text: string, openSaved = false, undo = false) => {
    trip.set({ toast: text }); setToastOpen(openSaved); setToastUndo(undo);
    // a message with Undo stays longer, so there is time to press it
    window.setTimeout(() => trip.set((s) => (s.toast === text ? { toast: null } : {})), undo ? 9000 : 3500);
  };

  function onSave() {
    if (!calc) { setSaveFx('shake'); window.setTimeout(() => setSaveFx(''), 450); say(t.calcFirst); return; }
    setSaveSheet(true);
  }
  function saveToOrder(order: string) {
    if (!calc) return;
    const { r, snap: sn } = calc;
    const entry: SavedEta = {
      id: newId(), order: order.trim(), savedAtMs: Date.now(), etaMs: r.etaMs,
      resumeAtMs: r.resumeAtMs, needsRest: r.needsRest, needsRestart: r.needsRestart,
      mode: sn.mode, speedMph: r.speedMph, miles: sn.miles,
      drive: sn.drive, shift: '', cycle: sn.cycle, totalMin: r.totalMin, drivingMin: r.drivingMin,
    };
    const next = [entry, ...saved];
    setSaved(next); persistSaved(next);
    setSaveSheet(false);
    setSaveFx('saved');
    window.setTimeout(() => setSaveFx(''), 1600);
    say(t.savedTo(entry.order), true);
  }
  const recentOrders = useMemo(() => {
    const seen = new Set<string>(); const out: string[] = [];
    for (const s of [...saved].sort((a, b) => b.savedAtMs - a.savedAtMs)) {
      const k = s.order.toUpperCase();
      if (!seen.has(k)) { seen.add(k); out.push(s.order); }
      if (out.length >= 6) break;
    }
    return out;
  }, [saved]);

  // ---- panel: desktop side panel / phone bottom sheet ----
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      if (wide) trip.set({ inset: { left: open ? Math.round(r.right) : 0, bottom: 0 } }); // phones: set by the sheet itself
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    el.addEventListener('transitionend', report);
    return () => { ro.disconnect(); el.removeEventListener('transitionend', report); };
  }, [wide, open, snap]);

  const sheet = useSheetDrag(panelRef, snap, setSnap, !wide);
  const onField = (el: HTMLElement) => {
    if (!wide && snap !== 'full') { setSnap('full'); window.setTimeout(() => el.scrollIntoView({ block: 'center' }), 300); }
  };

  // ---- keyboard: one handler (see keys.ts) ----
  const [keysOpen, setKeysOpen] = useState(false);
  const keyRef = useRef<(a: KeyAction) => void>(() => {});
  keyRef.current = (a: KeyAction) => {
    const etaFirst = () => { say(t.needEta); };
    switch (a) {
      case 'focusAddress': {
        if (view !== 'trip') setView('trip');
        setFolded((f) => ({ ...f, route: false }));
        window.setTimeout(() => {
          const inputs = [...document.querySelectorAll<HTMLInputElement>('.panel .placeInput input')];
          (inputs.find((i) => !i.value.trim()) ?? inputs[0])?.focus();
        }, 0);
        break;
      }
      case 'newTrip': newTrip(); break;
      case 'calculate': if (view === 'trip') calculate(); break;
      case 'copy': if (calc) copyEta(); else etaFirst(); break;
      case 'save': onSave(); break;
      case 'broker': if (calc) setBroker(true); else etaFirst(); break;
      case 'stops': if (route) trip.set((s) => ({ showStops: !s.showStops })); else say(t.needRoute); break;
      case 'map': trip.set((s) => ({ layerFlip: s.layerFlip + 1 })); break;
      case 'fit': if (route) trip.set((s) => ({ fit: s.fit + 1 })); else say(t.needRoute); break;
      case 'help': setKeysOpen(true); break;
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const a = keyAction(e, { inField: isField(e.target), dialogOpen: !!document.querySelector('.overlay') });
      if (!a) return;
      e.preventDefault();
      keyRef.current(a);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // Escape: back from Saved / Settings (windows above them close first)
  useEscape(() => setView('trip'), view !== 'trip');

  const showStops = useTrip((s) => s.showStops);
  const field = (k: FieldKey, label: string, ph: string, opts?: { hint?: string; num?: boolean }) => (
    <label className={`field ${errs[k] ? 'invalid' : ''}`}>
      <span className="lbl">{label}{opts?.hint && <em>{opts.hint}</em>}</span>
      <input id={`f-${k}`} inputMode={opts?.num ? 'decimal' : 'text'} autoComplete="off" placeholder={ph} value={vals[k]}
        aria-invalid={!!errs[k]} aria-describedby={errs[k] ? `e-${k}` : undefined}
        onFocus={(e) => onField(e.target)} onChange={(e) => set(k, e.target.value)} />
      {errs[k] && <span className="fieldErr" id={`e-${k}`}><Icon name="warn" />{errs[k]}</span>}
    </label>
  );

  const speedShown = vals.speed.trim() || SPEED_PROFILES[mode];
  const eta = calc ? formatInTz(calc.r.etaMs, tz.iana, locale) : null;
  const load = useTrip((s) => s.load);
  const lastStop = placed[placed.length - 1];
  const lastWhere = whereOf(lastStop?.place ?? null);
  const lastDeadline = lastStop?.kind === 'delivery' ? deadlineOf(lastStop.info?.appt, lastWhere) : null;
  const deadline = lastDeadline !== null && lastStop?.info?.appt
    ? { ms: lastDeadline, label: t.deadline(t.kindDelivery, apptText(lastStop.info.appt, lastWhere, locale, t)) } : null;
  const verdict = calc ? verdictOf(calc.r, calc.resting, deadline?.ms ?? null) : null;
  const verdictBad = !!verdict?.bad;
  const verdictWords = verdict
    ? (verdict.lateMin !== null ? (verdict.lateMin > 0 ? t.lateBy(fmtDuration(verdict.lateMin, t)) : t.onTime)
      : verdict.later.length ? t.needRest(verdict.restart ? '34 h' : '10 h') : verdict.finishing ? t.finishingRestShort : t.hoursEnough)
    : '';
  function copyEta() {
    if (!calc) { say(t.needEta); return; }
    const text = `${load?.number ? `Load ${load.number}: ` : ''}ETA ${formatInTz(calc.r.etaMs, tz.iana, 'en-US')}`;
    void navigator.clipboard?.writeText(text).then(() => say(t.etaCopied), () => say(t.copyFailed));
  }
  const undoRef = useRef<(() => void) | null>(null);
  function fillFromImport({ stops, load: info }: { stops: RouteStop[]; load: LoadInfo }) {
    const before = trip.get();
    const prev = { stops: before.stops, load: before.load };
    // the truck location stays; old stops and load details are replaced (Undo puts them back)
    trip.set({ stops, load: info, plan: null, hi: null });
    undoRef.current = () => trip.set(prev);
    setImportIn(null);
    setCalcOn(false); setCalc(null); setFolded({ route: false, hours: false });
    say(t.filled, false, true);
  }
  function newTrip() {
    undoRef.current = clearRoute();
    setCalcOn(false); setCalc(null); setShowErrs(false); setFolded({ route: false, hours: false });
    say(t.tripCleared, false, true);
  }
  const routeReady = !!(start && placed.length) || manual;
  const showHours = routeReady || calcOn || vals.drive.trim() !== '' || status !== 'drive';
  // a route that is no longer complete opens its step again
  useEffect(() => { if (!routeReady && folded.route) setFolded((f) => ({ ...f, route: false })); }, [routeReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const activeStep = !routeReady ? 1 : !calc ? 2 : 3;
  const hoursLine = status === 'drive'
    ? `${t.stDrive} · Drive ${vals.drive.trim() || '0:00'} · Cycle ${vals.cycle.trim() || '70:00'}`
    : `${status === 'sleeper' ? t.stSleeper : t.stOff} · ${fmtDuration(restMin, t)} · Cycle ${vals.cycle.trim() || '70:00'}`;
  const routeSummary = useTrip(routeLine);
  const milesShown = manual ? vals.miles : rm ? String(Math.round(rm.miles)) : '';

  // the Calculate button: in the panel on desktop, pinned to the bottom of the screen on phones
  const footer = view === 'trip' && (
          <footer className="pfoot">
            <button className={`saveBtn ${calc ? 'ready' : ''} ${saveFx}`} onClick={onSave} aria-label={t.saveAria} title={keyHint(t.saveAria, 'S', isTouch())}>
              <img src="/fab.jpg" alt="" draggable={false} />
              <span className="saveBadge">{saveFx === 'saved' ? <Icon name="check" /> : <Icon name="save" />}</span>
            </button>
            {saveFx === 'saved' && <span className="saveFx" aria-hidden="true"><TruckSide /></span>}
            <button className="primary calcBtn" onClick={calculate} title={keyHint(t.calculate, isMac() ? '⌘ Enter' : 'Ctrl+Enter', isTouch())}>{t.calculate}</button>
          </footer>
  );

  return (
    <div className={`shell ${wide ? 'wide' : 'narrow'} ${open || !wide ? 'panelOpen' : 'panelClosed'}`}>
      {wide && !open && (
        <button className="panelOpenBtn" onClick={() => setOpen(true)} aria-label={t.showPanel} title={t.showPanel}>
          <Icon name="panel" /><span>HOS ETA</span>{eta && <b className="num">{splitZone(eta)[0]} <small>{splitZone(eta)[1]}</small></b>}
        </button>
      )}

      <aside ref={panelRef} className={`panel snap-${snap}`} aria-label="HOS ETA" hidden={wide && !open}>
        {!wide && (
          <div className="grip" {...sheet}>
            <button className="gripBar" onClick={() => setSnap(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'peek')}
              aria-label={snap === 'full' ? t.collapse : t.expand} aria-expanded={snap !== 'peek'}><span /></button>
            <div className="peek">
              {eta ? <b className="num">{splitZone(eta)[0]} <small>{splitZone(eta)[1]}</small></b> : <b className="muted">ETA —</b>}
              {milesShown && <span className="num">{milesShown} mi</span>}
              {calc && <span className={`pill ${verdictBad ? 'bad' : 'good'}`}><Icon name={verdictBad ? 'bed' : 'check'} />{verdictWords}</span>}
            </div>
          </div>
        )}
        <header className="phead">
          <div className="brand">
            <img src="/icon-64.png" alt="" width="28" height="28" />
            <div><b>HOS ETA</b><span className="num">{formatTimeInTz(now, tz.iana, locale)}</span></div>
          </div>
          <nav className="headBtns" aria-label="HOS ETA">
            <button className={`chipBtn ${view === 'saved' ? 'on' : ''}`} onClick={() => setView(view === 'saved' ? 'trip' : 'saved')} aria-pressed={view === 'saved'}>
              <Icon name="save" /><span>{t.saved}</span>{saved.length > 0 && <span className="count num">{saved.length}</span>}
            </button>
            <button className={`iconBtn ${view === 'settings' ? 'on' : ''}`} onClick={() => setView(view === 'settings' ? 'trip' : 'settings')}
              aria-pressed={view === 'settings'} title={t.settings} aria-label={t.settings}><Icon name="settings" /></button>
            {wide && <button className="iconBtn" onClick={() => setOpen(false)} title={t.hidePanel} aria-label={t.hidePanel}><Icon name="back" /></button>}
          </nav>
        </header>

        <div className="pbody">
          {view === 'trip' && (
            <>
              <Step n={1} title={t.step1} summary={routeSummary} folded={folded.route} active={activeStep === 1}
                onOpen={() => setFolded((f) => ({ ...f, route: false }))}>
                <RouteStep onField={onField} onImport={() => openImport()} onClear={newTrip} />
              </Step>

              {showHours && (
                <Step n={2} title={t.step2} summary={hoursLine} folded={folded.hours} active={activeStep === 2}
                  onOpen={() => setFolded((f) => ({ ...f, hours: false }))}>
                  <StatusPicker value={status} onChange={setStatus} />
                  {status === 'drive' ? (
                    <div className="row2">
                      {field('drive', t.driveLeft, '0:00', { hint: t.driveExplain })}
                      {field('cycle', t.cycleLeft, '70:00', { hint: t.cycleExplain })}
                    </div>
                  ) : (
                    <>
                      <RestPicker kind={status} minutes={restMin} onChange={setRestMin} cycleOut={parsed.cycle === 0} tz={tz.iana} now={now} />
                      {field('cycle', t.cycleLeft, '70:00', { hint: t.cycleExplain })}
                    </>
                  )}
                </Step>
              )}

              {(routeReady || calcOn || manualOpen) && (
                <details className="sect params">
                  <summary>
                    <span className="sumTitle">{t.more}</span>
                    <span className="sumVal">{t.moreHint}</span>
                    <Icon name="chevronDown" className="chev" />
                  </summary>
                  <h3>{t.moreSettings}</h3>
                  <div className="segmented" role="radiogroup" aria-label={t.moreSettings}>
                    {(['hurry', 'normal'] as Mode[]).map((m) => (
                      <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                        {m === 'hurry' ? 'Hurry' : 'Normal'} · <span className="num">{SPEED_PROFILES[m]} mph</span>
                      </button>
                    ))}
                  </div>
                  {field('speed', t.avgSpeed, String(SPEED_PROFILES[mode]), { hint: t.avgSpeedHint(SPEED_PROFILES[mode]), num: true })}
                  <button className={`switchRow ${rush ? 'on' : ''}`} onClick={() => setRush(!rush)} role="switch" aria-checked={rush}>
                    <Icon name="traffic" />
                    <span className="swText"><b>{t.rushToggle}</b><small>{t.rushHint}</small></span>
                    <span className="sw" aria-hidden="true"><i /></span>
                  </button>
                  {mode === 'normal' && (
                    <div className="row2">
                      <label className="field"><span className="lbl">{t.stopEvery}<em>{t.stopEveryHint}</em></span>
                        <input inputMode="decimal" value={stopEvery} onChange={(e) => setStopEvery(e.target.value)} /></label>
                      <label className="field"><span className="lbl">{t.stopLen}<em>{t.min}</em></span>
                        <input inputMode="numeric" value={stopMin} onChange={(e) => setStopMin(e.target.value)} /></label>
                    </div>
                  )}
                  {field('miles', t.milesLeft, rm ? String(Math.round(rm.miles)) : '0', { hint: rm ? ` · ${t.milesFromRoute}: ${Math.round(rm.miles)}` : ' mi', num: true })}
                  <RouteMore />
                  <button className="textBtn" onClick={() => setView('settings')}><Icon name="truck" />{t.truckSize}</button>
                </details>
              )}

              <div aria-live="assertive">{(showErrs || calcOn) && hasErrs && <div className="formErr" role="alert"><Icon name="warn" />{t.fixFields}</div>}</div>
              {calc && !hasErrs && (
                <section className={`step ${activeStep === 3 ? 'active' : ''}`} aria-label={t.step3}>
                  <div className="stepHead"><span className="stepNum">3</span><h2>{t.step3}</h2></div>
                  <ResultView r={calc.r} tzIana={tz.iana} resting={calc.resting} updating={updating} onBroker={() => setBroker(true)} onCopy={copyEta} deadline={deadline} />
                </section>
              )}
              {showStops && route && <StopsList />}
            </>
          )}
          {view === 'saved' && (
            <SavedView saved={saved} tz={tz.iana} onBack={() => setView('trip')}
              onDelete={(id) => { const next = saved.filter((s) => s.id !== id); setSaved(next); persistSaved(next); }}
              onCopy={(text) => { void navigator.clipboard?.writeText(text).then(() => say(t.copied), () => say(t.copyFailed)); }} />
          )}
          {view === 'settings' && (
            <SettingsView lang={lang} setLang={setLang} tzId={tz.id} setTz={(id) => { setTzId(id); ls.set('tz', id); }} onBack={() => setView('trip')} onKeys={() => setKeysOpen(true)} />
          )}
        </div>

        {wide && footer}
      </aside>
      {!wide && footer}

      {/* after the panel in the page order, so Tab reaches the form first; it is drawn underneath */}
      <main className="mapArea" aria-label="Map">
        <Suspense fallback={<div className="mapLoading" aria-busy="true"><TruckSide className="loading" /></div>}>
          <MapView />
        </Suspense>
        {!online && <div className="offline" role="status"><Icon name="offline" />{t.offlineBanner}</div>}
      </main>

      {keysOpen && <KeysHelp onClose={() => setKeysOpen(false)} />}
      {importIn && (
        <Suspense fallback={null}>
          <Importer input={importIn} hasRoute={placed.length > 0} onFill={fillFromImport} onClose={() => setImportIn(null)} />
        </Suspense>
      )}
      {dragging && !importIn && <div className="dropZone" aria-hidden="true"><span>{t.importDrop}</span></div>}
      {saveSheet && calc && (
        <SaveSheet etaLabel={formatInTz(calc.r.etaMs, tz.iana, locale)} recent={recentOrders} initial={load?.number ?? ''} onSave={saveToOrder} onClose={() => setSaveSheet(false)} />
      )}
      {broker && calc && (
        <BrokerSheet etaMs={calc.r.etaMs} tzId={tz.id} from={start ? cityState(start) : ''} to={placed.length ? cityState(placed[placed.length - 1].place!) : ''}
          onClose={() => setBroker(false)} onCopied={() => say(t.bkCopied)} />
      )}
      <div className="toastWrap" aria-live="polite">
        {toast && (
          <div className="toast" role="status">
            <span>{toast}</span>
            {toastOpen && <button onClick={() => { setView('saved'); trip.set({ toast: null }); if (!wide) setSnap('full'); }}>{t.open}</button>}
            {toastUndo && <button onClick={() => { undoRef.current?.(); undoRef.current = null; trip.set({ toast: null }); }}>{t.undo}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Phone: the panel is a sheet with three heights. Dragging works only on the grip / summary strip,
 * so the map underneath keeps its own gestures. The bar is also a button (keyboard, one tap).
 */
function useSheetDrag(ref: React.RefObject<HTMLElement>, snap: Snap, setSnap: (s: Snap) => void, active: boolean) {
  const drag = useRef<{ y0: number; t0: number; base: number; id: number; moved: boolean } | null>(null);
  const offsets = (): Record<Snap, number> => {
    const h = ref.current?.offsetHeight ?? window.innerHeight;
    const foot = document.querySelector<HTMLElement>('.shell.narrow > .pfoot')?.offsetHeight ?? 76;
    const grip = ref.current?.querySelector<HTMLElement>('.grip')?.offsetHeight ?? 80;
    return { full: 0, half: Math.max(0, h - Math.round(window.innerHeight * 0.5)), peek: Math.max(0, h - grip - foot) };
  };
  const place = (y: number, animate: boolean) => {
    const el = ref.current;
    if (!el) return;
    el.style.transition = animate ? '' : 'none';
    el.style.transform = `translate3d(0, ${y}px, 0)`;
    // how much of the map the sheet covers once it settles (the map frames routes above it)
    if (animate) trip.set({ inset: { left: 0, bottom: Math.max(0, Math.round(window.innerHeight - el.offsetTop - y)) } });
  };
  useLayoutEffect(() => {
    if (!active) { if (ref.current) { ref.current.style.transform = ''; ref.current.style.transition = ''; } return; }
    place(offsets()[snap], true);
    const onResize = () => place(offsets()[snap], false);
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); window.visualViewport?.removeEventListener('resize', onResize); };
  }, [snap, active]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved) return;
    const dy = e.clientY - d.y0;
    const v = dy / Math.max(1, performance.now() - d.t0); // px per ms: a flick moves one step
    const o = offsets();
    const y = d.base + dy;
    let next: Snap = (['full', 'half', 'peek'] as Snap[]).reduce((a, b) => (Math.abs(o[b] - y) < Math.abs(o[a] - y) ? b : a));
    if (v > 0.5) next = snap === 'full' ? 'half' : 'peek';
    if (v < -0.5) next = snap === 'peek' ? 'half' : 'full';
    if (next === snap) place(o[snap], true); else setSnap(next);
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      drag.current = { y0: e.clientY, t0: performance.now(), base: offsets()[snap], id: e.pointerId, moved: false };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      if (!d.moved) {
        if (Math.abs(e.clientY - d.y0) < 6) return;
        d.moved = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }
      place(Math.min(offsets().peek, Math.max(0, d.base + e.clientY - d.y0)), false);
    },
    onPointerUp: end,
    onPointerCancel: end,
    // a drag that ended on the bar must not also count as a tap
    onClickCapture: (e: React.MouseEvent) => { if (justDragged.current) { e.stopPropagation(); e.preventDefault(); } },
    onPointerUpCapture: () => { justDragged.current = !!drag.current?.moved; window.setTimeout(() => { justDragged.current = false; }, 0); },
  };
}
const justDragged = { current: false };

/** One of the three steps: full while being filled, one tappable line once done. */
function Step({ n, title, summary, folded, active, onOpen, children }: {
  n: number; title: string; summary: string; folded: boolean; active: boolean; onOpen: () => void; children: React.ReactNode;
}) {
  const { t } = useI18n();
  if (folded) {
    return (
      <button className="stepLine" onClick={onOpen} aria-expanded={false} aria-label={`${title}: ${summary}. ${t.edit}`}>
        <span className="stepNum done"><Icon name="check" /></span>
        <span className="stepText"><span className="stepTitle">{title}</span><span className="stepSum num">{summary}</span></span>
        <Icon name="chevronDown" className="chev" />
      </button>
    );
  }
  return (
    <section className={`step ${active ? 'active' : ''}`} aria-labelledby={`h-step${n}`}>
      <div className="stepHead"><span className="stepNum">{n}</span><h2 id={`h-step${n}`}>{title}</h2></div>
      {children}
    </section>
  );
}

/** Focus goes back where it was when a dialog closes. */
export function useReturnFocus() {
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    return () => { prev?.focus?.(); };
  }, []);
}

function SaveSheet(p: { etaLabel: string; recent: string[]; initial: string; onSave: (order: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  useReturnFocus();
  const [order, setOrder] = useState(p.initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  useEscape(p.onClose);
  const ok = order.trim().length > 0;
  return (
    <div className="overlay" onClick={p.onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="save-title" onClick={(e) => e.stopPropagation()}>
        <div className="dlgHead"><h2 id="save-title">{t.saveThisEta}</h2>
          <button className="iconBtn" onClick={p.onClose} aria-label={t.close} title={t.close}><Icon name="close" /></button></div>
        <div className="sheetEta num">{p.etaLabel}</div>
        <label className="field">
          <span className="lbl">{t.order}</span>
          <input ref={ref} value={order} autoComplete="off" autoCapitalize="characters" enterKeyHint="done"
            placeholder={t.orderNumber} onChange={(e) => setOrder(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && ok) p.onSave(order); }} />
        </label>
        {p.recent.length > 0 && (
          <div className="chips">
            {p.recent.map((o) => <button key={o} className={o === order ? 'on' : ''} aria-pressed={o === order} onClick={() => setOrder(o)}>{o}</button>)}
          </div>
        )}
        <button className="primary big" disabled={!ok} onClick={() => p.onSave(order)}><Icon name="save" />{t.save}</button>
      </div>
    </div>
  );
}

function SavedView(p: { saved: SavedEta[]; tz: string; onBack: () => void; onDelete: (id: string) => void; onCopy: (text: string) => void }) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const map = new Map<string, SavedEta[]>();
    const needle = q.trim().toUpperCase();
    for (const s of [...p.saved].sort((a, b) => b.savedAtMs - a.savedAtMs)) {
      const k = s.order.toUpperCase();
      if (needle && !k.includes(needle)) continue;
      const arr = map.get(k);
      if (arr) arr.push(s); else map.set(k, [s]);
    }
    return [...map.values()];
  }, [p.saved, q]);

  return (
    <section className="sect" aria-labelledby="h-saved">
      <div className="sectHead">
        <button className="iconBtn" onClick={p.onBack} aria-label={t.back} title={t.back}><Icon name="back" /></button>
        <h2 id="h-saved">{t.saved}</h2>
      </div>
      {p.saved.length === 0 ? (
        <div className="empty"><Icon name="save" /><b>{t.savedEmptyTitle}</b><span>{t.emptySaved.split('\n')[1]}</span></div>
      ) : (
        <>
          <label className="field search"><Icon name="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchOrder} aria-label={t.searchOrder} autoComplete="off" /></label>
          {groups.length === 0 && <div className="empty">{t.nothingFound}</div>}
          {groups.map((g) => (
            <div className="group" key={g[0].order.toUpperCase()}>
              <div className="gh"><b>{g[0].order}</b><span className="muted small">{t.etaCount(g.length)}</span></div>
              {g.map((s, i) => (
                <div className={`entry ${i === 0 ? 'latest' : ''}`} key={s.id}>
                  <div className="e1 num">{splitZone(formatInTz(s.etaMs, p.tz, locale))[0]} <small>{splitZone(formatInTz(s.etaMs, p.tz, locale))[1]}</small></div>
                  <div className="muted small">{t.savedAt(formatInTz(s.savedAtMs, p.tz, locale))}</div>
                  <div className="chips static">
                    <span className="num">{Math.round(s.miles)} mi</span>
                    <span>{s.mode === 'hurry' ? 'Hurry' : 'Normal'} · {s.speedMph} mph</span>
                    <span className="num">{t.onRoad(formatHHMM(s.drivingMin))}</span>
                    {s.needsRest && s.resumeAtMs && <span className="bad"><Icon name="bed" />{t.resumes(s.needsRestart ? t.seg.restart : t.seg.reset, formatTimeInTz(s.resumeAtMs, p.tz, locale))}</span>}
                  </div>
                  <div className="eActions">
                    <button className="secondary" onClick={() => p.onCopy(`${s.order}: ETA ${formatInTz(s.etaMs, p.tz, locale)}`)}><Icon name="copy" />{t.copy}</button>
                    <DeleteBtn onConfirm={() => p.onDelete(s.id)} />
                  </div>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function DeleteBtn({ onConfirm }: { onConfirm: () => void }) {
  const { t } = useI18n();
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const x = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(x); }, [armed]);
  return <button className={`secondary ${armed ? 'danger' : ''}`} onClick={() => (armed ? onConfirm() : setArmed(true))}><Icon name="trash" />{armed ? t.delSure : t.del}</button>;
}

function SettingsView({ lang, setLang, tzId, setTz, onBack, onKeys }: { lang: Lang; setLang: (l: Lang) => void; tzId: string; setTz: (id: string) => void; onBack: () => void; onKeys: () => void }) {
  const { t } = useI18n();
  const truck = useTrip((s) => s.truck);
  const setTruck = (p: Partial<TruckSpec>) => trip.set((s) => ({ truck: { ...s.truck, ...p } }));
  const num = (id: string, label: string, value: number, unit: string, min: number, max: number, apply: (v: number) => void, step = 1) => (
    <label className="field">
      <span className="lbl">{label}<em> · {unit}</em></span>
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} defaultValue={value} key={value}
        onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min && v <= max) apply(v); else e.target.value = String(value); }} />
    </label>
  );
  return (
    <section className="sect" aria-labelledby="h-settings">
      <div className="sectHead">
        <button className="iconBtn" onClick={onBack} aria-label={t.back} title={t.back}><Icon name="back" /></button>
        <h2 id="h-settings">{t.settings}</h2>
      </div>
      <h3>{t.language}</h3>
      <div className="segmented" role="radiogroup" aria-label={t.language}>
        {LANGS.map((l) => <button key={l.id} role="radio" aria-checked={l.id === lang} className={l.id === lang ? 'on' : ''} onClick={() => setLang(l.id)}>{l.label}</button>)}
      </div>
      <h3>{t.tzEta}</h3>
      <div className="segmented" role="radiogroup" aria-label={t.tzEta}>
        {TIMEZONES.map((z) => (
          <button key={z.id} role="radio" aria-checked={z.id === tzId} className={z.id === tzId ? 'on' : ''} onClick={() => setTz(z.id)}>
            <b>{z.id.toUpperCase()}</b> <small>{z.name}</small>
          </button>
        ))}
      </div>
      <h3>{t.truckTitle}</h3>
      <div className="row2">
        {num('tr-h', t.heightFt, +(truck.heightIn / 12).toFixed(2), 'ft', 7, 15, (v) => setTruck({ heightIn: Math.round(v * 12) }), 0.01)}
        {num('tr-w', t.widthIn, truck.widthIn, 'in', 84, 120, (v) => setTruck({ widthIn: v }))}
        {num('tr-l', t.lengthFt, truck.lengthFt, 'ft', 20, 120, (v) => setTruck({ lengthFt: v }))}
        {num('tr-g', t.weightLb, truck.weightLb, 'lb', 5000, 200000, (v) => setTruck({ weightLb: v }), 500)}
        {num('tr-a', t.axles, truck.axles, '#', 2, 12, (v) => setTruck({ axles: Math.round(v) }))}
      </div>
      <div className="muted small num">{Math.floor(truck.heightIn / 12)}′{truck.heightIn % 12}″ · {truck.widthIn}″ · {truck.lengthFt}′ · {truck.weightLb.toLocaleString('en-US')} lb · {truck.axles} axles</div>
      <button className={`switchRow ${truck.hazmat ? 'on' : ''}`} onClick={() => setTruck({ hazmat: !truck.hazmat })} role="switch" aria-checked={truck.hazmat}>
        <Icon name="warn" /><span className="swText"><b>{t.hazmat}</b></span><span className="sw" aria-hidden="true"><i /></span>
      </button>
      <div className="hint"><Icon name="info" />{t.truckNote}</div>
      <button className="textBtn" onClick={() => trip.set({ truck: DEFAULT_TRUCK })}><Icon name="retry" />{t.resetTruck}</button>
      <div className="muted small">{t.pureDriving(TRUCK_MPH)}</div>
      {!isTouch() && <button className="textBtn" onClick={onKeys}><Icon name="info" />{t.showKeys}</button>}
    </section>
  );
}

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The shortcut list (also opened from Settings). */
function KeysHelp({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  useEscape(onClose);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const label: Record<string, string> = {
    paste: t.keyPaste, focusAddress: t.keySlash, newTrip: t.keyNew, calculate: t.keyCalc, copy: t.keyCopy, save: t.keySave,
    broker: t.keyBroker, stops: t.keyStops, map: t.keyMap, fit: t.keyFit, help: t.keyHelp, esc: t.keyEsc,
  };
  const mac = isMac();
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog keysDlg" role="dialog" aria-modal="true" aria-labelledby="keys-title" onClick={(e) => e.stopPropagation()}>
        <div className="impHead">
          <h2 id="keys-title">{t.keysTitle}</h2>
          <button ref={ref} className="iconBtn" onClick={onClose} aria-label={t.close} title={t.close}>×</button>
        </div>
        <dl className="keysList">
          {KEY_LIST.map((k) => (
            <div key={k.action}>
              <dt>{k.keys.map((x) => <kbd key={x}>{x === 'Ctrl/⌘' ? (mac ? '⌘' : 'Ctrl') : x}</kbd>)}</dt>
              <dd>{label[k.action]}</dd>
            </div>
          ))}
        </dl>
        <p className="hint">{t.keysWork}</p>
      </div>
    </div>
  );
}
