import { useEffect, useRef, useState } from 'react';
import { formatTimeInTz, formatDayInTz } from '@hos/engine';
import { fmtDuration, useI18n } from './i18n';
import { Icon } from './icons';

export type DriverStatus = 'sleeper' | 'off' | 'drive';
const ORDER: DriverStatus[] = ['sleeper', 'off', 'drive'];

const ICONS: Record<DriverStatus, JSX.Element> = { sleeper: <Icon name="bed" />, off: <Icon name="coffee" />, drive: <Icon name="wheel" /> };

/** Three statuses in one track; a pill slides (with a little spring) under the chosen one. */
export function StatusPicker({ value, onChange }: { value: DriverStatus; onChange: (s: DriverStatus) => void }) {
  const { t } = useI18n();
  const label: Record<DriverStatus, string> = { sleeper: t.stSleeper, off: t.stOff, drive: t.stDrive };
  const i = ORDER.indexOf(value);
  return (
    <div className="statusPick" role="radiogroup" aria-label={t.statusTitle} style={{ ['--i' as string]: i }}>
      <span className={`statusPill ${value}`} aria-hidden />
      {ORDER.map((s) => (
        <button key={s} role="radio" aria-checked={s === value} className={`${s} ${s === value ? 'on' : ''}`} onClick={() => onChange(s)}>
          <span className="stIcon">{ICONS[s]}</span>
          <span>{label[s]}</span>
        </button>
      ))}
    </div>
  );
}

const fmtH = (min: number) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`;

/** How long the driver has already been resting: big animated number, a slider with marks, +/- and quick picks. */
export function RestPicker({ kind, minutes, onChange, cycleOut, tz, now }: {
  kind: 'sleeper' | 'off'; minutes: number; onChange: (m: number) => void; cycleOut: boolean; tz: string; now: number;
}) {
  const { t, locale } = useI18n();
  const max = kind === 'sleeper' ? 600 : 34 * 60;
  const quick = kind === 'sleeper' ? [0, 120, 240, 420, 480, 600] : [0, 120, 300, 600, 1440, 2040];
  const v = Math.min(minutes, max);
  const pct = (v / max) * 100;

  // number rolls up/down instead of jumping
  const [shown, setShown] = useState(v);
  const raf = useRef(0);
  useEffect(() => {
    const from = shown, t0 = performance.now();
    cancelAnimationFrame(raf.current);
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 280);
      setShown(from + (v - from) * (1 - (1 - k) ** 3));
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps

  const goal = cycleOut ? 34 * 60 : 600;
  const left = Math.max(0, goal - v);
  const doneAt = now + left * 60_000;
  const status = left > 0
    ? (cycleOut ? t.restartLeft : t.restLeft)(fmtDuration(left, t), `${formatTimeInTz(doneAt, tz, locale)} ${formatDayInTz(doneAt, tz, locale)}`)
    : v >= 34 * 60 ? t.restartReady : t.restReady;

  return (
    <div className={`restPick ${kind}`}>
      <div className="rpHead">
        <span className="lbl">{kind === 'sleeper' ? t.inSleeper : t.inOff}</span>
        <div className="rpVal">
          <button className="rpBtn" onClick={() => onChange(Math.max(0, v - 30))} aria-label="−30 min">−</button>
          <b>{fmtH(shown)}<small>h</small></b>
          <button className="rpBtn" onClick={() => onChange(Math.min(max, v + 30))} aria-label="+30 min">+</button>
        </div>
      </div>
      <div className="rpTrack" style={{ ['--p' as string]: `${pct}%` }}>
        <div className="rpFill" />
        {kind === 'off' && <i className="rpMark" style={{ left: `${(600 / max) * 100}%` }}><span>10h</span></i>}
        <input type="range" min={0} max={max} step={15} value={v} onChange={(e) => onChange(Number(e.target.value))} aria-label={kind === 'sleeper' ? t.inSleeper : t.inOff} />
      </div>
      <div className="rpQuick">
        {quick.map((q) => <button key={q} className={q === v ? 'on' : ''} onClick={() => onChange(q)}>{fmtH(q)}</button>)}
      </div>
      <div key={left > 0 ? 'wait' : 'ready'} className={`rpStatus ${left > 0 ? 'wait' : 'ready'}`}>{status}</div>
    </div>
  );
}
