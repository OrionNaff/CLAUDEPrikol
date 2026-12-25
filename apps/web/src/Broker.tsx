import { useEffect, useMemo, useRef, useState } from 'react';
import { useEscape } from './keys';
import { createPortal } from 'react-dom';
import { formatInTz, TIMEZONES } from '@hos/engine';
import { useI18n } from './i18n';
import { Icon } from './icons';
import { zoneOfPlace } from './states';

type Kind = 'late' | 'ontime';

/** Messages go to US brokers: always English, whatever the app language. */
function buildText(kind: Kind, loc: string, eta: string, dest: string): string {
  const where = loc.trim() || '[location]';
  const when = eta.trim() || '[ETA]';
  if (kind === 'late') {
    return `Hello team,

Based on the driver's current location in ${where}, he will miss his scheduled appointment.
His estimated time of delivery is ${when}.

If this ETA changes, we will keep you posted.`;
  }
  const to = dest.trim();
  return `Hello team,

The driver is currently in ${where} and is on schedule.
His approximate ETA${to ? ` to ${to}` : ''} is ${when}.

If anything changes, we will keep you posted.`;
}

/**
 * ETA message for the broker: first "late or on time?", then a ready text that fills itself
 * from the map (truck location, delivery) and the calculation (ETA), and can be edited and sent.
 */
export function BrokerSheet({ etaMs, tzId, from, to, onClose, onCopied }: {
  etaMs: number; tzId: string; from: string; to: string; onClose: () => void; onCopied: () => void;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState<Kind | null>(null);
  const [loc, setLoc] = useState(from);
  const [dest, setDest] = useState(to);
  // ETA in the delivery's own time zone when we can tell it from the state, else the app's zone
  const [zone, setZone] = useState(() => zoneOfPlace(to) ?? tzId);
  const iana = (TIMEZONES.find((z) => z.id === zone) ?? TIMEZONES[0]).iana;
  const autoEta = useMemo(() => formatInTz(etaMs, iana, 'en-US'), [etaMs, iana]);
  const [eta, setEta] = useState(autoEta);
  const etaTouched = useRef(false);
  useEffect(() => { if (!etaTouched.current) setEta(autoEta); }, [autoEta]);

  const auto = kind ? buildText(kind, loc, eta, dest) : '';
  const [text, setText] = useState('');
  const [edited, setEdited] = useState(false);
  useEffect(() => { if (!edited) setText(auto); }, [auto, edited]);

  useEscape(onClose);

  const subject = `${kind === 'late' ? 'Late update' : 'ETA update'}${dest ? ` – ${dest}` : ''}`;
  const enc = encodeURIComponent;
  async function copy() {
    try { await navigator.clipboard.writeText(text); onCopied(); } catch { window.prompt(t.copy, text); }
  }

  // Rendered on <body> so nothing on the page (the map card) can sit above it.
  return createPortal(
    <div className="overlay" onClick={onClose}>
      <div className="sheet broker" role="dialog" aria-modal="true" aria-label={t.bkOpen} onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <button className="iconBtn sheetClose" onClick={onClose} aria-label={t.close} title={t.close}><Icon name="close" /></button>
        {!kind ? (
          <div className="bkStep" key="pick">
            <div className="bkTitle">{t.bkQuestion}</div>
            <div className="bkChoice">
              <button className="late" onClick={() => setKind('late')}>
                <span className="bkIco"><Icon name="clock" /></span><b>{t.bkLate}</b><small>{t.bkLateSub}</small>
              </button>
              <button className="ontime" onClick={() => setKind('ontime')}>
                <span className="bkIco"><Icon name="check" /></span><b>{t.bkOnTime}</b><small>{t.bkOnTimeSub}</small>
              </button>
            </div>
          </div>
        ) : (
          <div className="bkStep" key="edit">
            <div className="bkHead">
              <button className="bkBack" onClick={() => { setKind(null); setEdited(false); }} aria-label={t.bkBack} title={t.bkBack}><Icon name="back" /></button>
              <span className={`bkTag ${kind}`}>{kind === 'late' ? t.bkLate : t.bkOnTime}</span>
              <div className="bkSwitch">
                <button className={kind === 'late' ? 'on late' : ''} onClick={() => { setKind('late'); setEdited(false); }}>Late</button>
                <button className={kind === 'ontime' ? 'on ontime' : ''} onClick={() => { setKind('ontime'); setEdited(false); }}>On time</button>
              </div>
            </div>

            <label className="field sm"><span className="lbl">{t.bkLocation}</span>
              <input value={loc} placeholder="Dallas, TX" onChange={(e) => { setLoc(e.target.value); setEdited(false); }} /></label>
            {kind === 'ontime' && (
              <label className="field sm"><span className="lbl">{t.bkDest}</span>
                <input value={dest} placeholder="Atlanta, GA" onChange={(e) => { setDest(e.target.value); setEdited(false); }} /></label>
            )}
            <label className="field sm"><span className="lbl">ETA</span>
              <input value={eta} onChange={(e) => { etaTouched.current = true; setEta(e.target.value); setEdited(false); }} /></label>
            <div className="bkZones">
              {TIMEZONES.map((z) => (
                <button key={z.id} className={z.id === zone ? 'on' : ''} onClick={() => { etaTouched.current = false; setZone(z.id); setEdited(false); }}>{z.name}</button>
              ))}
            </div>

            <label className="field bkText"><span className="lbl">{t.bkMessage}{edited && <em> · {t.bkEdited}</em>}</span>
              <textarea value={text} rows={8} onChange={(e) => { setText(e.target.value); setEdited(true); }} /></label>

            <div className="bkSend">
              <button className="primary" onClick={copy}><Icon name="copy" />{t.copy}</button>
              <a className="bkBtn tg" href={`https://t.me/share/url?url=%20&text=${enc(text)}`} target="_blank" rel="noreferrer"><Icon name="message" />Telegram</a>
              <a className="bkBtn wa" href={`https://wa.me/?text=${enc(text)}`} target="_blank" rel="noreferrer"><Icon name="message" />WhatsApp</a>
              <a className="bkBtn em" href={`mailto:?subject=${enc(subject)}&body=${enc(text)}`}><Icon name="message" />Email</a>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
