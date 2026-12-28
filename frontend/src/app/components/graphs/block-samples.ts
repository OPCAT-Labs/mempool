export type BlockMeasure = 'size' | 'fees';
export interface BlockSample {
  time: number;
  height: number | null;
  value: number;
  extra: number | null;
  conflict?: boolean;
}

interface RawSample {
  timestamp: number;
  avgHeight: number;
  avgSize?: number;
  avgFees?: number;
  USD?: number;
  avgWeight?: number;
}

const valid = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
const height = (n: number): number | null => Number.isSafeInteger(n) && n >= 0 ? n : null;
const time = (n: number): boolean => Number.isSafeInteger(n) && n > 0 && n <= 253402300799;
const key = (row: RawSample): string => row.timestamp + '/' + row.avgHeight;

// Sizes and weights arrive separately. Match both time and height, and do not
// resolve conflicting weight observations by silently accepting the last row.
export function sizeSamples(sizes: RawSample[], weights: RawSample[]): BlockSamples {
  const pairs = new Map<string, number | null>();
  for (const row of Array.isArray(weights) ? weights : []) {
    if (!time(row?.timestamp) || height(row.avgHeight) === null || !valid(row.avgWeight) || !row.avgWeight) { continue; }
    const id = key(row);
    pairs.set(id, pairs.has(id) && pairs.get(id) !== row.avgWeight ? null : row.avgWeight);
  }
  return new BlockSamples('size', sizes, pairs);
}

export class BlockSamples {
  rows: BlockSample[] = [];
  index = 0;
  low = 0;
  high = 0;
  ref: number | null = null;
  skipped = 0;
  utc = false;
  kind: BlockMeasure;

  constructor(kind: BlockMeasure, raw: RawSample[], pairs?: Map<string, number | null>) {
    this.kind = kind;
    const seen = new Set<string>();
    for (const row of raw) {
      if (!time(row?.timestamp)) { this.skipped++; continue; }
      const value = kind === 'fees' ? row.avgFees : row.avgSize;
      if (!valid(value)) { this.skipped++; continue; }
      const h = height(row.avgHeight);
      const point: BlockSample = {time: row.timestamp, height: h, value, extra: null};
      if (kind === 'size' && h !== null && pairs?.has(key(row))) {
        point.extra = pairs.get(key(row));
        point.conflict = point.extra === null;
      } else if (kind === 'fees' && valid(row.USD) && row.USD > 0) {
        point.extra = Number((value * row.USD / 100_000_000).toPrecision(15));
      }
      // Never merge different heights that share the same timestamp.
      const id = [row.timestamp, h, value, point.extra].join('/');
      if (h !== null && seen.has(id)) { this.skipped++; continue; }
      seen.add(id);
      this.rows.push(point);
    }
    this.rows.sort((a, b) => a.time - b.time);
    for (let i = 1; i < this.rows.length; i++) {
      if (this.rows[i].value <= this.rows[this.low].value) { this.low = i; }
      if (this.rows[i].value >= this.rows[this.high].value) { this.high = i; }
    }
    this.index = this.last;
  }

  get last(): number { return this.rows.length - 1; }
  get point(): BlockSample { return this.rows[this.index]; }
  get baseline(): BlockSample | null { return this.ref === null ? null : this.rows[this.ref]; }
  get start(): number { return this.ref === null ? 0 : Math.min(this.index, this.ref); }
  get end(): number { return this.ref === null ? this.last : Math.max(this.index, this.ref); }
  get count(): number { return this.end - this.start + 1; }
  get unit(): string { return this.kind === 'fees' ? 'sat' : 'B'; }

  nearest(seconds: number): number {
    if (!Number.isFinite(seconds) || !this.rows.length) { return this.index; }
    let left = 0;
    let right = this.last;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (this.rows[mid].time < seconds) { left = mid + 1; } else { right = mid; }
    }
    return left && seconds - this.rows[left - 1].time < this.rows[left].time - seconds ? left - 1 : left;
  }

  // Heights can be non-monotone in timestamp order. Never invent an index for
  // an unavailable height, or treat a sample's mean height as an exact block.
  byHeight(input: string): number {
    const raw = input.normalize('NFKC').trim().replace(/^#\s*/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) { return -1; }
    const target = height(Number(raw.replace(/,/g, '')));
    if (target === null) { return -1; }
    return this.rows.findIndex(row => row.height === target);
  }

  csv(): string {
    const lines = ['time_utc,unix_s,avg_height,' + (this.kind === 'fees'
      ? 'avg_fee_sat,fee_usd' : 'avg_bytes,avg_weight_wu,bytes_per_wu,weight_conflict')];
    for (let i = this.start; i <= this.end; i++) {
      const row = this.rows[i];
      const fields = [new Date(row.time * 1000).toISOString(), row.time, row.height, row.value, row.extra];
      if (this.kind === 'size') { fields.push(row.extra ? row.value / row.extra : null, row.conflict ? 1 : 0); }
      lines.push(fields.join(','));
    }
    return lines.join('\r\n');
  }
}
