/**
 * PDF pages: text with its position (so lines and columns survive), and a picture of each page for the
 * preview and for scanned pages. pdf.js is passed in (browser build in the page, legacy build in tests).
 * pdf.js 5 never evaluates code; document scripts are off and the scripting engine is not served.
 */
import type { Line } from './rateCon';
import { joinRows } from './rateCon';

type PdfJs = typeof import('pdfjs-dist');
export interface PdfPage { lines: Line[]; width: number; height: number; chars: number; render?: (scale: number) => Promise<HTMLCanvasElement> }

export class PdfError extends Error { constructor(public code: 'password' | 'broken' | 'tooManyPages') { super(code); } }

/** A page with less text than this is treated as a scan and read from its picture. */
export const SCAN_CHARS = 25;

export async function pdfPages(pdfjs: PdfJs, data: Uint8Array, opts: { maxPages: number; base?: string; signal?: AbortSignal }): Promise<{ pages: PdfPage[]; close: () => Promise<void> }> {
  const task = pdfjs.getDocument({
    data,
    enableXfa: false,
    useSystemFonts: false,
    stopAtErrors: false,
    ...(opts.base ? { wasmUrl: `${opts.base}pdf/`, standardFontDataUrl: `${opts.base}fonts/` } : {}),
  });
  opts.signal?.addEventListener('abort', () => void task.destroy(), { once: true });
  let doc;
  try { doc = await task.promise; } catch (e) {
    void task.destroy();
    if ((e as { name?: string }).name === 'PasswordException') throw new PdfError('password');
    throw new PdfError('broken');
  }
  if (doc.numPages > opts.maxPages) { void task.destroy(); throw new PdfError('tooManyPages'); }
  const pages: PdfPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    if (opts.signal?.aborted) break;
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const words: Line[] = [];
    let chars = 0;
    for (const it of tc.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const [, , , d, e, f] = it.transform as number[];
      const h = Math.abs(d) || it.height || 10;
      chars += it.str.trim().length;
      words.push({ text: it.str, page: n, x: e / vp.width, y: (vp.height - f - h * 0.8) / vp.height, w: it.width / vp.width, h: h / vp.height });
    }
    const render = typeof document === 'undefined' ? undefined : async (scale: number) => {
      const v = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(v.width); canvas.height = Math.round(v.height);
      await page.render({ canvas, viewport: v }).promise;
      return canvas;
    };
    pages.push({ lines: joinRows(words), width: vp.width, height: vp.height, chars, render });
  }
  return { pages, close: () => task.destroy() };
}
