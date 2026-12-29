import type { Transaction } from '../interfaces/electrs.interface';
import type { TransactionStripped } from '../interfaces/node-api.interface';

function id(value: unknown): string | null {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : null;
}

// Keep the system record at position zero. An incomplete summary cannot
// establish positions, even if the current page would fit inside it.
export function blockOrder(rows: TransactionStripped[], count: number): TransactionStripped[] {
  if (!Array.isArray(rows) || rows.length !== count) { return []; }
  const seen = new Set<string>();
  const order: TransactionStripped[] = [];
  for (const tx of rows) {
    const txid = id(tx?.txid);
    if (!txid || seen.has(txid)) { return []; }
    seen.add(txid);
    order.push(txid === tx.txid ? tx : { ...tx, txid });
  }
  return order;
}

// Apply once to each REST batch, including extra batches loaded by the
// spend and data inspectors. Do not change the HTTP cache's spelling.
export function blockRecords(rows: Transaction[]): Transaction[] {
  if (!Array.isArray(rows)) { return []; }
  const records: Transaction[] = [];
  const seen = new Set<string>();
  for (const tx of rows) {
    const txid = id(tx?.txid);
    if (!txid || seen.has(txid) || !Array.isArray(tx.vin) || !Array.isArray(tx.vout) ||
        tx.vin.some(input => !input || typeof input !== 'object') ||
        tx.vout.some(output => !output || typeof output !== 'object')) { return []; }
    seen.add(txid);
    const status = tx.status;
    const hash = id(status?.block_hash);
    records.push({
      ...tx,
      txid,
      status: hash ? { ...status, block_hash: hash } : status,
      vin: tx.vin.map(input => ({ ...input, txid: id(input.txid) ?? input.txid })),
    });
  }
  return records;
}

export type RecordCheck = 'verified' | 'incomplete' | 'conflict' | 'invalid';

// A transaction status reflects the current index, whereas a summary refers
// to a specific block. Do not silently substitute one for the other.
export function checkBlockPage(rows: readonly Transaction[], order: readonly TransactionStripped[],
  block: {id: string; height: number; tx_count: number}, start: number, limit: number): RecordCheck {
  if (!Number.isSafeInteger(block.tx_count) || !Number.isSafeInteger(start) || start < 0 ||
      !Number.isSafeInteger(limit) || limit <= 0 || !rows?.length ||
      rows.length !== Math.min(limit, block.tx_count - start)) { return 'invalid'; }
  const ordered = order.length === block.tx_count;
  let result: RecordCheck = 'verified';
  for (let i = 0; i < rows.length; i++) {
    const tx = rows[i];
    const pos = start + i;
    if ((ordered && order[pos]?.txid !== tx.txid) ||
        tx.vin.some(input => typeof input.is_coinbase === 'boolean' && input.is_coinbase !== (pos === 0))) {
      return 'invalid';
    }
    const status = tx.status;
    const hasHash = status?.block_hash !== undefined && status.block_hash !== null;
    const hasHeight = status?.block_height !== undefined && status.block_height !== null;
    if (status?.confirmed !== true ||
        (hasHash && status.block_hash !== block.id) ||
        (hasHeight && status.block_height !== block.height)) {
      if (!ordered) { return 'invalid'; }
      result = 'conflict';
    } else if (!hasHash || !hasHeight) {
      if (!ordered) { return 'invalid'; }
      if (result !== 'conflict') { result = 'incomplete'; }
    }
  }
  return result;
}
