import type { Transaction } from '@interfaces/electrs.interface';

type FeeSource = Pick<Transaction, 'fee' | 'size' | 'vin'>;

// The OP_CAT API marks block record #0 using the Bitcoin-compatible input flag.
// Its reported zero is a placeholder, distinct from a zero-fee user transaction.
export function isSystemRecord(tx: Pick<Transaction, 'vin'>): boolean {
  return tx?.vin?.[0]?.is_coinbase === true;
}

export function userFee(tx: FeeSource): number | null {
  return !isSystemRecord(tx) && Number.isSafeInteger(tx?.fee) && tx.fee >= 0 ? tx.fee : null;
}

export function feePerByte(tx: FeeSource): number | null {
  const fee = userFee(tx);
  return fee !== null && Number.isSafeInteger(tx.size) && tx.size > 0 ? fee / tx.size : null;
}

export function totalUserFees(rows: readonly FeeSource[]): number | null {
  let total = 0;
  for (const row of rows) {
    if (isSystemRecord(row)) { continue; }
    const fee = userFee(row);
    if (fee === null) { return null; }
    total += fee;
    if (!Number.isSafeInteger(total)) { return null; }
  }
  return total;
}
