export interface DifferencePoint { offset: number; local: number; chain: number; }

export interface FileDifference extends DifferencePoint {
  counts: number[];
  count: number;
  points: Array<DifferencePoint | undefined>;
}

// Only called for the already verified, contiguous JPEG sample.
export function compareFile(bytes: Uint8Array, original: string): FileDifference | null {
  if (bytes.length * 2 !== original.length || !/^[a-f0-9]+$/i.test(original)) {
    throw new Error('Invalid byte range');
  }
  let first: FileDifference | null = null;
  for (let offset = 0; offset < bytes.length; offset++) {
    const chain = parseInt(original.slice(offset * 2, offset * 2 + 2), 16);
    if (bytes[offset] !== chain) {
      first ??= { offset, local: bytes[offset], chain, points: [], counts: Array(32).fill(0), count: 0 };
      first.count++;
      const index = Math.floor(offset * first.counts.length / bytes.length);
      first.counts[index]++;
      first.points[index] ??= { offset, local: bytes[offset], chain };
    }
  }
  return first;
}
