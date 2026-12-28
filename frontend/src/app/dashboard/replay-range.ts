import type { FeeSample } from './explorer-stats';

// Both endpoints are included. Missing rows and unknown fees must never read as zero.
export function replayRange(
  rows: FeeSample[],
  a: number,
  b: number
): { start: number; end: number; count: number; seconds: number; fees: number | null } | null {
  const lo = Math.min(a, b),
    hi = Math.max(a, b);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi >= rows.length) {
    return null;
  }
  const first = rows[lo],
    last = rows[hi];
  let sum = 0;
  let complete = true;
  for (let i = lo; i <= hi; i++) {
    const row = rows[i];
    if (row.avgHeight !== first.avgHeight + i - lo || !Number.isSafeInteger(row.avgFees) || row.avgFees < 0) {
      complete = false;
      break;
    }
    sum += row.avgFees;
  }
  return {
    start: first.avgHeight,
    end: last.avgHeight,
    count: hi - lo + 1,
    seconds: last.timestamp - first.timestamp,
    fees: complete && Number.isSafeInteger(sum) ? sum : null,
  };
}

export function feeKnown(row: FeeSample): boolean {
  return Number.isSafeInteger(row?.avgFees) && row.avgFees >= 0;
}

export function replayExtremes(rows: FeeSample[], intervals: Map<number, number> | null = null): [number, number] {
  let min = -1;
  let max = -1;
  let low = Infinity, high = -Infinity;
  for (const [i, row] of rows.entries()) {
    const value = intervals ? intervals.get(row.avgHeight) : feeKnown(row) ? row.avgFees : undefined;
    if (value === undefined) { continue; }
    if (value <= low) { min = i; low = value; }
    if (value >= high) { max = i; high = value; }
  }
  return [min, max];
}

export function replayStart(total: number, index: number, columns: number): number {
  return Math.max(0, Math.min(total - columns, index - Math.floor(columns / 2)));
}

export function replayNext(index: number, low: number, high: number, reverse: boolean): number {
  if (index < low || index > high) { return reverse ? high : low; }
  return reverse ? (index === low ? high : index - 1) : (index === high ? low : index + 1);
}

export function replayCsv(rows: FeeSample[], start: number, end: number, testnet: boolean): string {
  if (!replayRange(rows, start, end)) { return ''; }
  const result = ['network,height,block_time_utc,fee_sat,seconds_since_previous,fee_change_sat'];
  const lo = Math.min(start, end);
  for (let i = lo; i <= Math.max(start, end); i++) {
    const row = rows[i];
    const prev = i > lo && rows[i - 1].avgHeight === row.avgHeight - 1 ? rows[i - 1] : null;
    result.push([testnet ? 'testnet' : 'mainnet', row.avgHeight, new Date(row.timestamp * 1000).toISOString(),
      feeKnown(row) ? row.avgFees : '', prev ? row.timestamp - prev.timestamp : '',
      prev && feeKnown(prev) && feeKnown(row) ? row.avgFees - prev.avgFees : ''].join(','));
  }
  return result.join('\r\n');
}

// Block timestamps need not increase with height. Missing, out-of-order and
// non-adjacent predecessors have no valid duration, but a same-second pair does.
export function intervalReadings(rows: FeeSample[]): Map<number, number> {
  const seconds = new Map<number, number>();
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1], row = rows[i];
    const gap = row.timestamp - prev.timestamp;
    if (Number.isSafeInteger(prev.avgHeight) && row.avgHeight === prev.avgHeight + 1 &&
        Number.isSafeInteger(gap) && gap >= 0) {
      seconds.set(row.avgHeight, gap);
    }
  }
  return seconds;
}
