import type { TransactionStripped } from '@interfaces/node-api.interface';

export function readEntries(txs: TransactionStripped[], count: number): TransactionStripped[] | null {
  if (!Array.isArray(txs) || !txs.length || txs.length !== count) {
    return null;
  }
  const ids = new Set<string>();
  for (const [index, tx] of txs.entries()) {
    if (typeof tx?.txid !== 'string' || !/^[a-f0-9]{64}$/i.test(tx.txid)) {
      return null;
    }
    const id = tx.txid.toLowerCase();
    if (ids.has(id) || (index > 0 && (!Number.isSafeInteger(tx.fee) || tx.fee < 0))) {
      return null;
    }
    ids.add(id);
  }
  return txs.slice(1);
}
