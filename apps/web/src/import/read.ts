/**
 * One entry point for everything the user drops, pastes or picks: text, PDF, DOCX, pictures.
 * Everything happens in this browser tab; nothing is sent, logged or stored. The caller drops the result
 * (and revokes the preview URLs with `release`) when the dialog closes.
 */
import type { Line } from './rateCon';
import { textLines } from './rateCon';
import { OCR_BASE } from './base';

export const MAX_BYTES = 20 * 1024 * 1024;
export const MAX_PAGES = 10;

export type Kind = 'text' | 'pdf' | 'docx' | 'image' | 'doc' | 'unknown';
export type ReadCode = 'tooBig' | 'tooManyPages' | 'oldDoc' | 'password' | 'empty' | 'broken' | 'unknown' | 'canceled';
export class ReadError extends Error { constructor(public code: ReadCode) { super(code); } }

/** A page picture for the preview (blob: URL) and its size; positions in lines are 0..1 of it. */
export interface PagePic { url: string; w: number; h: number }
export interface ReadResult { lines: Line[]; pages: PagePic[]; ocr: boolean; kinds: Kind[] }
export type Progress = (share: number, stage: 'open' | 'ocrLoad' | 'ocr' | 'parse') => void;

/** By the first bytes, not the name (a renamed file is still read right). */
export function kindOf(head: Uint8Array, name = '', type = ''): Kind {
  const b = (i: number) => head[i];
  if (b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46) return 'pdf'; // %PDF
  if (b(0) === 0x50 && b(1) === 0x4b && (b(2) === 3 || b(2) === 5)) return /\.(docx)$/i.test(name) || !/\.(zip|xlsx|pptx|odt)$/i.test(name) ? 'docx' : 'unknown';
  if (b(0) === 0xd0 && b(1) === 0xcf && b(2) === 0x11 && b(3) === 0xe0) return 'doc'; // old Word (OLE)
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return 'image'; // PNG
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image'; // JPEG
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45) return 'image'; // WebP
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return 'image'; // GIF
  if (/\.doc$/i.test(name) || type === 'application/msword') return 'doc';
  if (/^text\//.test(type) || /\.(txt|text|csv|eml)$/i.test(name) || looksText(head)) return 'text';
  return 'unknown';
}
function looksText(h: Uint8Array): boolean {
  if (!h.length) return false;
  let bad = 0;
  for (const c of h) if (c === 0 || (c < 9) || (c > 13 && c < 32 && c !== 27)) bad++;
  return bad / h.length < 0.02;
}

const check = (signal?: AbortSignal) => { if (signal?.aborted) throw new ReadError('canceled'); };

/** Pasted or typed text. */
export function readText(text: string): ReadResult {
  if (!text.trim()) throw new ReadError('empty');
  return { lines: textLines(text), pages: [], ocr: false, kinds: ['text'] };
}

/**
 * Several files are pages of one document (two screenshots, a PDF and a photo of page 2):
 * read in order, page numbers continue. Limits apply to all of them together.
 */
