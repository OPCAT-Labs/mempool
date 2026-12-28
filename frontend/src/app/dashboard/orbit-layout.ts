interface OrbitEntry {
  txid: string;
  fee: number;
  value: number;
  vsize: number;
}
export function validSummary(rows: OrbitEntry[], count: number): boolean {
  if (!Array.isArray(rows) || !rows.length || rows.length !== count) {
    return false;
  }
  const seen = new Set<string>();
  return rows.every((row) => {
    if (
      !row ||
      typeof row.txid !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(row.txid) ||
      seen.has(row.txid.toLowerCase())
    ) {
      return false;
    }
    seen.add(row.txid.toLowerCase());
    return (
      [row.fee, row.value].every((v) => Number.isSafeInteger(v) && v >= 0) &&
      Number.isSafeInteger(row.vsize) &&
      row.vsize > 0
    );
  });
}

export type TxMetric = 'fee' | 'vsize' | 'value';

export interface ColumnSummary {
  total: number;
  peak: number;
  first: number;
}

// Summarize the entire block once. Paging changes the visible rows, never the scale.
export function columnSummary(rows: OrbitEntry[], key: TxMetric): ColumnSummary {
  const summary = { total: 0, peak: 0, first: 0 };
  rows.forEach((row, index) => {
    const value = row[key];
    summary.total += value;
    if (value > summary.peak) {
      summary.peak = value;
      summary.first = index;
    }
  });
  return summary;
}

export function barWidth(value: number, peak: number): number {
  return peak > 0 ? Number(((value / peak) * 100).toFixed(3)) : 0;
}

// A zero or imprecise denominator cannot establish the share of the whole block.
export function transactionShare(value: number, total: number): number | null {
  return total > 0 && Number.isSafeInteger(total) ? Number(((value / total) * 100).toFixed(2)) : null;
}
