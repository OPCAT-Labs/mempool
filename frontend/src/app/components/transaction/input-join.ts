import type { Transaction, Vin } from '@interfaces/electrs.interface';

export interface SpendRef {
  vin: number;
  from: Vin;
}

export interface SourceGroup {
  id: string;
  rows: SpendRef[];
  amount: number | null;
  bytes: number | null;
}

export function sharedInputs(tx: Transaction): SourceGroup[] {
  if (!Array.isArray(tx?.vin) || tx.vin.length < 2 || typeof tx.txid !== 'string' || !/^[a-f0-9]{64}$/i.test(tx.txid)) { return []; }
  const byId = new Map<string, SpendRef[]>();
  const seen = new Set<string>();
  for (const [vin, from] of tx.vin.entries()) {
    if (from?.is_coinbase !== false || typeof from.txid !== 'string' || !/^[a-f0-9]{64}$/i.test(from.txid) ||
      !Number.isInteger(from.vout) || from.vout < 0 || from.vout >= 0xffffffff) { return []; }
    const id = from.txid.toLowerCase();
    const key = id + ':' + from.vout;
    if (seen.has(key) || id === tx.txid.toLowerCase()) { return []; }
    seen.add(key);
    const rows = byId.get(id) ?? [];
    rows.push({ vin, from });
    byId.set(id, rows);
  }
  return Array.from(byId).filter(([, rows]) => rows.length > 1)
    .map(([id, rows]) => ({
      id, rows, amount: sumKnown(rows.map(r => r.from.prevout?.value)),
      bytes: sumKnown(rows.map(r => dataSize(r.from.prevout?.data))),
    }));
}

export function sumKnown(values: number[]): number | null {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger(total + value)) { return null; }
    total += value;
  }
  return total;
}

export function sat(value: number): number | null {
  return sumKnown([value]);
}

export function dataSize(hex: string): number | null {
  return typeof hex === 'string' && !(hex.length % 2) && !/[^a-f\d]/i.test(hex) ? hex.length / 2 : null;
}

export interface Conflict {
  row?: SpendRef;
  field: string;
}

export function firstConflict(group: SourceGroup, parent: Transaction): Conflict | null {
  if (typeof parent?.txid !== 'string' || parent.txid.toLowerCase() !== group.id) { return { field: 'txid' }; }
  if (!Array.isArray(parent.vout)) { return { field: 'vout' }; }
  for (const row of group.rows) {
    const before = row.from.prevout;
    const raw = parent.vout[row.from.vout];
    if (!before || !raw) { return { row, field: 'prevout' }; }
    if (sat(before.value) === null || before.value !== raw.value) { return { row, field: 'value' }; }
    if (dataSize(before.scriptpubkey) === null || typeof raw.scriptpubkey !== 'string' ||
        before.scriptpubkey.toLowerCase() !== raw.scriptpubkey.toLowerCase()) {
      return { row, field: 'scriptPubKey' };
    }
    if (dataSize(before.data) === null || typeof raw.data !== 'string' || before.data.toLowerCase() !== raw.data.toLowerCase()) {
      return { row, field: 'data' };
    }
  }
  return null;
}

export function heightGap(source: Transaction, tx: Transaction): number | null {
  const a = source?.status;
  const b = tx?.status;
  if (!a || !b || ![a,b].every(s => s.confirmed === true && Number.isSafeInteger(s.block_height) &&
    s.block_height >= 0 && /^[a-f0-9]{64}$/i.test(s.block_hash) && Number.isSafeInteger(s.block_time))) { return null; }
  const diff = b.block_height - a.block_height;
  if (diff === 0) { return a.block_time === b.block_time && a.block_hash === b.block_hash ? 0 : null; }
  return diff > 0 && a.block_hash !== b.block_hash ? diff : null;
}

export interface InputBook {
  received: number;
  sent: number;
  fee: number;
}

export function inputBook(tx: Transaction): InputBook | null {
  if (!Array.isArray(tx?.vin) || !tx.vin.length || !Array.isArray(tx.vout) || !tx.vout.length ||
      !tx.vin.every(i => i?.is_coinbase === false)) { return null; }
  const received = sumKnown(tx.vin.map(input => input.prevout?.value));
  const sent = sumKnown(tx.vout.map(output => output?.value));
  if (received === null || sent === null || sent > received) { return null; }
  return { received, sent, fee: received - sent };
}