export async function readFiles(files: File[], onProgress: Progress, signal?: AbortSignal): Promise<ReadResult> {
  if (!files.length) throw new ReadError('empty');
  const total = files.reduce((s, f) => s + f.size, 0);
  if (total > MAX_BYTES) throw new ReadError('tooBig');
  const out: ReadResult = { lines: [], pages: [], ocr: false, kinds: [] };
  const pictures: { page: number; src: Blob | HTMLCanvasElement }[] = [];
  let page = 0;
  try {
    onProgress(0, 'open');
    for (const f of files) {
      check(signal);
      const buf = new Uint8Array(await f.arrayBuffer());
      if (!buf.length) throw new ReadError('empty');
      const kind = kindOf(buf.subarray(0, 64), f.name, f.type);
      out.kinds.push(kind);
      if (kind === 'doc') throw new ReadError('oldDoc');
      if (kind === 'unknown') throw new ReadError('unknown');
      if (kind === 'text') {
        const text = new TextDecoder().decode(buf);
        page++;
        out.lines.push(...textLines(text).map((l) => ({ ...l, page })));
      } else if (kind === 'docx') {
        const { docxText, ZipError } = await import('./docx');
        let text: string;
        try { text = await docxText(buf); } catch (e) { throw e instanceof ZipError ? new ReadError('broken') : e; }
        page++;
        out.lines.push(...textLines(text).map((l) => ({ ...l, page })));
      } else if (kind === 'image') {
        if (++page > MAX_PAGES) throw new ReadError('tooManyPages');
        pictures.push({ page, src: f });
        const bmp = await createImageBitmap(f).catch(() => { throw new ReadError('broken'); });
        out.pages[page - 1] = { url: URL.createObjectURL(f), w: bmp.width, h: bmp.height };
        bmp.close();
      } else if (kind === 'pdf') {
        const [{ pdfPages, PdfError }, pdfjs] = await Promise.all([import('./pdf'), loadPdfJs()]);
        let doc;
        try { doc = await pdfPages(pdfjs, buf, { maxPages: MAX_PAGES - page, base: OCR_BASE, signal }); } catch (e) {
          if (e instanceof PdfError) throw new ReadError(e.code === 'password' ? 'password' : e.code === 'tooManyPages' ? 'tooManyPages' : 'broken');
          throw e;
        }
        try {
          for (const p of doc.pages) {
            check(signal);
            page++;
            // a picture of the page for the preview; scanned pages are read from a sharper one
            const scan = p.chars < SCAN_CHARS;
            const canvas = p.render ? await p.render(scan ? Math.min(3, 2400 / p.width) : Math.min(2, 1400 / p.width)) : null;
            if (canvas) {
              const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
              if (blob) out.pages[page - 1] = { url: URL.createObjectURL(blob), w: canvas.width, h: canvas.height };
            }
            if (scan && canvas) pictures.push({ page, src: canvas });
            else out.lines.push(...p.lines.map((l) => ({ ...l, page })));
          }
        } finally { await doc.close(); }
      }
    }
    if (pictures.length) {
      out.ocr = true;
      out.lines.push(...await ocrPictures(pictures, onProgress, signal, (page, pic) => {
        // a sideways photo was read turned: show it turned too, so highlights match
        if (out.pages[page - 1]) URL.revokeObjectURL(out.pages[page - 1].url);
        out.pages[page - 1] = pic;
      }));
    }
    check(signal);
    if (!out.lines.some((l) => l.text.trim())) throw new ReadError('empty');
    out.lines.sort((a, b) => a.page - b.page || (a.x < 0 ? 0 : a.y - b.y));
    return out;
  } catch (e) {
    release(out);
    if (e instanceof ReadError) throw e;
    if (signal?.aborted) throw new ReadError('canceled');
    throw new ReadError('broken');
  }
}

/** Frees the preview pictures. */
export function release(r: ReadResult | null) { for (const p of r?.pages ?? []) if (p) URL.revokeObjectURL(p.url); }

const SCAN_CHARS = 25;

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfJs() {
  pdfjsPromise ??= import('pdfjs-dist').then((m) => {
    m.GlobalWorkerOptions.workerSrc = `${OCR_BASE}pdf.worker.min.mjs`;
    return m;
  });
  return pdfjsPromise;
}

async function ocrPictures(pics: { page: number; src: Blob | HTMLCanvasElement }[], onProgress: Progress, signal: AbortSignal | undefined, turned: (page: number, pic: PagePic) => void): Promise<Line[]> {
  const { preparedCanvas, readPicture, startWorker, turnCanvas } = await import('./ocr');
  onProgress(0, 'ocrLoad');
  let cur = 0;
  const worker = await startWorker((p, stage) => {
    if (/loading|initializ/.test(stage)) onProgress(p, 'ocrLoad');
    // within one picture: the engine's own progress (a sideways picture may be read again, turned)
    else if (stage === 'recognizing text') onProgress(Math.min(0.99, (cur + p) / pics.length), 'ocr');
  });
  // Cancel ends the worker at once (frees its memory); every exit path ends it too
  const stop = () => void worker.terminate();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const lines: Line[] = [];
    for (let i = 0; i < pics.length; i++) {
      check(signal);
      cur = i;
      onProgress(i / pics.length, 'ocr');
      const up = await preparedCanvas(pics[i].src);
      const r = await readPicture(worker, async (turn) => {
        const c = turnCanvas(up, turn);
        return { image: c, w: c.width, h: c.height };
      }, pics[i].page, signal);
      lines.push(...r.lines);
      if (r.turn) {
        const c = turnCanvas(up, r.turn);
        const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
        if (blob) turned(pics[i].page, { url: URL.createObjectURL(blob), w: c.width, h: c.height });
        c.width = c.height = 0;
      }
      up.width = up.height = 0; // let the browser drop the pixels now
    }
    onProgress(1, 'ocr');
    return lines;
  } finally {
    signal?.removeEventListener('abort', stop);
    await worker.terminate().catch(() => {});
  }
}
