import type { Mode } from '@hos/engine';
import { cleanText } from './safe';

export interface SavedEta {
  id: string;
  order: string;
  savedAtMs: number;
  etaMs: number;
  resumeAtMs: number | null;
  needsRest: boolean;
  needsRestart: boolean;
  mode: Mode;
  speedMph: number;
  miles: number;
  drive: string;
  shift: string;
  cycle: string;
  totalMin: number;
  drivingMin: number;
}

const KEY = 'hos-eta.saved.v1';

// Storage is isolated here so it can be swapped for Capacitor Preferences / AsyncStorage.
export function loadSaved(): SavedEta[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    // only well-formed entries; text fields are plain text of limited length (React shows them as text)
    return Array.isArray(list)
      ? list.slice(0, 500).filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && Number.isFinite(x.etaMs) && Number.isFinite(x.savedAtMs))
        .map((x) => ({ ...x, order: cleanText(x.order, 80), drive: cleanText(x.drive, 8), shift: cleanText(x.shift, 8), cycle: cleanText(x.cycle, 8) }))
      : [];
  } catch {
    return [];
  }
}

export function persistSaved(list: SavedEta[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

export const newId = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);
