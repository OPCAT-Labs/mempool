import type { BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';

export type TrackingFilter = 'all' | 'matched' | 'rest';

export function selectTracked(source: TransactionStripped[], found: Map<string, BlockExtended>,
  mode: TrackingFilter, activeId: string | null, query: string): TransactionStripped[] {
  const needle = query.trim().toLowerCase();
  return source.filter(tx => {
    const id = tx.txid.toLowerCase();
    const block = found.get(id);
    if (activeId && block?.id !== activeId) { return false; }
    if (mode === 'matched' && !block || mode === 'rest' && block) { return false; }
    return !needle || id.includes(needle);
  });
}

export function trackingTotal(rows: TransactionStripped[], field: 'fee' | 'vsize'): number | null {
  let sum = 0;
  for (const row of rows) {
    const value = row[field];
    if (!Number.isSafeInteger(value) || value < (field === 'vsize' ? 1 : 0)) { return null; }
    sum += value;
    if (!Number.isSafeInteger(sum)) { return null; }
  }
  return sum;
}
