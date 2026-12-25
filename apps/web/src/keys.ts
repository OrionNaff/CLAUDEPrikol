/**
 * Keyboard shortcuts: one handler for the whole app.
 * Letters are found by the physical key (event.code), so they work in the Russian layout too;
 * "?" by the character itself. Letters are off while typing, with Ctrl / Cmd / Alt held, or with a window open.
 * Browser shortcuts are never taken (Ctrl/Cmd+V stays the browser's paste; the paste event opens the import).
 */
import { useEffect, useRef } from 'react';

export type KeyAction = 'focusAddress' | 'newTrip' | 'calculate' | 'copy' | 'save' | 'broker' | 'stops' | 'map' | 'fit' | 'help';

const LETTERS: Record<string, KeyAction> = {
  KeyN: 'newTrip', KeyC: 'copy', KeyS: 'save', KeyB: 'broker', KeyT: 'stops', KeyM: 'map', KeyF: 'fit',
};

/** The list shown in the help window, in this order. */
export const KEY_LIST: { keys: string[]; action: KeyAction | 'paste' | 'esc' }[] = [
  { keys: ['Ctrl/⌘', 'V'], action: 'paste' },
  { keys: ['/'], action: 'focusAddress' },
  { keys: ['N'], action: 'newTrip' },
  { keys: ['Ctrl/⌘', 'Enter'], action: 'calculate' },
  { keys: ['C'], action: 'copy' },
  { keys: ['S'], action: 'save' },
  { keys: ['B'], action: 'broker' },
  { keys: ['T'], action: 'stops' },
  { keys: ['M'], action: 'map' },
  { keys: ['F'], action: 'fit' },
  { keys: ['?'], action: 'help' },
  { keys: ['Esc'], action: 'esc' },
];

export interface KeyLike { code: string; key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean }

/** What a key press means, or null (then the browser keeps it). */
export function keyAction(e: KeyLike, ctx: { inField: boolean; dialogOpen: boolean }): KeyAction | null {
  if (e.repeat) return null;
  // Ctrl/Cmd+Enter: calculate, also from a field (the browser has no use for it here)
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter')) return ctx.dialogOpen ? null : 'calculate';
  if (e.ctrlKey || e.metaKey || e.altKey || ctx.inField || ctx.dialogOpen) return null;
  if (e.key === '?') return 'help';
  if (e.code === 'Slash' && !e.shiftKey) return 'focusAddress';
  if (e.shiftKey) return null;
  return LETTERS[e.code] ?? null;
}

/** Hint for a button's tooltip on desktop: "Copy ETA (C)". Nothing on touch screens. */
export const keyHint = (label: string, key: string, touch: boolean) => (touch ? label : `${label} (${key})`);

// ---- Escape: only the top window closes ----
const escStack: (() => void)[] = [];
let escBound = false;
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || !escStack.length) return;
  e.preventDefault();
  escStack[escStack.length - 1]();
}
/** A window registers its close; Esc calls the most recent one only. */
export function useEscape(close: () => void, on = true) {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!on) return;
    if (!escBound) { window.addEventListener('keydown', onEsc); escBound = true; }
    // the place in the stack is kept from opening; a re-render does not move a window to the top
    const fn = () => ref.current();
    escStack.push(fn);
    return () => { const i = escStack.lastIndexOf(fn); if (i >= 0) escStack.splice(i, 1); };
  }, [on]);
}
export const escapeOpen = () => escStack.length > 0;
