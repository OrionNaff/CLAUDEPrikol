/**
 * From the reading to the review form, and from the form to the route. Pure functions: nothing is
 * applied before the user presses "Fill in the route".
 */
import type { Appt } from '../apptTime';
import type { RouteStop } from '../share';
import type { LoadInfo } from '../trip';
import { parseWhen, SURE, type Found, type RateCon, type Spot } from './rateCon';

export interface Field { value: string; sure: boolean; at?: Spot; options?: string[] }
export interface FormStop { key: number; kind: 'pickup' | 'delivery'; name: Field; address: Field; when: Field; ref: Field; phone: Field; picked: boolean; appt?: Appt }
export interface Form {
  load: Field; rate: Field; brokerMiles: Field; broker: Field; contact: Field; phone: Field; email: Field;
  weight: Field; commodity: Field; trailer: Field; stops: FormStop[];
}

const f = <T,>(x?: Found<T>): Field => (x
  ? { value: String(x.value), sure: x.conf >= SURE, at: x.at, options: x.options?.map(String) }
  : { value: '', sure: true });
export const emptyField = (): Field => ({ value: '', sure: true });

let keyN = 0;
export function formFrom(rc: RateCon): Form {
  return {
    load: f(rc.load), rate: f(rc.rate), brokerMiles: f(rc.brokerMiles), broker: f(rc.broker), contact: f(rc.contact),
    phone: f(rc.phone), email: f(rc.email), weight: f(rc.weight), commodity: f(rc.commodity), trailer: f(rc.trailer),
    stops: rc.stops.map((s) => ({
      key: ++keyN, kind: s.kind, name: f(s.name), address: f(s.address), when: f(s.when), ref: f(s.ref), phone: f(s.phone),
      picked: false, appt: s.appt,
    })),
  };
}
export const blankStop = (kind: 'pickup' | 'delivery'): FormStop => ({
  key: ++keyN, kind, name: emptyField(), address: emptyField(), when: emptyField(), ref: emptyField(), phone: emptyField(), picked: false,
});

/** The user edited the date / time text: read it again (never guessed: no date -> no deadline). */
export function apptFromText(text: string, now = Date.now()): Appt | undefined {
  if (!text.trim()) return undefined;
  const dt = parseWhen(text);
  if (!dt.date && !dt.from && !dt.fcfs) return undefined;
  let date: Appt['date'] = null;
  if (dt.date) {
    let y = dt.date.y;
    if (!y) {
      const y0 = new Date(now).getUTCFullYear();
      y = [y0 - 1, y0, y0 + 1].sort((a, b) => Math.abs(Date.UTC(a, dt.date!.mo - 1, dt.date!.d) - now) - Math.abs(Date.UTC(b, dt.date!.mo - 1, dt.date!.d) - now))[0];
    }
    date = { y, mo: dt.date.mo, d: dt.date.d };
  }
  return { date, from: dt.from, to: dt.to, fcfs: dt.fcfs, text: text.trim() };
}

/** Fields marked "check" or offering a choice. */
export function doubtful(form: Form): number {
  const all: Field[] = [form.load, form.rate, form.brokerMiles, form.broker, form.contact, form.phone, form.email, form.weight, form.commodity, form.trailer,
    ...form.stops.filter((s) => !s.picked).flatMap((s) => [s.name, s.address, s.when, s.ref, s.phone])];
  return all.filter((x) => !x.sure || (x.options && x.options.length > 1)).length;
}

const DWELL = 120;
/**
 * New stops in document order. The truck location (route start) is not touched; pickups marked
 * "already picked up" are left out. Addresses go in as drafts: the address box runs its strict check,
 * picks a single clear match by itself, or lets the user choose.
 */
export function routeFrom(form: Form, newId: () => string, now = Date.now()): { stops: RouteStop[]; load: LoadInfo } {
  const kept = form.stops.filter((s) => !(s.kind === 'pickup' && s.picked) && (s.address.value.trim() || s.name.value.trim()));
  const stops: RouteStop[] = kept.map((s, i) => {
    const appt = s.when.value.trim() === (s.appt?.text ?? '').trim() && s.appt ? s.appt : apptFromText(s.when.value, now);
    const text = s.address.value.trim() || s.name.value.trim();
    return {
      id: newId(), place: null, kind: s.kind, dwellMin: i === kept.length - 1 ? 0 : DWELL,
      draft: { text, n: now + i },
      info: {
        ...(s.name.value.trim() ? { name: s.name.value.trim() } : {}),
        ...(s.phone.value.trim() ? { phone: s.phone.value.trim() } : {}),
        ...(s.ref.value.trim() ? { ref: s.ref.value.trim() } : {}),
        ...(appt ? { appt } : {}),
      },
    };
  });
  const miles = parseInt(form.brokerMiles.value.replace(/[^\d]/g, ''), 10);
  const load: LoadInfo = {
    ...(form.load.value.trim() ? { number: form.load.value.trim() } : {}),
    ...(miles > 0 ? { brokerMiles: miles } : {}),
    ...(form.broker.value.trim() ? { broker: form.broker.value.trim() } : {}),
    ...(form.phone.value.trim() ? { phone: form.phone.value.trim() } : {}),
    ...(form.email.value.trim() ? { email: form.email.value.trim() } : {}),
    ...(form.rate.value.trim() ? { rate: form.rate.value.trim() } : {}),
  };
  return { stops, load };
}
