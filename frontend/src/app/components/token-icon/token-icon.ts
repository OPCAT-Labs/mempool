/// <reference lib="es2022.intl" />

const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

function label(value: unknown): string {
  return typeof value === 'string' ? value.replace(/^[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069]+/u, '').trim() : '';
}

export function tokenMark(symbol: unknown, name: unknown): { label: string; initial: string } {
  const text = label(symbol) || label(name);
  if (!text) { return { label: 'CAT20', initial: '?' }; }
  // Older WebViews can still read a complete code point without splitting a surrogate pair.
  const first = graphemes?.segment(text).containing(0)?.segment ?? String.fromCodePoint(text.codePointAt(0));
  return { label: text, initial: first.normalize('NFC').toUpperCase() };
}

// Transactions can carry the full CAT metadata used by the token directory.
// Missing or unfamiliar formats still get the normal tracker image lookup.
export function mayHaveTokenIcon(metadata: unknown): boolean {
  return typeof metadata !== 'string' || !/^03636174(?:[\da-f]{2})+$/i.test(metadata) ||
    /6469636f6e/i.test(metadata);
}
