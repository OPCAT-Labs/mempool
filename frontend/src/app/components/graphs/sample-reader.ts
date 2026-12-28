import type { OptimizedMempoolStats } from '@interfaces/node-api.interface';

type Metric = 'size' | 'count' | 'flow';

interface Reading {
  at: number;
  size: number;
  total: number;
  count: number;
  flow: number;
  average: number | null;
}

// Input snapshots are normalized newest-first. The reader, sliders and exports
// all use chronological order. A short fee array means empty higher bands.
export class SampleReader {
  points: Reading[] = [];
  index = 0;
  metric: Metric = 'size';
  following = true;
  anchor: Reading | null = null;
  expired = false;
  low = 0;
  high = 0;

  get selected(): Reading { return this.points[this.index]; }
  get last(): number { return this.points.length - 1; }

  update(rows: OptimizedMempoolStats[], threshold: number, width: number): void {
    const cursor = this.selected?.at;
    const pin = this.anchor?.at;
    let sum = 0;
    this.points = [];
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      let size = 0;
      let total = 0;
      for (let j = 0; j < row.vsizes.length; j++) {
        total += row.vsizes[j];
        if (j >= threshold) { size += row.vsizes[j]; }
      }
      const flow = row.vbytes_per_second;
      sum += flow;
      if (i + width < rows.length) { sum -= rows[i + width].vbytes_per_second; }
      const average = this.points.length + 1 >= width ? Math.max(0, sum / width) : null;
      this.points.push({ at: row.added, size, total, count: row.count, flow, average });
    }
    const index = this.following ? this.last : this.points.findIndex(p => p.at === cursor);
    this.anchor = pin === undefined ? null : this.points.find(p => p.at === pin) ?? null;
    if (index < 0 || (pin !== undefined && !this.anchor)) { this.expired = true; }
    if (index < 0) { this.following = true; }
    this.index = index < 0 ? this.last : index;
    this.setMetric(this.metric);
  }

  setMetric(metric: Metric): void {
    this.metric = metric;
    this.low = this.high = 0;
    // Most recent wins ties for stable, deterministic shortcuts.
    for (let i = 1; i < this.points.length; i++) {
      if (this.points[i][metric] <= this.points[this.low][metric]) { this.low = i; }
      if (this.points[i][metric] >= this.points[this.high][metric]) { this.high = i; }
    }
  }

  select(index: number, follow = false): void {
    if (!Number.isInteger(index) || index < 0 || index > this.last) { return; }
    this.index = index;
    this.following = follow && index === this.last;
    this.expired = false;
  }

  nearest(at: number): void {
    if (!Number.isFinite(at) || this.last < 0) { return; }
    let l = 0;
    let r = this.last;
    while (l < r) {
      const m = (l + r) >>> 1;
      if (this.points[m].at < at) { l = m + 1; } else { r = m; }
    }
    this.select(l && at - this.points[l - 1].at < this.points[l].at - at ? l - 1 : l);
  }

  pin(): void {
    this.expired = false;
    this.anchor = this.anchor ? null : this.selected;
  }

  exportRows(threshold: number): (string | number)[][] {
    const start = this.anchor ? Math.min(this.anchor.at, this.selected.at) : -Infinity;
    const end = this.anchor ? Math.max(this.anchor.at, this.selected.at) : Infinity;
    return [
      ['time_utc', 'unix_s', 'minimum_sat_per_B', 'matched_B', 'total_B', 'all_transactions', 'flow_B_per_s', 'moving_average_B_per_s'],
      ...this.points.filter(p => p.at >= start && p.at <= end).map(p => [
        new Date(p.at * 1000).toISOString(), p.at, threshold, p.size, p.total, p.count, p.flow, p.average
      ])
    ];
  }
}
