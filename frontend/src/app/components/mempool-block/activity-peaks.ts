import type { OptimizedMempoolStats } from '../../interfaces/node-api.interface';

export type PeakMetric = 'count' | 'total_fee' | 'mempool_byte_weight';

interface ActivityBar {
  start: number;
  observations: OptimizedMempoolStats[];
  duplicateTimes: Set<number>;
  sample: OptimizedMempoolStats | null;
}

interface ActivityPeaks {
  end: number;
  bars: ActivityBar[];
  peak: number;
  max: number;
}

const intervals = 24;
// Four-digit ISO years. A millisecond timestamp mistaken for seconds would
// otherwise move the entire display window tens of thousands of years ahead.
const lastSecond = 253402300799;

function reading(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function observations(rows: readonly OptimizedMempoolStats[]): OptimizedMempoolStats[] {
  const samples: OptimizedMempoolStats[] = [];
  if (!Array.isArray(rows)) { return samples; }
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.added) || row.added <= 0 || row.added > lastSecond) { continue; }
    const count = reading(row.count);
    const total_fee = reading(row.total_fee);
    const mempool_byte_weight = reading(row.mempool_byte_weight);
    if (count === null && total_fee === null && mempool_byte_weight === null) { continue; }
    samples.push(count === row.count && total_fee === row.total_fee && mempool_byte_weight === row.mempool_byte_weight
      ? row : { ...row, count, total_fee, mempool_byte_weight });
  }
  // Different observations may share one second. Preserve the response order
  // for those readings and flag them in the interval instead of merging them.
  return samples.sort((a, b) => a.added - b.added);
}

function peaks(samples: OptimizedMempoolStats[], field: PeakMetric, step: number): ActivityPeaks | null {
  if (!samples.length || !Number.isSafeInteger(step) || step < 1 || intervals * step > lastSecond) { return null; }
  // A missing reading must not shift just one metric to an older time range.
  const end = samples[samples.length - 1].added;
  const bars: ActivityBar[] = Array.from({ length: intervals }, (_, index) => ({
    start: end - (intervals - index) * step, observations: [], duplicateTimes: new Set<number>(), sample: null,
  }));
  let peak = -1;
  for (const row of samples) {
    // Every interval is (start, start + step], including the final observation.
    const index = intervals - 1 - Math.floor((end - row.added) / step);
    if (index < 0 || row[field] === null) { continue; }
    const bar = bars[index];
    if (bar.observations[bar.observations.length - 1]?.added === row.added) {
      bar.duplicateTimes.add(row.added);
    }
    bar.observations.push(row);
    if (!bar.sample || row[field] > bar.sample[field]) { bar.sample = row; }
    if (peak < 0 || row[field] > bars[peak].sample[field]) { peak = index; }
  }
  // A sampled zero needs a non-zero scale. An unsampled interval has no peak.
  return peak < 0 ? null : { end, bars, peak, max: bars[peak].sample[field] || 1 };
}

export function activityPeaks(rows: readonly OptimizedMempoolStats[], field: PeakMetric, step: number): ActivityPeaks | null {
  return peaks(observations(rows), field, step);
}

export function activityMetrics(rows: readonly OptimizedMempoolStats[], step: number): Record<PeakMetric, ActivityPeaks | null> {
  const samples = observations(rows);
  return {
    count: peaks(samples, 'count', step),
    total_fee: peaks(samples, 'total_fee', step),
    mempool_byte_weight: peaks(samples, 'mempool_byte_weight', step),
  };
}

export function activityCsv(rows: readonly OptimizedMempoolStats[]): string {
  const samples = observations(rows);
  if (!samples.length) { return ''; }
  const lines = ['timestamp_utc,transactions,bytes,fees_sat'];
  for (const row of samples) {
    lines.push([new Date(row.added * 1000).toISOString(), row.count,
      row.mempool_byte_weight === null ? '' : row.mempool_byte_weight / 4, row.total_fee].join(','));
  }
  return lines.join('\r\n');
}
