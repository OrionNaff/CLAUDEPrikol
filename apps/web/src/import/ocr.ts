/**
 * Text from pictures (screenshots, photos, scanned PDF pages) with Tesseract's classic engine
 * (legacy, OEM TESSERACT_ONLY; the LSTM engine is never loaded). Runs in a Web Worker; every file comes
 * from this site (/ocr/). The worker is ended after each document, which frees its memory.
 */
import type { Line } from './rateCon';
import { joinRows } from './rateCon';
import { OCR_BASE } from './base';

type T = typeof import('tesseract.js');
type Worker = import('tesseract.js').Worker;
type ImageLike = import('tesseract.js').ImageLike;
export interface Gray { data: Uint8ClampedArray; width: number; height: number }

// ---- picture clean-up (pure, works on RGBA pixels) ----
/**
 * Grey, background removed (uneven light, coloured paper, shadows: each pixel divided by the local
 * paper brightness), then contrast stretched. Returns RGBA again, so a canvas can show it.
 */
export function cleanPixels(img: Gray): Gray {
  const { width: W, height: H, data } = img;
  const g = new Uint8ClampedArray(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000;
  // dark background (white text on black, dark mode screenshots): invert
  let sum = 0;
  for (let i = 0; i < g.length; i += 7) sum += g[i];
  if (sum / Math.ceil(g.length / 7) < 110) for (let i = 0; i < g.length; i++) g[i] = 255 - g[i];
  // paper brightness per tile (90th percentile), smoothed between tiles
  const T = 48;
  const tw = Math.ceil(W / T), th = Math.ceil(H / T);
  const bg = new Float32Array(tw * th);
  const hist = new Uint32Array(256);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    hist.fill(0);
    let n = 0;
    for (let y = ty * T; y < Math.min(H, ty * T + T); y += 2) for (let x = tx * T; x < Math.min(W, tx * T + T); x += 2) { hist[g[y * W + x]]++; n++; }
    let c = 0, v = 255;
    for (let k = 255; k >= 0; k--) { c += hist[k]; if (c >= n * 0.1) { v = k; break; } }
    bg[ty * tw + tx] = Math.max(v, 60);
  }
  const out = new Uint8ClampedArray(W * H * 4);
  const vals = new Uint8ClampedArray(W * H);
  const h2 = new Uint32Array(256);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(th - 1, Math.max(0, y / T - 0.5)), y0 = Math.floor(fy), y1 = Math.min(th - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(tw - 1, Math.max(0, x / T - 0.5)), x0 = Math.floor(fx), x1 = Math.min(tw - 1, x0 + 1), wx = fx - x0;
      const b = (bg[y0 * tw + x0] * (1 - wx) + bg[y0 * tw + x1] * wx) * (1 - wy) + (bg[y1 * tw + x0] * (1 - wx) + bg[y1 * tw + x1] * wx) * wy;
      const v = Math.min(255, (g[y * W + x] * 255) / b);
      vals[y * W + x] = v; h2[v | 0]++;
    }
  }
  // stretch: darkest 1% -> black, paper -> white
  let lo = 0, c = 0;
  for (let k = 0; k < 256; k++) { c += h2[k]; if (c >= vals.length * 0.01) { lo = k; break; } }
  const hi = 250, span = Math.max(30, hi - lo);
  for (let i = 0, j = 0; i < vals.length; i++, j += 4) {
    const v = Math.max(0, Math.min(255, ((vals[i] - lo) * 255) / span));
    out[j] = out[j + 1] = out[j + 2] = v; out[j + 3] = 255;
  }
  return { data: out, width: W, height: H };
}

/** How much to scale a picture so text is big enough for the reader (small screenshots) but not huge. */
export function scaleFor(w: number, h: number): number {
  const long = Math.max(w, h);
  if (long < 1800) return Math.min(3, 2200 / long);
  if (long > 4200) return 4200 / long;
  return 1;
}

