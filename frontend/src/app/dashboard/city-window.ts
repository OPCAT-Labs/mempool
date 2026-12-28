import type { BlockExtended } from '@interfaces/node-api.interface';

// Check display continuity only. The API remains responsible for consensus.
export function cityWindow(rows: BlockExtended[], anchor: number): BlockExtended[] {
  if (!Array.isArray(rows) || !Number.isSafeInteger(anchor) || anchor < 0) {
    return [];
  }
  const page = rows.slice(0, 6);
  if (page.length !== Math.min(6, anchor + 1)) {
    return [];
  }
  // Keep the order returned for this exact anchor. Sorting a damaged page
  // would change which block a saved slot points to.
  const seen = new Set<string>();
  for (let i = 0; i < page.length; i++) {
    const block = page[i];
    if (block?.height !== anchor - i || typeof block.id !== 'string' || !/^[0-9a-f]{64}$/i.test(block.id)) { return []; }
    const id = block.id.toLowerCase();
    const parent = block.previousblockhash;
    if (seen.has(id) || (i && page[i - 1].previousblockhash !== id)) { return []; }
    seen.add(id);
    if (typeof parent !== 'string') {
      if (block.height || (parent !== null && parent !== undefined)) { return []; }
    } else if (!/^[0-9a-f]{64}$/i.test(parent) || seen.has(parent.toLowerCase())) { return []; }
    const previousblockhash = parent?.toLowerCase() ?? parent;
    if (id !== block.id || previousblockhash !== parent) {
      page[i] = { ...block, id, previousblockhash };
    }
  }
  return page;
}
