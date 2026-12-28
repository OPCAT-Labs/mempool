import type { BlockExtended } from '../interfaces/node-api.interface';
import type { WebsocketResponse } from '../interfaces/websocket.interface';

const isId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{64}$/i.test(id);
const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

export function blockId(value: unknown): string | null {
  return isId(value) ? value.toLowerCase() : null;
}

export function usableHeader(block: BlockExtended): boolean {
  if (!isCount(block?.height) || !isId(block.id) || !isCount(block.timestamp) ||
      block.timestamp > 253402300799 || !isCount(block.size)) { return false; }
  const parent = block.previousblockhash;
  if (!block.height) { return parent === null || parent === undefined || parent === '0'.repeat(64); }
  return isId(parent) && parent.toLowerCase() !== block.id.toLowerCase();
}

// Normalize only at the boundary so every downstream link, comparison and
// lookup sees the same spelling. Preserve cached HTTP bodies and socket data.
function header(block: BlockExtended): BlockExtended | null {
  if (!usableHeader(block)) { return null; }
  const id = block.id.toLowerCase();
  const previousblockhash = block.previousblockhash?.toLowerCase() ?? block.previousblockhash;
  return id === block.id && previousblockhash === block.previousblockhash
    ? block : { ...block, id, previousblockhash };
}

// Keep a height lookup bound to both the resolved ID and the original route.
export function requestedBlock(raw: BlockExtended, hash: string, height?: number): BlockExtended | null {
  const block = header(raw);
  return block && block.id === blockId(hash) && (height === undefined || block.height === height)
    ? block : null;
}

function sameIdentity(a: BlockExtended, b: BlockExtended): boolean {
  return a.height === b.height && a.id === b.id &&
    (!a.height || a.previousblockhash === b.previousblockhash);
}

// Incremental messages can repeat the tip or extend it once. A different
// branch needs a full snapshot, even when the height stays the same.
export function feedNext(raw: BlockExtended, current: readonly BlockExtended[]): BlockExtended | null {
  const block = header(raw);
  if (!block) { return null; }
  const tip = current[0];
  if (!tip) { return block.height === 0 ? block : null; }
  if (block.height === tip.height) { return sameIdentity(block, tip) ? block : null; }
  if (block.height !== tip.height + 1 || block.previousblockhash !== tip.id ||
      current.some(row => row.id === block.id)) { return null; }
  return block;
}

export function usablePool(info: WebsocketResponse['mempoolInfo']): boolean {
  return isCount(info?.size) && isCount(info?.bytes);
}

// Full snapshots can arrive oldest-first (init-data) or newest-first (blocks).
// Check the displayed links, without assuming that the chain has six blocks.
export function feedWindow(blocks: readonly BlockExtended[], floor: number): BlockExtended[] | null {
  if (!Array.isArray(blocks) || !blocks.length) { return null; }
  const sorted: BlockExtended[] = [];
  for (const raw of blocks) {
    const block = header(raw);
    if (!block) { return null; }
    sorted.push(block);
  }
  sorted.sort((a, b) => b.height - a.height);
  if (sorted[0].height < floor) { return null; }
  const ids = new Set<string>();
  for (let i = 0; i < sorted.length; i++) {
    const block = sorted[i];
    if (ids.has(block.id)) { return null; }
    ids.add(block.id);
    if (i && (sorted[i - 1].height !== block.height + 1 || sorted[i - 1].previousblockhash !== block.id)) {
      return null;
    }
  }
  const oldest = sorted[sorted.length - 1];
  return oldest.height && ids.has(oldest.previousblockhash) ? null : sorted;
}

// Unlike socket snapshots, offsets in a page are meaningful. Verify them
// before sorting, and never infer a new boundary from a historical response.
export function blockPage(rows: readonly BlockExtended[], size: number, start = rows?.[0]?.height): BlockExtended[] | null {
  if (!Array.isArray(rows) || !isCount(start) || !isCount(size) || !size ||
      rows.length !== Math.min(size, start + 1)) { return null; }
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]?.height !== start - i) { return null; }
  }
  return feedWindow(rows, start);
}

// A response also carries pending transactions and fee estimates. Reject a
// stale or malformed batch before any one of its panels can be updated.
export function feedSnapshot(data: WebsocketResponse, floor: number, current: readonly BlockExtended[] = []): WebsocketResponse | null {
  const blocks = feedWindow(data?.blocks, floor);
  if (!blocks) { return null; }
  // Reorganizations can change the ID at a height. An already known ID
  // cannot acquire a different height or a different predecessor.
  if (current.length) {
    const known = new Map(current.map(block => [block.id, block]));
    for (const block of blocks) {
      const previous = known.get(block.id);
      if (previous && !sameIdentity(previous, block)) { return null; }
      const parent = known.get(block.previousblockhash);
      if (parent && parent.height !== block.height - 1) { return null; }
    }
  }
  const { mempoolInfo, fees, transactions } = data;
  if (mempoolInfo !== undefined && mempoolInfo !== null && !usablePool(mempoolInfo)) { return null; }
  if (fees && (!Number.isFinite(fees.minimumFee) || fees.minimumFee < 0)) { return null; }
  if (transactions !== undefined && transactions !== null && !Array.isArray(transactions)) { return null; }
  return { ...data, blocks };
}
