export type PoolOrder = 'height' | 'transactions' | 'feeSat' | 'bytes';

export interface PoolBlockRow {
  id: string;
  height: number;
  time: number | null;
  candidate: number | null;
  transactions: number | null;
  fees: string | null;
  feeSat: string | null;
  bytes: number | null;
  health: number | null;
}

export function poolReview(rows: PoolBlockRow[], order: PoolOrder, asc: boolean): {
  sorted: PoolBlockRow[];
  knownFees: bigint; knownTxs: bigint; bytes: bigint; missingFees: number; missingTxs: number; missingBytes: number; empty: number;
} {
  let knownFees = BigInt(0);
  let knownTxs = BigInt(0);
  let bytes = BigInt(0);
  let missingFees = 0;
  let missingTxs = 0;
  let missingBytes = 0;
  let empty = 0;
  for (const row of rows) {
    if (row.feeSat === null) { missingFees++; } else { knownFees += BigInt(row.feeSat); }
    if (row.transactions === null) { missingTxs++; } else { knownTxs += BigInt(row.transactions); }
    if (row.bytes === null) { missingBytes++; } else { bytes += BigInt(row.bytes); }
    if (row.transactions === 0) { empty++; }
  }
  // Keep the underlying page cursor in height order. Missing readings always
  // follow known readings, even when sorting in ascending order.
  const sorted = order === 'height' && !asc ? rows : [...rows].sort((left, right) => {
    const a = left[order];
    const b = right[order];
    if (a === b) { return right.height - left.height; }
    if (a === null) { return 1; }
    if (b === null) { return -1; }
    return (BigInt(a) < BigInt(b) ? -1 : 1) * (asc ? 1 : -1);
  });
  return { sorted, knownFees, knownTxs, bytes, missingFees, missingTxs, missingBytes, empty };
}

export function poolDelta(base: number | string | null, comparison: number | string | null): bigint | null {
  return base === null || comparison === null ? null : BigInt(comparison) - BigInt(base);
}

export function poolCsv(rows: PoolBlockRow[], network: string, pool: string): string {
  // Only internal network/slug values, validated identifiers and numeric
  // fields enter the export. Never include raw input or localized amounts.
  if (![network, pool].every(v => /^[a-z0-9][a-z0-9._-]*$/i.test(v))) { throw new Error('Invalid pool scope'); }
  const header = 'network,pool,height,hash,time_utc,user_transactions,fees_sat,bytes,btc_candidate_height';
  const records = rows.map(r => [network, pool, r.height, r.id, r.time === null ? '' : new Date(r.time).toISOString(),
    r.transactions, r.feeSat, r.bytes, r.candidate].join(','));
  return [header, ...records].join('\r\n');
}
