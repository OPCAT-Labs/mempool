import type { BlockExtended } from '@interfaces/node-api.interface';

export type Probe = 'pending' | 'unknown' | 'conflict' | 'loading' | 'reported';
export function nodeReading(
  value: { confirmed?: boolean; block_hash?: string; block_height?: number; block_time?: number } | null,
  blocks: BlockExtended[],
  read?: (id: string) => boolean
): Probe {
  if (
    value?.confirmed === false &&
    (value.block_height === undefined || value.block_height === null) &&
    (value.block_hash === undefined || value.block_hash === null) &&
    (value.block_time === undefined || value.block_time === null)
  ) {
    return 'pending';
  }
  if (
    value?.confirmed !== true ||
    typeof value.block_hash !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(value.block_hash) ||
    !Number.isSafeInteger(value.block_height) ||
    value.block_height < 0
  ) {
    return 'unknown';
  }
  // A missing summary does not contradict a node response.
  if (!blocks.length) {
    return 'unknown';
  }
  const b = blocks.find(
    (b) => b.height === value.block_height || b.id.toLowerCase() === value.block_hash.toLowerCase()
  );
  if (!b) {
    return 'reported';
  }
  if (
    b.id.toLowerCase() === value.block_hash.toLowerCase() &&
    b.height === value.block_height &&
    read &&
    !read(b.id)
  ) {
    return 'unknown';
  }
  return 'conflict';
}
