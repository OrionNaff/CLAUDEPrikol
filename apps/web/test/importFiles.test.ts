import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { docxText, unzipText, ZipError } from '../src/import/docx';
import { pdfPages, PdfError } from '../src/import/pdf';
import { parseRateCon } from '../src/import/rateCon';
import { DOCS, score } from './fixtures/rateCons';

const NOW = Date.UTC(2026, 11, 20, 18);
const file = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/files/${n}`, import.meta.url)));
const want = (id: string) => DOCS.find((d) => d.id === id)!.want;
const bad = (r: ReturnType<typeof parseRateCon>, id: string) => score(r, want(id)).filter(([, ok]) => !ok).map(([f]) => f);

describe('text PDF', () => {
  for (const id of ['single', 'columns', 'false-rates']) {
    it(`reads ${id}.pdf by position`, async () => {
      const { pages, close } = await pdfPages(pdfjs, file(`${id}.pdf`), { maxPages: 10 });
      const r = parseRateCon(pages.flatMap((p) => p.lines), NOW);
      await close();
      expect(bad(r, id)).toEqual([]);
      expect(r.stops[0].address!.at).toBeDefined(); // where it was read, for the highlight
    });
  }
  it('a page with almost no text is a scan', async () => {
    const { pages, close } = await pdfPages(pdfjs, file('false-rates-scan.pdf'), { maxPages: 10 });
    await close();
    expect(pages[0].chars).toBeLessThan(25);
  });
  it('too many pages and broken files give a clear reason', async () => {
    await expect(pdfPages(pdfjs, file('single.pdf'), { maxPages: 0 })).rejects.toMatchObject({ code: 'tooManyPages' });
    await expect(pdfPages(pdfjs, new TextEncoder().encode('%PDF-1.4 broken'), { maxPages: 10 })).rejects.toBeInstanceOf(PdfError);
  });
});

describe('DOCX', () => {
  for (const id of ['single', 'false-rates']) {
    it(`reads ${id}.docx`, async () => {
      const r = parseRateCon(await docxText(file(`${id}.docx`)), NOW);
      expect(bad(r, id)).toEqual([]);
    });
  }
  it('stops at the unpacked size limit (zip bombs)', async () => {
    await expect(unzipText(file('single.docx'), () => true, 100)).rejects.toBeInstanceOf(ZipError);
  });
  it('a broken file is refused', async () => {
    await expect(docxText(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))).rejects.toBeInstanceOf(ZipError);
  });
});
