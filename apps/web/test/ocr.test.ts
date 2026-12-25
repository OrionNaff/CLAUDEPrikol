/**
 * Real text recognition in Node with the same classic (legacy) engine and language file the site serves.
 * Pictures are made from the made-up documents with macOS tools (see fixtures/files).
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorker, OEM, type Worker } from 'tesseract.js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { cleanPixels, readPicture, scaleFor } from '../src/import/ocr';
import { lowerForOcr, parseRateCon, SURE } from '../src/import/rateCon';
import { DOCS, score } from './fixtures/rateCons';
import { pdfPages } from '../src/import/pdf';

const NOW = Date.UTC(2026, 11, 20, 18);
const file = (n: string) => readFileSync(new URL(`./fixtures/files/${n}`, import.meta.url));
const want = (id: string) => DOCS.find((d) => d.id === id)!.want;
/**
 * Pictures are screen-resolution renders of made-up documents (macOS cupsfilter + qlmanage + sips);
 * "blurry" is the same picture shrunk to 40% and enlarged back. The browser also cleans and enlarges
 * pictures before reading (needs a canvas, so not here); that clean-up is tested below on pixels.
 */
/** PNG size from its header. */
const pngSize = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });
/**
 * Quarter turns: the browser turns its canvas (turnCanvas); here each turn is a copy made by sips -r,
 * so the choice of the upright reading is tested on real recognition.
 */
const turns = (name: string) => async (turn: number) => {
  // only the sideways picture has turned copies; the others are upright and stay as they are
  const turnedName = name.replace('.png', `-r${turn}.png`);
  const img = file(turn && existsSync(new URL(`./fixtures/files/${turnedName}`, import.meta.url)) ? turnedName : name);
  return { image: img, ...pngSize(img) };
};

let worker: Worker;
beforeAll(async () => {
  worker = await createWorker('eng', OEM.TESSERACT_ONLY, {
    langPath: fileURLToPath(new URL('../../../node_modules/@tesseract.js-data/eng/4.0.0', import.meta.url)),
    cacheMethod: 'none', legacyCore: true, legacyLang: true, gzip: true,
  });
}, 60000);
afterAll(async () => { await worker?.terminate(); });

export const results: Record<string, { ok: number; all: number; bad: string[] }> = {};
function check(id: string, name: string, r: ReturnType<typeof parseRateCon>) {
  const s = score(r, want(id));
  const bad = s.filter(([, ok]) => !ok).map(([f]) => f);
  results[name] = { ok: s.length - bad.length, all: s.length, bad };
  console.log(`OCR ${name}: ${s.length - bad.length}/${s.length} fields`, bad.join(', '));
  return { bad, share: (s.length - bad.length) / s.length };
}

describe('pictures (classic engine)', () => {
  it('good screenshot', async () => {
    const p = await readPicture(worker, turns('month-names.png'), 1);
    const { share } = check('month-names', 'png', parseRateCon(p.lines, NOW));
    expect(p.turn).toBe(0);
    // 12 of 14: the two misses are letters the engine misread ("Brig ton", a ZIP read as "6? 19")
    expect(share).toBeGreaterThanOrEqual(0.85);
  }, 60000);
  it('sideways photo is turned upright', async () => {
    const p = await readPicture(worker, turns('month-names-rotated.png'), 1);
    const { share } = check('month-names', 'rotated png', parseRateCon(p.lines, NOW));
    expect([90, 270]).toContain(p.turn);
    expect(share).toBeGreaterThanOrEqual(0.7);
  }, 120000);
  it('blurry picture: what it reads is reported, nothing invented', async () => {
    const p = await readPicture(worker, turns('month-names-blurry.png'), 1);
    const r = lowerForOcr(parseRateCon(p.lines, NOW), p.lines);
    const { share } = check('month-names', 'blurry png', r);
    expect(share).toBeGreaterThanOrEqual(0.25);
    // what is read wrong is not presented as sure: the misread load number is marked "check"
    console.log('blurry conf', JSON.stringify({ load: r.load, rate: r.rate, stops: r.stops.map((x) => [x.kind, x.address?.value, x.address?.conf]) }));
    if (r.load && r.load.value !== 'IG-1188') expect(r.load.conf).toBeLessThan(SURE);
  }, 120000);
  it('scanned PDF page', async () => {
    const { pages, close } = await pdfPages(pdfjs, new Uint8Array(file('false-rates-scan.pdf')), { maxPages: 10 });
    await close();
    expect(pages[0].chars).toBeLessThan(25);
    // in the browser the page is drawn by pdf.js; Node has no canvas, so the same picture is read from the PNG it was made of
    const p = await readPicture(worker, turns('false-rates-scan.png'), 1);
    const { share } = check('false-rates', 'scanned pdf', parseRateCon(p.lines, NOW));
    expect(share).toBeGreaterThanOrEqual(0.8);
  }, 120000);
});

describe('picture clean-up', () => {
  it('removes a grey, uneven background and keeps dark text dark', () => {
    const W = 96, H = 96, d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const paper = 140 + x; // light falls off to the left
      const ink = x % 12 < 2 && y > 40 && y < 56;
      const v = ink ? 30 : paper;
      d.set([v, v, v, 255], (y * W + x) * 4);
    }
    const out = cleanPixels({ data: d, width: W, height: H });
    expect(out.data[(10 * W + 5) * 4]).toBeGreaterThan(190); // left paper (was 145) becomes near white
    expect(out.data[(10 * W + 90) * 4]).toBeGreaterThan(235);
    expect(out.data[(48 * W + 48) * 4]).toBeLessThan(60); // ink stays black
  });
  it('small screenshots are enlarged, huge photos reduced', () => {
    expect(scaleFor(800, 400)).toBeGreaterThan(2);
    expect(scaleFor(2400, 1800)).toBe(1);
    expect(scaleFor(8000, 6000)).toBeLessThan(0.6);
  });
});
