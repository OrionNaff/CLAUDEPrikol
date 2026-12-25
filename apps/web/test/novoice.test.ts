import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-ignore plain JS module
import { SECURITY_HEADERS } from '../../../security/headers.mjs';

/** Voice input was removed on purpose: speech recognition and microphone access must not come back. */
const FORBIDDEN = /SpeechRecognition|webkitSpeech|getUserMedia|MediaRecorder|speechSynthesis|\bvoice(Parse|Input|Route)?\b|ruPlaces/i;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|m?js|css|html)$/.test(n) ? [p] : [];
  });
}

describe('no voice input', () => {
  it('source has no speech recognition or microphone code', () => {
    const src = files(join(__dirname, '../src'));
    expect(src.length).toBeGreaterThan(10);
    const bad = src.filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
  it('built bundle (when present) has none either', () => {
    const bad = files(join(__dirname, '../dist')).filter((f) => !/maplibre/.test(f) && FORBIDDEN.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
  it('the microphone is blocked for the site', () => {
    expect(SECURITY_HEADERS['Permissions-Policy']).toContain('microphone=()');
  });
});
