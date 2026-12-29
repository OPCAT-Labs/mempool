import type { TransactionStripped } from '../../interfaces/node-api.interface';

export type PendingOrder = 'time' | 'vsize' | 'fee' | 'rate';
const pageSize = 100;
const idPattern = /^[a-f0-9]{64}$/i;
const time = (tx: TransactionStripped): number =>
  Number.isSafeInteger(tx.time) && tx.time > 0 && tx.time <= 253402300799 ? tx.time : 0;

export function wholeAmount(input: string): number | null {
  // Only accept explicit thousands groups. Never round or truncate a paste.
  if (!input || input.length > 48) { return null; }
  const value = input.trim().replace(/[０-９，]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248));
  if (!/^(?:\d{1,16}|\d{1,3}(?:,\d{3}){1,5})$/.test(value)) { return null; }
  const parsed = Number(value.replace(/,/g, ''));
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function projectionTotals(rows: TransactionStripped[]): { bytes: number; fees: number } | null {
  let bytes = 0;
  let fees = 0;
  const seen = new Set<string>();
  for (const tx of rows) {
    if (typeof tx?.txid !== 'string' || !idPattern.test(tx.txid) ||
        !Number.isSafeInteger(tx.vsize) || tx.vsize < 1 ||
        !Number.isSafeInteger(tx.fee) || tx.fee < 0) { return null; }
    const key = tx.txid.toLowerCase();
    if (seen.has(key)) { return null; }
    seen.add(key);
    bytes += tx.vsize;
    fees += tx.fee;
  }
  return Number.isSafeInteger(bytes) && Number.isSafeInteger(fees) ? { bytes, fees } : null;
}

function byDate(a: TransactionStripped, b: TransactionStripped): number {
  return time(b) - time(a) || (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : 0);
}

function byRate(a: TransactionStripped, b: TransactionStripped): number {
  const left = a.fee * b.vsize;
  const right = b.fee * a.vsize;
  if (Number.isSafeInteger(left) && Number.isSafeInteger(right)) { return left - right; }
  return Number(BigInt(a.fee) * BigInt(b.vsize) - BigInt(b.fee) * BigInt(a.vsize));
}

export type ListScope = 'current' | 'added' | 'kept' | 'left';
export type BandMetric = 'count' | 'bytes' | 'fees';
interface Totals { count: number; bytes: number; fees: number }
function empty(): Totals { return { count: 0, bytes: 0, fees: 0 }; }
function add(totals: Totals, row: TransactionStripped): void {
  totals.count++;
  totals.bytes += row.vsize;
  totals.fees += row.fee;
}

// Integer thresholds keep transactions on the correct side of a boundary,
// including amounts too large to multiply a fee by 1000 safely.
export function feeGroup(tx: TransactionStripped): number {
  if (!tx.fee) { return 0; }
  if (tx.fee >= tx.vsize) { return 5; }
  if (tx.fee >= Math.ceil(tx.vsize / 10)) { return 4; }
  if (tx.fee >= Math.ceil(tx.vsize / 100)) { return 3; }
  if (tx.fee >= Math.ceil(tx.vsize / 1000)) { return 2; }
  return 1;
}

