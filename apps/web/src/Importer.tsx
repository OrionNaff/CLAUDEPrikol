/**
 * Rate confirmation import: read on this device, review, then fill the route only when asked.
 * The document, its text, the rate and contacts live in this component's memory and are dropped on close.
 */
import { useEffect, useRef, useState } from 'react';
import { useEscape } from './keys';
import { useI18n } from './i18n';
import { blankStop, doubtful, formFrom, routeFrom, type Field, type Form, type FormStop } from './import/fill';
import { newStopId, type RouteStop } from './share';
import type { LoadInfo } from './trip';
import { lowerForOcr, parseRateCon, type Spot } from './import/rateCon';
import { readFiles, readText, ReadError, release, type ReadCode, type ReadResult } from './import/read';
import { isTouch } from './RoutePanel';

export interface ImportInput { n: number; files?: File[]; text?: string }

type Stage = { s: 'pick' } | { s: 'reading'; share: number; ocr: boolean } | { s: 'error'; code: ReadCode } | { s: 'review' };

export function Importer({ input, hasRoute, onFill, onClose }: {
  input: ImportInput; hasRoute: boolean; onFill: (r: { stops: RouteStop[]; load: LoadInfo }) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const [stage, setStage] = useState<Stage>({ s: 'pick' });
  const [doc, setDoc] = useState<ReadResult | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [sel, setSel] = useState<Spot | null>(null);
  const [showDoc, setShowDoc] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const docRef = useRef<ReadResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const drop = () => { release(docRef.current); docRef.current = null; setDoc(null); setForm(null); setSel(null); };

  async function run(files?: File[], text?: string) {
    abort.current?.abort();
    drop();
    const ac = new AbortController();
    abort.current = ac;
    setStage({ s: 'reading', share: 0, ocr: false });
    try {
      const r = text !== undefined ? readText(text)
        : await readFiles(files ?? [], (share, st) => { if (!ac.signal.aborted) setStage({ s: 'reading', share, ocr: st === 'ocr' || st === 'ocrLoad' }); }, ac.signal);
      if (ac.signal.aborted) { release(r); return; }
      docRef.current = r;
      setDoc(r);
      const rc = parseRateCon(r.lines);
      setForm(formFrom(r.ocr ? lowerForOcr(rc, r.lines) : rc));
      setStage({ s: 'review' });
    } catch (e) {
      if (ac.signal.aborted) return;
      setStage({ s: 'error', code: e instanceof ReadError ? e.code : 'broken' });
    }
  }

  // a new paste / drop while open replaces the document
  useEffect(() => {
    if (input.files?.length || input.text !== undefined) void run(input.files, input.text);
    else { abort.current?.abort(); drop(); setStage({ s: 'pick' }); }
  }, [input.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // closing: stop reading, free pictures, forget everything
  useEffect(() => () => { abort.current?.abort(); release(docRef.current); docRef.current = null; }, []);

  useEffect(() => { boxRef.current?.focus(); }, []);

  const close = () => { abort.current?.abort(); drop(); onClose(); };
  // a reading in progress: Esc cancels it first
  useEscape(() => { if (stage.s === 'reading') { abort.current?.abort(); setStage({ s: 'pick' }); } else close(); });

  const msg: Record<ReadCode, string> = {
    tooBig: t.importTooBig, tooManyPages: t.importTooMany, oldDoc: t.importOld, password: t.importLocked,
    empty: t.importEmpty, broken: t.importBroken, unknown: t.importType, canceled: t.importPasteHint,
  };

  const pickFiles = (list: FileList | null) => { if (list?.length) void run(Array.from(list)); };

  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const setStop = (key: number, patch: Partial<FormStop>) => setForm((f) => (f ? { ...f, stops: f.stops.map((s) => (s.key === key ? { ...s, ...patch } : s)) } : f));
  const edit = (fl: Field, value: string): Field => ({ ...fl, value, sure: true, options: undefined });

  const fieldRow = (label: string, fl: Field, onChange: (f: Field) => void, opts: { wide?: boolean; type?: string; id?: string } = {}) => (
    <label className={`impField${opts.wide ? ' wide' : ''}${fl.sure ? '' : ' doubt'}`}>
      <span className="impLabel">{label}{!fl.sure && <b className="impCheck" title={t.check}><i aria-hidden="true">!</i>{t.check}</b>}</span>
      <input
        type={opts.type ?? 'text'} value={fl.value} placeholder={t.notFound} id={opts.id}
        onFocus={() => setSel(fl.at ?? null)} onChange={(e) => onChange(edit(fl, e.target.value))}
        autoComplete="off" spellCheck={false}
      />
      {fl.options && fl.options.length > 1 && (
        <span className="impOpts" role="group" aria-label={t.otherOptions}>
          {fl.options.map((o) => <button type="button" key={o} className={o === fl.value ? 'on' : ''} onClick={() => onChange({ ...fl, value: o, sure: true, options: undefined })}>{o}</button>)}
        </span>
      )}
    </label>
  );

  const pages = doc?.pages.filter(Boolean) ?? [];
  const docView = (
    <div className="impDoc" aria-label={t.importTitle}>
      {pages.length ? doc!.pages.map((p, i) => p && (
        <div className="impPage" key={i}>
          <img src={p.url} alt={t.importPage(i + 1, doc!.pages.length)} />
          {sel && sel.page === i + 1 && <Mark spot={sel} />}
        </div>
      )) : (
        // text, DOCX: the text itself, the selected line marked
        <pre className="impText">{doc?.lines.map((l, i) => {
          const on = !!sel && sel.page === l.page && Math.abs(sel.y - l.y) < 1e-6 && l.x < 0;
          return <span key={i} className={on ? 'on' : undefined} ref={on ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}>{l.text}{'\n'}</span>;
        })}</pre>
      )}
    </div>
  );

  const nDoubt = form ? doubtful(form) : 0;

  return (
    <div className="overlay imp" onClick={close}>
      <div className={`dialog impDlg${stage.s === 'review' ? ' review' : ''}`} role="dialog" aria-modal="true" aria-labelledby="imp-title" tabIndex={-1} ref={boxRef} onClick={(e) => e.stopPropagation()}>
        <div className="impHead">
          <h2 id="imp-title">{t.importTitle}</h2>
          <button className="iconBtn" onClick={close} aria-label={t.close} title={t.close}>×</button>
        </div>
        <p className="impLocal"><i aria-hidden="true">🔒</i>{t.importLocal}</p>

        {stage.s === 'pick' && (
          <div className="impPick">
            <p>{t.importPasteHint}</p>
            <div className="impPickBtns">
              <button className="primary" onClick={() => fileRef.current?.click()}>{t.importChoose}</button>
              {isTouch() && <button className="ghost" onClick={() => camRef.current?.click()}>{t.camera}</button>}
            </div>
          </div>
        )}
        {stage.s === 'reading' && (
          <div className="impBusy" role="status" aria-live="polite">
            <p>{stage.ocr ? t.importOcr(Math.round(stage.share * 100)) : t.importReading}</p>
            <progress max={1} value={stage.ocr ? stage.share : undefined} />
            {stage.ocr && stage.share === 0 && <p className="hint">{t.ocrSlow}</p>}
            <button className="ghost" onClick={() => { abort.current?.abort(); setStage({ s: 'pick' }); }}>{t.cancel}</button>
          </div>
        )}
        {stage.s === 'error' && (
          <div className="impErr" role="alert">
            <p>{msg[stage.code]}</p>
            <button className="primary" onClick={() => fileRef.current?.click()}>{t.another}</button>
          </div>
        )}
        {stage.s === 'review' && form && (
          <div className="impBody">
            <button className="ghost impDocBtn" onClick={() => setShowDoc((v) => !v)} aria-expanded={showDoc}>{showDoc ? t.hideDoc : t.showDoc}</button>
            <div className={`impDocWrap${showDoc ? ' open' : ''}`}>{docView}</div>
            <div className="impForm">
              {fieldRow(t.fLoad, form.load, (load) => set({ load }), { id: 'imp-load' })}

              <h3 className="impSub">{t.fStops}</h3>
              {!form.stops.length && <p className="hint">{t.noStops}</p>}
              {form.stops.map((s, i) => (
                <fieldset className={`impStop ${s.kind}${s.picked ? ' picked' : ''}`} key={s.key}>
                  <legend>
                    <span className="impStopN">{i + 1}</span>
                    <select value={s.kind} aria-label={t.kindLabel} onChange={(e) => setStop(s.key, { kind: e.target.value as FormStop['kind'] })}>
                      <option value="pickup">{t.kindPickup}</option>
                      <option value="delivery">{t.kindDelivery}</option>
                    </select>
                    <button type="button" className="linkBtn" onClick={() => set({ stops: form.stops.filter((x) => x.key !== s.key) })}>{t.removeRow}</button>
                  </legend>
                  {s.kind === 'pickup' && (
                    <label className="impPicked"><input type="checkbox" checked={s.picked} onChange={(e) => setStop(s.key, { picked: e.target.checked })} />{t.pickedUp}</label>
                  )}
                  {fieldRow(t.fAddress, s.address, (address) => setStop(s.key, { address }), { wide: true })}
                  {fieldRow(t.fName, s.name, (name) => setStop(s.key, { name }), { wide: true })}
                  {fieldRow(`${t.fDate} / ${t.fTime}`, s.when, (when) => setStop(s.key, { when }), { wide: true })}
                  {fieldRow(t.fRef, s.ref, (ref) => setStop(s.key, { ref }))}
                  {fieldRow(t.fPhone, s.phone, (phone) => setStop(s.key, { phone }), { type: 'tel' })}
                </fieldset>
              ))}
              <div className="impAddRow">
                <button type="button" className="ghost" onClick={() => set({ stops: [...form.stops, blankStop('pickup')] })}>+ {t.kindPickup}</button>
                <button type="button" className="ghost" onClick={() => set({ stops: [...form.stops, blankStop('delivery')] })}>+ {t.kindDelivery}</button>
              </div>
              <p className="hint">{t.localTimeNote}</p>

              <div className="impGrid">
                {fieldRow(t.fRate, form.rate, (rate) => set({ rate }))}
                {fieldRow(t.fBrokerMiles, form.brokerMiles, (brokerMiles) => set({ brokerMiles }), { type: 'text' })}
                {fieldRow(t.fBroker, form.broker, (broker) => set({ broker }), { wide: true })}
                {fieldRow(t.fContact, form.contact, (contact) => set({ contact }))}
                {fieldRow(t.fPhone, form.phone, (phone) => set({ phone }), { type: 'tel' })}
                {fieldRow(t.fEmail, form.email, (email) => set({ email }), { type: 'email', wide: true })}
                {fieldRow(t.fWeight, form.weight, (weight) => set({ weight }))}
                {fieldRow(t.fTrailer, form.trailer, (trailer) => set({ trailer }))}
                {fieldRow(t.fCommodity, form.commodity, (commodity) => set({ commodity }), { wide: true })}
              </div>
            </div>
          </div>
        )}

        {stage.s === 'review' && form && (
          <div className="impFoot">
            {hasRoute && <p className="warnLine">{t.replaceWarn}</p>}
            {nDoubt > 0 && <p className="impDoubt"><b className="impCheck"><i aria-hidden="true">!</i>{t.check}</b> {nDoubt}</p>}
            <button className="primary big" disabled={!form.stops.some((s) => s.address.value.trim() || s.name.value.trim())} onClick={() => onFill(routeFrom(form, newStopId))}>{t.fillRoute}</button>
          </div>
        )}

        <input ref={fileRef} type="file" hidden multiple accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp,application/pdf,image/*,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} />
        <input ref={camRef} type="file" hidden accept="image/*" capture="environment" onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} />
      </div>
    </div>
  );
}

/** The selected field's place on the page picture (positions are 0..1 of the page). */
function Mark({ spot }: { spot: Spot }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // set from code: inline style attributes are blocked by the CSP
    el.style.left = `${Math.max(0, spot.x - 0.01) * 100}%`;
    el.style.top = `${Math.max(0, spot.y - 0.006) * 100}%`;
    el.style.width = `${Math.min(1, spot.w + 0.02) * 100}%`;
    el.style.height = `${(spot.h + 0.012) * 100}%`;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [spot]);
  return <i className="impMark" ref={ref} aria-hidden="true" />;
}
