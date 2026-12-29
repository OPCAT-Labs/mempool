import type { MiningStats } from '@app/services/mining.service';

// The pie must always use the same denominator as the table. A missing pool
// breakdown is different from the group of small but identified pools.
export function rankedPools(stats: MiningStats): { stats: MiningStats; missing: number } {
  const slugs = new Set<string>();
  let missing = stats.blockCount;
  for (const pool of stats.pools) {
    const id = pool.slug.toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || slugs.has(id) || pool.blockCount > missing) {
      throw new Error('Inconsistent pool distribution');
    }
    slugs.add(id);
    missing -= pool.blockCount;
  }
  const sorted = [...stats.pools].sort((a, b) => b.blockCount - a.blockCount);
  let rank = 0;
  const pools = sorted.map((pool, i) => {
    if (pool.blockCount !== sorted[i - 1]?.blockCount) { rank = i + 1; }
    return { ...pool, rank };
  });
  return {
    missing,
    stats: { ...stats, pools, totalEmptyBlock: missing ? null : stats.totalEmptyBlock },
  };
}

export function poolMatches(stats: MiningStats, query: string): MiningStats['pools'] {
  const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/);
  return query.trim() ? stats.pools.filter(row => {
    const label = (row.name + ' ' + row.slug).normalize('NFKC').toLowerCase();
    return terms.every(term => label.includes(term));
  }) : stats.pools;
}