function normalize(value: string): string {
  const raw = value.trim().normalize('NFKC').toLowerCase().replace(/^txid\s*:\s*/, '');
  // Extract a displayed ID only. Never follow, persist or fetch a pasted URL.
  const path = /^(?:https?:\/\/[^/?#\s]+)?\/(?:[a-z]{2}(?:-[a-z]+)?\/)?(?:testnet\/)?tx\/([a-f\d]{64})\/?(?:[?#].*)?$/.exec(raw);
  return path ? path[1] : raw;
}

export class PendingWindow {
  private baseline: Map<string, TransactionStripped> | null = null;
  baselineAt: number | null = null;
  original = empty();
  current = empty();
  groups: Record<ListScope, TransactionStripped[]> = { current: [], added: [], kept: [], left: [] };
  scope: ListScope = 'current';
  distribution: Totals[] = [];
  population = empty();
  selected = new Set<number>();
  minSize = '';
  invalidSize = false;
  private term = '';
  get scoped(): boolean { return this.scope !== 'current'; }
  get refined(): boolean { return this.selected.size > 0 || !!this.minSize.trim(); }
  get narrowed(): boolean { return this.active || this.refined || this.scoped; }

  mark(at: number): void {
    this.baselineAt = at;
    this.baseline = new Map(this.rows.map(tx => [tx.txid.toLowerCase(), { ...tx }]));
    this.original = { ...this.current };
    this.compare();
    this.show('current');
  }
  release(): void {
    this.original = empty();
    this.baselineAt = null;
    this.baseline = null;
    this.compare();
    this.show('current');
  }
  private compare(): void {
    const groups: Record<ListScope, TransactionStripped[]> = { current: this.rows, added: [], kept: [], left: [] };
    this.groups = groups;
    this.current = empty();
    const remaining = this.baseline && new Set(this.baseline.keys());
    for (const row of this.rows) {
      add(this.current, row);
      if (remaining) {
        const key = row.txid.toLowerCase();
        const group = remaining.delete(key) ? 'kept' : 'added';
        groups[group].push(row);
      }
    }
    if (remaining) { groups.left = Array.from(remaining, key => this.baseline.get(key)); }
  }
  show(scope: ListScope): void {
    this.scope = this.baseline ? scope : 'current';
    this.apply(false);
  }
  isNew(id: string): boolean { return !!this.baseline && !this.baseline.has(id.toLowerCase()); }
  measure(index: number, key: BandMetric): { total: number; value: number; part: number } {
    const total = this.population[key];
    const value = this.distribution[index]?.[key] ?? 0;
    return { total, value, part: total ? value * 100 / total : 0 };
  }
  toggleBand(index: number): void {
    if (this.selected.has(index)) { this.selected.delete(index); }
    else if (Number.isInteger(index) && index >= 0 && index < 6) { this.selected.add(index); }
    this.apply(false);
  }
  minimum(input: string): void {
    this.minSize = input;
    this.apply(false);
  }
  reset(): void {
    this.minSize = this.query = '';
    this.selected.clear();
    this.show('current');
  }

  private rows: TransactionStripped[] = [];
  private matches: TransactionStripped[] = [];
  order: PendingOrder = 'time';
  descending = true;
  query = '';
  invalid = false;
  start = 0;
  bytes = 0;
  fees = 0;
  visible: TransactionStripped[] = [];
  private held = false;
  get total(): number { return this.matches.length; }
  get end(): number { return this.start + this.visible.length; }
  get canSkip(): boolean { return this.total - this.end > pageSize; }
  get paging(): boolean { return this.start > 0 || this.total > pageSize; }
  get active(): boolean { return !!this.query.trim(); }

  update(rows: TransactionStripped[]): void {
    if (this.rows === rows) { return; }
    this.rows = rows;
    this.compare();
    this.apply(this.start > 0 || this.held);
  }

  filter(value: string): void {
    const id = normalize(value);
    this.query = /^[a-f\d]{64}$/.test(id) && value.includes('/') ? id : value;
    this.apply(false);
  }

  sort(field: PendingOrder): void {
    this.descending = field !== this.order || !this.descending;
    this.order = field;
    this.apply(false);
  }

  resume(saved: { order: PendingOrder; descending: boolean; query: string; selected: string; bands?: number[]; minSize?: string }): boolean {
    if (!saved || typeof saved.query !== 'string' || saved.query.length > 96 ||
        !['time', 'vsize', 'rate', 'fee'].includes(saved.order) ||
        typeof saved.descending !== 'boolean' || !idPattern.test(saved.selected)) { return false; }
    this.order = saved.order;
    this.descending = saved.descending;
    if (Array.isArray(saved.bands) && saved.bands.length <= 6 &&
        saved.bands.every(i => Number.isInteger(i) && i >= 0 && i < 6)) { this.selected = new Set(saved.bands); }
    if (typeof saved.minSize === 'string' && wholeAmount(saved.minSize) !== null) { this.minSize = saved.minSize; }
    this.filter(saved.query);
    const index = this.matches.findIndex(t => t.txid === saved.selected);
    if (index < 0) { return false; }
    this.start = Math.floor(index / pageSize) * pageSize;
    this.visible = this.matches.slice(this.start, this.start + pageSize);
    return true;
  }

  hold(scrolled: boolean): void { this.held = scrolled; }

  last(): void {
    this.held = false;
    this.start = Math.max(0, Math.floor((this.total - 1) / pageSize) * pageSize);
    this.visible = this.matches.slice(this.start);
  }

  page(direction: number): void {
    this.held = false;
    this.start = direction === 0 ? 0 : Math.max(0, this.start + direction * pageSize);
    this.visible = this.matches.slice(this.start, this.start + pageSize);
  }

  private apply(keep: boolean): void {
    const query = normalize(this.query);
    this.term = query;
    const pair = /^([a-f\d]+)\.{3}([a-f\d]+)$/.exec(query);
    this.invalid = this.active && !(pair ? pair[1].length + pair[2].length <= 64 : /^[a-f\d]{1,64}$/.test(query));
    const size = this.minSize.trim() ? wholeAmount(this.minSize) : 0;
    this.invalidSize = size === null;
    const selected = this.selected;
    let bytes = 0;
    let fees = 0;
    this.distribution = Array.from({ length: 6 }, empty);
    this.population = empty();
    this.matches = this.invalid || this.invalidSize ? [] : this.groups[this.scope].filter(tx => {
      if (tx.vsize < size) { return false; }
      if (query) {
        const id = tx.txid.toLowerCase();
        if (!(pair ? id.startsWith(pair[1]) && id.endsWith(pair[2]) : id.includes(query))) { return false; }
      }
      const band = feeGroup(tx);
      add(this.population, tx);
      add(this.distribution[band], tx);
      if (selected.size && !selected.has(band)) { return false; }
      bytes += tx.vsize;
      fees += tx.fee;
      return true;
    });
    this.bytes = bytes;
    this.fees = fees;
    const sign = this.descending ? -1 : 1;
    const key = this.order;
    this.matches.sort((a, b) => {
      if (key === 'time') {
        const x = time(a), y = time(b);
        // Unknown times belong at the end, including when sorting oldest first.
        if (!x || !y) { return byDate(a, b); }
        return sign * (x - y) || byDate(a, b);
      }
      return sign * (key === 'rate' ? byRate(a, b) : a[key] - b[key]) || byDate(a, b);
    });
    if (keep && this.visible.length) {
      // Anchor a scrolled view to its first surviving ID, never to a stale copy.
      const anchors = new Set(this.visible.map(row => row.txid));
      const index = this.matches.findIndex(row => anchors.has(row.txid));
      this.start = index >= 0 ? index : Math.max(0, Math.min(this.start, this.total - pageSize));
    } else {
      this.start = 0;
      this.held = false;
    }
    this.visible = this.matches.slice(this.start, this.start + pageSize);
  }

  label(id: string): string {
    const term = this.term;
    const index = id.toLowerCase().indexOf(term);
    if (index > 0 && index + term.length <= 64 && index < 59 && index + term.length > 8 && term.length <= 16) {
      return id.slice(0, 3) + '…' + id.slice(index, index + term.length) + '…' + id.slice(-3);
    }
    return id.slice(0, 8) + '…' + id.slice(-5);
  }

  csv(): string {
    const at = this.baselineAt === null ? '' : new Date(this.baselineAt).toISOString();
    const lines = ['txid,size_bytes,fee_sat,fee_rate_sat_per_byte,first_seen_utc' + (at ? ',projection_change,baseline_utc' : '')];
    for (const tx of this.matches) {
      const fields = [tx.txid, tx.vsize, tx.fee, tx.fee / tx.vsize, time(tx) ? new Date(time(tx) * 1000).toISOString() : ''];
      if (at) { fields.push(this.scope === 'left' ? 'left' : this.isNew(tx.txid) ? 'added' : 'kept', at); }
      lines.push(fields.join(','));
    }
    return lines.join('\r\n');
  }
}
