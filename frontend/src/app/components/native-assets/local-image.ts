const table = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function imageHex(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(Array.from(bytes.subarray(i, i + 8192), byte => table[byte]).join(''));
  }
  return chunks.join('');
}

export interface ByteDifference {
  at: number;
  local: string;
  original: string;
}

// Both strings are validated hex. Offsets are measured from the file, not the envelope.
export function firstDifference(local: string, original: string): ByteDifference | null {
  const size = Math.max(local.length, original.length);
  for (let i = 0; i < size; i++) {
    if (local[i] === original[i]) { continue; }
    const at = Math.floor(i / 2);
    return { at, local: local.slice(2 * at, 2 * at + 2) || '—', original: original.slice(2 * at, 2 * at + 2) || '—' };
  }
  return null;
}
