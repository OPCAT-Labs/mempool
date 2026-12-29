import type { OptimizedMempoolStats } from '../interfaces/node-api.interface';

function validSample(row: OptimizedMempoolStats): boolean {
  // Long periods contain interval averages, including fractional counts.
  return Number.isSafeInteger(row?.added) && row.added > 0 && row.added <= 8640000000000 &&
    Number.isFinite(row.count) && row.count >= 0 &&
    Number.isFinite(row.vbytes_per_second) && row.vbytes_per_second >= 0 &&
    Array.isArray(row.vsizes) && row.vsizes.length > 0 &&
    row.vsizes.every(size => Number.isFinite(size) && size >= 0);
}

/** Snapshots arrive newest first, sometimes several for the same second.
 * Keep a single coherent sample for both plots. These are not transactions. */
export function normalizeSnapshots(rows: OptimizedMempoolStats[]): OptimizedMempoolStats[] {
  if (!Array.isArray(rows)) { return []; }
  const byTime = new Map<number, OptimizedMempoolStats>();
  for (const row of rows) {
    if (validSample(row) && !byTime.has(row.added)) { byTime.set(row.added, row); }
  }
  return Array.from(byTime.values()).sort((a, b) => b.added - a.added);
}

export function appendLiveSample(history: OptimizedMempoolStats[], row: OptimizedMempoolStats): OptimizedMempoolStats[] {
  if (!validSample(row) || row.added < history[0]?.added) { return history; }
  const start = row.added - 7200;
  return [row, ...history.filter(point => point.added < row.added && point.added >= start)];
}

/** The last visible band is open-ended. Fold sparse higher bands into it,
 * including when all samples are too small to justify separate bands. */
export function feeBands(rows: OptimizedMempoolStats[], maxIndex: number): number[][][] {
  const bands: number[][][] = Array.from({ length: maxIndex + 1 }, () => []);
  for (const { added, vsizes } of rows) {
    for (let i = 0; i < maxIndex; i++) {
      bands[i].push([added * 1000, vsizes[i] ?? 0]);
    }
    let tail = 0;
    for (let i = maxIndex; i < vsizes.length; i++) { tail += vsizes[i]; }
    bands[maxIndex].push([added * 1000, tail]);
  }
  return bands;
}

export function movingAverage(points: number[][], width: number): number[][] {
  const result: number[][] = [];
  if (!Number.isInteger(width) || width < 1) { return result; }
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    sum += points[i][1];
    if (i >= width) { sum -= points[i - width][1]; }
    if (i + 1 >= width) {
      // A trailing window never attributes later activity to an earlier time.
      result.push([points[i][0], Math.max(0, sum / width)]);
    }
  }
  return result;
}
