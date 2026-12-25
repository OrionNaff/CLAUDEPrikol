/**
 * Small caches for routes, entry points and buildings.
 *
 * - `shared`: the same request asked twice at once is sent once; the network request is aborted only
 *   when every caller has given up on it.
 * - memory: answers of this session (any source).
 * - browser storage: a limited number of answers for a limited time, only where the source allows keeping them
 *   (the caller decides: HERE answers are never written here).
 */

interface Flight { p: Promise<unknown>; ac: AbortController; users: number }
const flights = new Map<string, Flight>();

const abortError = () => new DOMException('Aborted', 'AbortError');

export function shared<T>(key: string, run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  let f = flights.get(key);
  if (!f) {
    const ac = new AbortController();
    const nf: Flight = { p: Promise.resolve().then(() => run(ac.signal)), ac, users: 0 };
    nf.p.then(() => { if (flights.get(key) === nf) flights.delete(key); }, () => { if (flights.get(key) === nf) flights.delete(key); });
    flights.set(key, nf);
    f = nf;
  }
  const fl = f;
  fl.users++;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const onAbort = () => {
      if (done) return;
      done = true;
      if (--fl.users <= 0) { fl.ac.abort(); if (flights.get(key) === fl) flights.delete(key); }
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    fl.p.then(
      (v) => { if (done) return; done = true; fl.users--; signal?.removeEventListener('abort', onAbort); resolve(v as T); },
      (e) => { if (done) return; done = true; fl.users--; signal?.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

/** How many requests are in flight (tests). */
export const inFlight = () => flights.size;

// ---- memory ----

interface Mem { v: unknown; until: number }
const mem = new Map<string, Mem>();
const MEM_MAX = 80;

export function memGet<T>(key: string): T | undefined {
  const e = mem.get(key);
  if (!e) return undefined;
  if (e.until < Date.now()) { mem.delete(key); return undefined; }
  mem.delete(key); mem.set(key, e); // most recent last
  return e.v as T;
}

export function memPut(key: string, v: unknown, ttlMs: number) {
  mem.delete(key);
  mem.set(key, { v, until: Date.now() + ttlMs });
  while (mem.size > MEM_MAX) mem.delete(mem.keys().next().value as string);
}

// ---- browser storage: one entry per kind, oldest dropped first ----

interface Box { [key: string]: { at: number; v: unknown } }
const LS_PREFIX = 'hos.cache.v1.';

function readBox(kind: string): Box {
  try {
    const raw = localStorage.getItem(LS_PREFIX + kind);
    const b = raw ? JSON.parse(raw) : {};
    return b && typeof b === 'object' && !Array.isArray(b) ? b : {};
  } catch { return {}; }
}

export function storeGet<T>(kind: string, key: string, ttlMs: number): T | undefined {
  const e = readBox(kind)[key];
  if (!e || typeof e.at !== 'number' || Date.now() - e.at > ttlMs || e.at > Date.now() + 60_000) return undefined;
  return e.v as T;
}

/** Keeps at most `maxEntries` answers and `maxChars` of text for this kind. */
export function storePut(kind: string, key: string, v: unknown, ttlMs: number, maxEntries: number, maxChars: number) {
  try {
    const box = readBox(kind);
    const now = Date.now();
    for (const k of Object.keys(box)) if (now - box[k].at > ttlMs) delete box[k];
    box[key] = { at: now, v };
    let keys = Object.keys(box).sort((a, b) => box[a].at - box[b].at);
    while (keys.length > maxEntries) delete box[keys.shift()!];
    let text = JSON.stringify(box);
    while (text.length > maxChars && keys.length > 1) { delete box[keys.shift()!]; text = JSON.stringify(box); }
    if (text.length <= maxChars) localStorage.setItem(LS_PREFIX + kind, text);
  } catch { /* storage full or off: memory still works */ }
}

/** Tests and "reset": forget everything. */
export function clearCaches() {
  mem.clear();
  flights.clear();
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(LS_PREFIX)) keys.push(k); }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}
