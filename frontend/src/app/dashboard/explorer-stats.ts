// The 24h response may include grouped samples, duplicates or a stale prefix.
export interface FeeSample {
  avgHeight: number;
  timestamp: number;
  avgFees: number | null;
}

export function sparkline(samples: number[]): string {
  const values = samples.filter(Number.isFinite);
  if (values.length < 2) {return '';}
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  return values
    .map((n, i) => {
      const y = range ? 29 - (26 * (n - min)) / range : 16;
      return (i ? 'L' : 'M') + ((i * 84) / (values.length - 1)).toFixed(1) + ' ' + y.toFixed(1);
    })
    .join('');
}

// The reward endpoint counts backwards from its current tip, which can move between requests.
export function rangeFees(blocks: FeeSample[], stats: { startBlock: number; endBlock: number; totalFee: number | string }): number | null {
  const first = blocks[0]?.avgHeight;
  if (!Number.isSafeInteger(first) || first < 0 || stats?.startBlock !== first ||
      stats.endBlock !== blocks[blocks.length - 1].avgHeight ||
      blocks.some((block, i) => block.avgHeight !== first + i)) {
    return null;
  }
  const value = stats.totalFee;
  const fees = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof fees === 'number' && Number.isSafeInteger(fees) && fees >= 0 ? fees : null;
}

// Both the dashboard and the mining page must use the same trailing day.
// The latest sample is included; the sample exactly a day earlier is not.
export function dailyBlocks(samples: FeeSample[]): { blocks: FeeSample[]; approximate: boolean; fees: number | null } | null {
  if (!Array.isArray(samples) || !samples.length) { return null; }
  let end = 0;
  for (const row of samples) {
    if (!Number.isSafeInteger(row?.timestamp) || row.timestamp < 0 || row.timestamp > 0xffffffff) { return null; }
    end = Math.max(end, row.timestamp);
  }
  const unique = new Map<number, FeeSample>();
  for (const row of samples) {
    if (row.timestamp <= end - 86400) { continue; }
    if (!Number.isFinite(row.avgHeight) || row.avgHeight < 0 || row.avgHeight > Number.MAX_SAFE_INTEGER) { return null; }
    const prior = unique.get(row.avgHeight);
    if (prior && (prior.timestamp !== row.timestamp || prior.avgFees !== row.avgFees)) { return null; }
    unique.set(row.avgHeight, row);
  }
  const blocks = [...unique.values()].sort((a, b) => a.avgHeight - b.avgHeight);
  const approximate = blocks.some((block, i) =>
    !Number.isSafeInteger(block.avgHeight) || block.avgHeight !== blocks[0].avgHeight + i);
  let fees: number | null = 0;
  for (const row of blocks) {
    if (!Number.isFinite(row.avgFees) || row.avgFees < 0 || fees + row.avgFees > Number.MAX_SAFE_INTEGER) {
      fees = null;
      break;
    }
    fees += row.avgFees;
  }
  return { blocks, approximate, fees };
}

export function blockHistory(samples: FeeSample[]) {
  const day = dailyBlocks(samples);
  if (!day) { return null; }
  const { blocks } = day;
  const first = blocks[0];
  const tip = blocks[blocks.length - 1];
  if (!first || first.avgHeight === tip.avgHeight || first.timestamp >= tip.timestamp) {return null;}
  const intervals = [];
  const fees = [];
  const hasFees = day.fees !== null;
  const step = Math.ceil((blocks.length - 1) / 32);
  for (let i = 0; i + step < blocks.length; i += step) {
    const start = blocks[i];
    const end = blocks[i + step];
    intervals.push((end.timestamp - start.timestamp) / (end.avgHeight - start.avgHeight));
    if (hasFees) {
      fees.push(blocks.slice(i + 1, i + step + 1).reduce((sum, b) => sum + b.avgFees, 0));
    }
  }
  return {
    blocks,
    interval: (tip.timestamp - first.timestamp) / (tip.avgHeight - first.avgHeight),
    approximate: day.approximate,
    fees: day.fees,
    intervalLine: sparkline(intervals),
    feeLine: sparkline(fees),
  };
}
