import { isSystemRecord, userFee } from '@app/shared/transaction-fee';
import { hasSpendReference } from '@app/shared/spend-reference';
import type { Outspend, Transaction } from '@interfaces/electrs.interface';
import type { SearchItem } from './explorer-search.service';

export interface Point {
  txid: string;
  index: number;
  input: boolean;
}

export interface PointReceipt {
  point: Point;
  peer?: number;
  mismatch?: boolean;
  value?: number;
  spender?: { id: string; index: number; height?: number; block?: string };
  open?: boolean;
  system?: boolean;
  dataOutput?: boolean;
  height?: number;
  pending?: boolean;
  fee?: number;
  source?: { id: string; index: number };
}

export function pointOf(item: SearchItem): Point | null {
  if (item.route !== '/tx' || !/^[a-f\d]{64}$/i.test(item.id)) {
    return null;
  }
  const match = /^(?:trace=(?:ledger-)?)?v(in|out)(?:-|=)(0|[1-9]\d{0,8})$/.exec(item.fragment ?? '');
  return match ? { txid: item.id, index: Number(match[2]), input: match[1] === 'in' } : null;
}

function outspend(point: Point, tx: Transaction, rows?: Outspend[]): Partial<PointReceipt> {
  const next = Array.isArray(rows) && rows.length === tx.vout.length ? rows[point.index] : null;
  if (
    next?.spent === false &&
    !hasSpendReference(next) &&
    (next.status === undefined || next.status === null)
  ) {
    return { open: true };
  }
  if (
    next?.spent !== true ||
    typeof next.txid !== 'string' ||
    !/^[a-f\d]{64}$/i.test(next.txid) ||
    next.txid.toLowerCase() === point.txid ||
    !Number.isSafeInteger(next.vin) ||
    next.vin < 0 ||
    next.vin >= 0xffffffff
  ) {
    return {};
  }
  const height = next.status?.block_height;
  const origin = tx.status?.block_height;
  const confirmed =
    next.status?.confirmed === true &&
    Number.isSafeInteger(height) &&
    height >= 0 &&
    typeof next.status.block_hash === 'string' &&
    typeof tx.status?.block_hash === 'string' &&
    /^[a-f\d]{64}$/i.test(next.status.block_hash) &&
    tx.status?.confirmed === true &&
    Number.isSafeInteger(origin) &&
    origin >= 0 &&
    origin <= height &&
    /^[a-f\d]{64}$/i.test(tx.status.block_hash) &&
    (origin === height) === (tx.status.block_hash.toLowerCase() === next.status.block_hash.toLowerCase());
  const pending =
    next.status?.confirmed === false &&
    (height === undefined || height === null) &&
    (next.status.block_hash === undefined || next.status.block_hash === null) &&
    (next.status.block_time === undefined || next.status.block_time === null);
  if (!confirmed && !pending) {
    return {};
  }
  return {
    spender: {
      id: next.txid.toLowerCase(),
      index: next.vin,
      height: confirmed ? height : undefined,
      block: next.status.block_hash,
    },
  };
}

export function receipt(point: Point, tx?: Transaction, rows?: Outspend[]): PointReceipt {
  if (tx?.txid !== point.txid) {
    return { point };
  }
  const vin = point.input && Array.isArray(tx.vin) ? tx.vin[point.index] : undefined;
  const output = point.input ? vin?.prevout : Array.isArray(tx.vout) ? tx.vout[point.index] : undefined;
  const system = isSystemRecord(tx);
  const noPrevious = system && point.input && point.index === 0;
  if (
    point.input && !noPrevious &&
    (vin?.is_coinbase ||
      typeof vin?.txid !== 'string' ||
      !/^[a-f\d]{64}$/i.test(vin?.txid) ||
      vin.txid.toLowerCase() === point.txid ||
      !Number.isSafeInteger(vin.vout) ||
      vin.vout < 0)
  ) {
    return { point };
  }
  if (!noPrevious && (!Number.isSafeInteger(output?.value) || output.value < 0)) {
    return { point };
  }
  const height = tx.status?.block_height;
  const dataOutput = !point.input && output.scriptpubkey_type === 'op_return';
  return {
    point,
    system: system || undefined,
    dataOutput: dataOutput || undefined,
    value: noPrevious ? undefined : output.value,
    ...(!point.input && !dataOutput ? outspend(point, tx, rows) : {}),
    source: vin && !noPrevious ? { id: vin.txid.toLowerCase(), index: vin.vout } : undefined,
    fee: userFee(tx) ?? undefined,
    height:
      tx.status?.confirmed === true &&
      typeof tx.status.block_hash === 'string' &&
      Number.isSafeInteger(height) &&
      height >= 0 &&
      /^[a-f\d]{64}$/i.test(tx.status.block_hash)
        ? height
        : undefined,
    pending:
      tx.status?.confirmed === false &&
      (height === undefined || height === null) &&
      (tx.status.block_hash === undefined || tx.status.block_hash === null) &&
      (tx.status.block_time === undefined || tx.status.block_time === null),
  };
}

export function pairPoints(entries: PointReceipt[], transactions: (Transaction | null)[]): PointReceipt[] {
  for (const [i, input] of entries.entries()) {
    if (!input.source) {
      continue;
    }
    const spent = transactions[i]?.vin[input.point.index]?.prevout;
    for (const [j, output] of entries.entries()) {
      if (
        output.point.input ||
        input.source.id !== output.point.txid ||
        input.source.index !== output.point.index
      ) {
        continue;
      }
      const created = transactions[j]?.vout?.[output.point.index];
      const spend = output.spender;
      if (
        spend?.id !== input.point.txid ||
        spend.index !== input.point.index ||
        spend.height !== input.height ||
        ((input.height === undefined || input.height === null) && !input.pending) ||
        spend.block !== transactions[i].status?.block_hash ||
        input.value !== output.value ||
        typeof created?.scriptpubkey !== 'string' ||
        !/^(?:[a-f\d]{2})+$/i.test(created?.scriptpubkey) ||
        typeof spent?.scriptpubkey !== 'string' ||
        created.scriptpubkey.toLowerCase() !== spent.scriptpubkey.toLowerCase() ||
        typeof created.data !== 'string' ||
        created.data !== spent.data
      ) {
        input.mismatch = output.mismatch = true;
        continue;
      }
      input.peer ??= j;
      output.peer ??= i;
    }
  }
  for (const row of entries) {
    if (row.mismatch || entries[row.peer]?.mismatch) {
      row.mismatch = true;
      delete row.peer;
    }
  }
  return entries;
}

export interface PointTotals {
  inputs?: number | null;
  outputs?: number | null;
  count: number;
  loaded: number;
}

export function totals(rows: Iterable<PointReceipt>): PointTotals {
  const seen = new Set<string>();
  const result: PointTotals = { count: 0, loaded: 0 };
  for (const { point, value, system } of rows) {
    if (system && point.input) { continue; }
    const side = point.input ? 'inputs' : 'outputs';
    const key = point.txid + ':' + side + ':' + point.index;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.count++;
    if (value !== undefined && value !== null) {
      result.loaded++;
    }
    const subtotal = (result[side] ?? 0) + value;
    result[side] = result[side] !== null && Number.isSafeInteger(subtotal) ? subtotal : null;
  }
  return result;
}
