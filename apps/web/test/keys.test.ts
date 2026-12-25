import { describe, expect, it } from 'vitest';
import { keyAction, type KeyLike } from '../src/keys';

const k = (code: string, key: string, mods: Partial<KeyLike> = {}): KeyLike => ({ code, key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
const out = { inField: false, dialogOpen: false };
const field = { inField: true, dialogOpen: false };

describe('shortcuts', () => {
  it('letters by the physical key: English and Russian layouts give the same action', () => {
    const pairs: [string, string, string, string][] = [
      ['KeyN', 'n', 'т', 'newTrip'], ['KeyC', 'c', 'с', 'copy'], ['KeyS', 's', 'ы', 'save'], ['KeyB', 'b', 'и', 'broker'],
      ['KeyT', 't', 'е', 'stops'], ['KeyM', 'm', 'ь', 'map'], ['KeyF', 'f', 'а', 'fit'],
    ];
    for (const [code, en, ru, action] of pairs) {
      expect(keyAction(k(code, en), out)).toBe(action);
      expect(keyAction(k(code, ru), out)).toBe(action);
    }
  });
  it('"/" goes to the first empty address (Russian layout: the same key types ".")', () => {
    expect(keyAction(k('Slash', '/'), out)).toBe('focusAddress');
    expect(keyAction(k('Slash', '.'), out)).toBe('focusAddress');
  });
  it('"?" by the character (Shift+/ in English, Shift+7 in Russian)', () => {
    expect(keyAction(k('Slash', '?', { shiftKey: true }), out)).toBe('help');
    expect(keyAction(k('Digit7', '?', { shiftKey: true }), out)).toBe('help');
  });
  it('letters are off while typing, with Ctrl/Cmd/Alt, or with a window open', () => {
    expect(keyAction(k('KeyC', 'c'), field)).toBeNull();
    expect(keyAction(k('KeyC', 'с'), field)).toBeNull();
    expect(keyAction(k('KeyC', 'c', { ctrlKey: true }), out)).toBeNull(); // browser copy stays
    expect(keyAction(k('KeyV', 'v', { metaKey: true }), out)).toBeNull(); // browser paste stays
    expect(keyAction(k('KeyS', 's', { altKey: true }), out)).toBeNull();
    expect(keyAction(k('KeyN', 'n'), { inField: false, dialogOpen: true })).toBeNull();
    expect(keyAction(k('Slash', '/'), field)).toBeNull();
  });
  it('Ctrl/Cmd+Enter calculates, also from a field, not under a window', () => {
    expect(keyAction(k('Enter', 'Enter', { ctrlKey: true }), field)).toBe('calculate');
    expect(keyAction(k('Enter', 'Enter', { metaKey: true }), out)).toBe('calculate');
    expect(keyAction(k('Enter', 'Enter', { metaKey: true }), { inField: false, dialogOpen: true })).toBeNull();
    expect(keyAction(k('Enter', 'Enter'), field)).toBeNull();
  });
  it('held keys do not repeat actions; other keys are left to the browser', () => {
    expect(keyAction(k('KeyN', 'n', { repeat: true }), out)).toBeNull();
    expect(keyAction(k('KeyQ', 'q'), out)).toBeNull();
    expect(keyAction(k('F5', 'F5'), out)).toBeNull();
    expect(keyAction(k('KeyN', 'N', { shiftKey: true }), out)).toBeNull();
  });
});
