import type { Slice } from './packet-lens';

export interface PartByte {
  tx: number;
  offset: number;
  hex: string;
}

// Called only for a single continuous body that consumes the end of the data field.
export function sliceEnvelope(raw: string, start: number, body: Slice): {
  header: string; file: string; boundary: number;
} | null {
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(body?.start) || body.start < 1 ||
      !Number.isSafeInteger(body.size) || body.size < 1 || !raw || raw.length > 2097152 ||
      raw.length !== (body.start + body.size) * 2 || !Number.isSafeInteger(start + raw.length / 2) ||
      /[^0-9a-f]/i.test(raw)) { return null; }
  const hex = raw.toLowerCase();
  const boundary = start + body.start;
  return { header: hex.slice(0, 2 * body.start), file: hex.slice(2 * body.start), boundary };
}

export function edgeBytes(hex: string, start: number, tail: boolean, count: number): PartByte[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 6 || !Number.isSafeInteger(start) ||
      start < 0 || hex.length % 2 || !Number.isSafeInteger(start + hex.length / 2)) { return []; }
  const size = hex.length / 2;
  const length = Math.min(count, size);
  const from = tail ? size - length : 0;
  return Array.from({ length }, (_, i) => {
    const offset = from + i;
    return { tx: start + offset, offset, hex: hex.slice(offset * 2, offset * 2 + 2) };
  });
}

// The empty tag after the MIME push introduces one push of content.
export function bodyPush(header: string, tag: number, expected: number): {
  op: string; bytes: string[]; length: number; offset: number;
} | null {
  if (!Number.isSafeInteger(tag) || tag < 0 || header.length - 2 * tag > 12) { return null; }
  const raw = header.slice(2 * tag);
  if (!/^00(?:[a-f0-9]{2})+$/.test(raw)) { return null; }
  const code = parseInt(raw.slice(2, 4), 16);
  if (code < 1 || code > 78) { return null; }
  const width = code < 76 ? 0 : 2 ** (code - 76);
  if (raw.length !== 4 + 2 * width) { return null; }
  const bytes = raw.slice(width ? 4 : 2).match(/../g);
  const length = bytes.reduce((n, value, i) => n + parseInt(value, 16) * 256 ** i, 0);
  if (!length || length !== expected) { return null; }
  return { op: width ? 'PUSHDATA' + width : 'PUSHBYTES', bytes, length, offset: tag + 1 };
}

export function flipLowBit(envelope: string, offset: number): { hex: string; before: string; after: string } | null {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= envelope.length / 2) { return null; }
  const at = 2 * offset;
  const before = envelope.slice(at, at + 2);
  if (!/^[0-9a-f]{2}$/.test(before)) { return null; }
  const after = (parseInt(before, 16) ^ 1).toString(16).padStart(2, '0');
  return { before, after, hex: envelope.slice(0, at) + after + envelope.slice(at + 2) };
}

export interface ComparisonByte {
  computed: string;
  recorded: string;
  same: boolean;
}

export function compareDigest(computed: string, expected: string): ComparisonByte[] {
  if (![computed, expected].every(v => /^[a-f0-9]{64}$/.test(v))) { return []; }
  return Array.from({ length: 32 }, (_, i) => {
    const a = computed.slice(i * 2, i * 2 + 2);
    const b = expected.slice(i * 2, i * 2 + 2);
    return { computed: a, recorded: b, same: a === b };
  });
}
