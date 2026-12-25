/**
 * What a paste or a drop means. Plain text pasted into a field stays in the field; a picture or a file
 * opens the import even from a field; long text pasted outside a field opens the import; short text does nothing.
 */
export type PasteAction = { kind: 'files'; files: File[] } | { kind: 'text'; text: string } | { kind: 'none' };

/** Text at least this long (or several lines) pasted outside a field is taken as a document. */
export const LONG_TEXT = 80;

export function isField(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null;
  if (!e || !e.tagName) return false;
  const tag = e.tagName.toLowerCase();
  return tag === 'textarea' || (tag === 'input' && !['button', 'checkbox', 'radio', 'range', 'submit', 'file', 'color'].includes((e as HTMLInputElement).type)) || tag === 'select' || !!e.isContentEditable;
}

export function pasteAction(data: { files: ArrayLike<File>; getData: (t: string) => string } | null, inField: boolean): PasteAction {
  if (!data) return { kind: 'none' };
  const files = Array.from(data.files ?? []).filter((f) => f.size > 0 || f.type);
  if (files.length) return { kind: 'files', files };
  if (inField) return { kind: 'none' };
  const text = data.getData('text/plain') ?? '';
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;
  if (text.trim().length >= LONG_TEXT || (lines >= 3 && text.trim().length >= 30)) return { kind: 'text', text };
  return { kind: 'none' };
}
