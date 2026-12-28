import type { TransactionStripped } from '@interfaces/node-api.interface';
import { readEntries } from './tx-index';

// Require a complete block for percentages. The first entry is the coinbase.
export function checkedRows(all: TransactionStripped[], count: number): TransactionStripped[] | null {
  const rows = readEntries(all, count);
  if (!rows) { return null; }
  let fees = 0;
  let size = 0;
  for (const tx of rows) {
    if (!Number.isSafeInteger(tx.vsize) || tx.vsize <= 0) { return null; }
    size += tx.vsize;
    fees += tx.fee;
    if (!Number.isSafeInteger(size) || !Number.isSafeInteger(fees)) { return null; }
  }
  return rows;
}