/** Browser: draw, scale and clean a picture into a canvas. */
export async function preparedCanvas(src: Blob | HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const bmp = src instanceof Blob ? await createImageBitmap(src, { imageOrientation: 'from-image' }) : src;
  const k = scaleFor(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  if ('close' in bmp) bmp.close();
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const clean = cleanPixels({ data: img.data, width: c.width, height: c.height });
  img.data.set(clean.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---- recognition ----
export interface OcrPage { lines: Line[]; conf: number; words: number; turn: number; /** words that look like real words or numbers and are read with confidence */ good: number }

/** Words with boxes -> our lines (0..1 of the picture) through the same row joiner as PDFs. */
/** `image` must already be upright for `turn` (see readPicture); `size` is its width and height. */
export async function readOnce(worker: Worker, image: ImageLike, page: number, turn: number, size: { w: number; h: number }): Promise<OcrPage> {
  // rotateAuto straightens a slight tilt (a phone photo); quarter turns are done on the picture itself
  const { data } = await worker.recognize(image, { rotateAuto: true }, { blocks: true, text: false });
  const lines: Line[] = [];
  let confSum = 0, n = 0, good = 0;
  const { w: W, h: H } = size;
  // the engine's own lines (it knows rows better than box centres do); a wide gap inside one is kept as a column edge
  for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
    const words: Line[] = [];
    for (const w of l.words) {
      const text = w.text.trim();
      if (!text) continue;
      confSum += w.confidence; n++;
      if (w.confidence >= 60 && /^[(#$]?(?:[A-Za-z][a-z]+|[A-Z]{2,}|\d[\d,./:-]*)[),.:;]?$/.test(text)) good++;
      words.push({ text, page, x: w.bbox.x0 / W, y: l.bbox.y0 / H, w: (w.bbox.x1 - w.bbox.x0) / W, h: (l.bbox.y1 - l.bbox.y0) / H, conf: w.confidence / 100 });
    }
    if (words.length) lines.push(...joinRows(words));
  }
  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  return { lines, conf: n ? confSum / n / 100 : 0, words: n, turn, good };
}

/**
 * Good reading = many clean words and numbers read with confidence (a sideways page gives many "words"
 * of mixed symbols, so plain confidence is not enough). Upright first; other turns only when that fails.
 */
const quality = (r: OcrPage) => r.good;
const fine = (r: OcrPage) => r.good >= 10 && r.good >= r.words * 0.55;
export type Turned = (turn: number) => Promise<{ image: ImageLike; w: number; h: number }>;
export async function readPicture(worker: Worker, turned: Turned, page: number, signal?: AbortSignal): Promise<OcrPage> {
  const up = await turned(0);
  let best = await readOnce(worker, up.image, page, 0, up);
  if (fine(best)) return best;
  for (const turn of [90, 270, 180]) {
    if (signal?.aborted) break;
    const t = await turned(turn);
    const r = await readOnce(worker, t.image, page, turn, t);
    if (quality(r) > quality(best) * 1.3) best = r;
    if (fine(best)) break;
  }
  return best;
}

/** Browser: the picture turned clockwise by a quarter turn or more (positions are then read on the turned picture). */
export function turnCanvas(c: HTMLCanvasElement, turn: number): HTMLCanvasElement {
  if (!turn) return c;
  const out = document.createElement('canvas');
  out.width = turn % 180 ? c.height : c.width; out.height = turn % 180 ? c.width : c.height;
  const ctx = out.getContext('2d')!;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(c, -c.width / 2, -c.height / 2);
  return out;
}

export { OCR_BASE };

/** Browser: a worker with the classic engine, everything from this site. */
export async function startWorker(onProgress: (p: number, stage: string) => void, base = OCR_BASE): Promise<Worker> {
  const tess: T = await import('tesseract.js');
  const worker = await tess.createWorker('eng', tess.OEM.TESSERACT_ONLY, {
    workerPath: `${base}worker.min.js`,
    corePath: base, // a folder: the worker picks the plain / SIMD build of the legacy core by itself
    langPath: base.replace(/\/$/, ''),
    workerBlobURL: false,
    legacyCore: true,
    legacyLang: true,
    gzip: true,
    logger: (m) => onProgress(m.progress ?? 0, m.status ?? ''),
  });
  // the engine's own notes ("Estimating resolution ...") stay out of the console
  await worker.setParameters({ debug_file: '/dev/null' });
  return worker;
}
