/**
 * Text of a .docx (body, tables, headers, footers) without a library: the ZIP is read by hand and
 * unpacked with the browser's own DecompressionStream. Unpacked size is limited (zip bombs).
 */

export class ZipError extends Error {}

/** At most this much unpacked XML in all. */
export const DOCX_MAX_UNPACKED = 25 * 1024 * 1024;

interface Entry { name: string; method: number; csize: number; usize: number; offset: number }

function entries(buf: Uint8Array): Entry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // end of central directory: the last 0x06054b50 in the last 64 KB
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new ZipError('no zip directory');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  if (p === 0xffffffff || count > 5000) throw new ZipError('zip64 or too many files');
  const out: Entry[] = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) throw new ZipError('bad directory');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    out.push({ name: dec.decode(buf.subarray(p + 46, p + 46 + nlen)), method, csize, usize, offset });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel(); throw new ZipError('too big unpacked'); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

/** Unpacks the wanted files (as text). */
export async function unzipText(buf: Uint8Array, want: (name: string) => boolean, maxTotal = DOCX_MAX_UNPACKED): Promise<Map<string, string>> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = new Map<string, string>();
  let budget = maxTotal;
  for (const e of entries(buf)) {
    if (!want(e.name)) continue;
    if (e.usize > budget) throw new ZipError('too big unpacked');
    const h = e.offset;
    if (h + 30 > buf.length || dv.getUint32(h, true) !== 0x04034b50) throw new ZipError('bad entry');
    const start = h + 30 + dv.getUint16(h + 26, true) + dv.getUint16(h + 28, true);
    const raw = buf.subarray(start, start + e.csize);
    const data = e.method === 0 ? raw : e.method === 8 ? await inflate(raw, budget) : null;
    if (!data) throw new ZipError('unknown compression');
    budget -= data.length;
    out.set(e.name, new TextDecoder().decode(data));
  }
  return out;
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeXml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);

/** WordprocessingML -> lines; table cells are separated by a tab, so columns stay apart. */
export function wordXmlText(xml: string): string {
  let out = '';
  let inText = false, cellDepth = 0;
  const re = /<(\/?)(w:p|w:tr|w:tc|w:t|w:tab|w:br|w:cr)\b[^>]*?(\/?)>|([^<]+)|<[^>]*>/g;
  for (let m; (m = re.exec(xml));) {
    const [, close, tag, self, text] = m;
    if (text !== undefined) { if (inText) out += decodeXml(text); continue; }
    if (!tag) continue;
    if (tag === 'w:t') inText = !close && !self;
    else if (tag === 'w:tab' && !close) out += '\t';
    else if ((tag === 'w:br' || tag === 'w:cr') && !close) out += cellDepth ? ' ' : '\n';
    else if (tag === 'w:tc') { if (close) { cellDepth--; out += '\t'; } else if (!self) cellDepth++; }
    else if (tag === 'w:p' && close) out += cellDepth ? ' ' : '\n';
    else if (tag === 'w:tr' && close) out = out.replace(/\t$/, '') + '\n';
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Headers first, then the body, then footers (the letterhead usually lives in the header). */
export async function docxText(buf: Uint8Array): Promise<string> {
  const files = await unzipText(buf, (n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n));
  if (!files.has('word/document.xml')) throw new ZipError('not a docx');
  const pick = (re: RegExp) => [...files.entries()].filter(([n]) => re.test(n)).sort(([a], [b]) => a.localeCompare(b)).map(([, x]) => wordXmlText(x));
  return [...pick(/header/), wordXmlText(files.get('word/document.xml')!), ...pick(/footer/)].filter(Boolean).join('\n');
}
