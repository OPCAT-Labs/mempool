import { userTxCount } from '@app/shared/block-count';
import { visibleSnapshot } from '@app/shared/visible-snapshot';
import { testnetDay } from '@app/dashboard/testnet-day';
import { HashrateReferenceService } from '@app/services/hashrate-reference.service';
import { dailyBlocks, FeeSample } from '@app/dashboard/explorer-stats';
import { dailyHashrates, displayHashrate, hashrateScale, HashSample } from '@app/shared/hashrate-share';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BehaviorSubject, Observable, Subject, catchError, distinctUntilChanged, map, of, retry, startWith, switchMap, timeout } from 'rxjs';
import { BlockExtended } from '@interfaces/node-api.interface';
import { parentHeight } from '@app/shared/parent-height';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { ApiService } from '@app/services/api.service';
import { SeoService } from '@app/services/seo.service';
import { WebsocketService } from '@app/services/websocket.service';
import { StateService } from '@app/services/state.service';

interface Pool {
  name: string;
  slug: string;
  blockCount: number;
  emptyBlocks: number;
}

interface Interval {
  block: BlockExtended;
  gap: number;
  changed: boolean | null;
  prior: number | null;
  current: number | null;
  width: number;
}

function summarizePools(data: { pools: Pool[]; blockCount: number }): { pools: Pool[]; total: number; empty: number; covered: number } | null {
  if (!Array.isArray(data?.pools) || !Number.isSafeInteger(data.blockCount) || data.blockCount < 0) {
    return null;
  }
  const total = data.blockCount;
  if (data.pools.some(pool => typeof pool?.name !== 'string' || typeof pool.slug !== 'string'
      || !Number.isSafeInteger(pool.blockCount) || pool.blockCount < 0 || pool.blockCount > total
      || !Number.isSafeInteger(pool.emptyBlocks) || pool.emptyBlocks < 0 || pool.emptyBlocks > pool.blockCount)) {
    return null;
  }
  const count = data.pools.reduce((n, row) => n + row.blockCount, 0);
  const identities = new Set(data.pools.map(row => row.slug || row.name));
  if (!Number.isSafeInteger(count) || count > total || identities.size !== data.pools.length) {return null;}
  const pools = data.pools.slice().sort((a, b) => b.blockCount - a.blockCount);
  const empty = pools.reduce((sum, pool) => sum + pool.emptyBlocks, 0);
  if (!Number.isSafeInteger(empty) || empty < 0 || empty > total) {
    return null;
  }
  return { pools, total, empty, covered: count };
}

interface FeeSummary {
  end: number;
  hours: { start: number; fees: number; count: number; average: number; cumulative: number }[];
  total: number;
  approximate: boolean;
  coverage: number;
  max: number;
  averageMax: number;
}

function summarizeFees(samples: FeeSample[]): FeeSummary | null {
  const day = dailyBlocks(samples);
  if (!day || day.fees === null) { return null; }
  const { blocks: rows, approximate, fees: total } = day;
  const end = rows.reduce((last, row) => Math.max(last, row.timestamp), 0);
  const hours = Array.from({length: 24}, (_, i) => ({ start: end - (24 - i) * 3600, fees: 0, count: 0, average: 0, cumulative: 0 }));
  for (const row of rows) {
    const index = Math.max(0, 23 - Math.floor((end - row.timestamp) / 3600));
    hours[index].fees += row.avgFees;
    hours[index].count++;
  }
  let cumulative = 0;
  for (const hour of hours) {
    cumulative += hour.fees;
    hour.cumulative = cumulative;
    hour.average = hour.count ? hour.fees / hour.count : 0;
  }
  const averageMax = Math.max(...hours.map(hour => hour.average));
  return { end, hours, total, approximate, averageMax, coverage: hours.filter(hour => hour.count).length, max: Math.max(...hours.map(hour => hour.fees)) };
}

interface HashSummary {
  current: number | null;
  chart: { unit: string; moving: string; samples: { mean: number | null; time: number; rate: number; x: number; y: number }[]; segments: { points: string; area: string }[]; start: number; end: number; low: number; high: number } | null;
}

function summarizeHashrate(data: { currentHashrate: number; hashrates: HashSample[] }): HashSummary | null {
  const current = Number.isFinite(data?.currentHashrate) && data.currentHashrate > 0 ? data.currentHashrate / 1e18 : null;
  const samples = dailyHashrates(data?.hashrates);
  const start = samples[0]?.timestamp;
  const end = samples[samples.length - 1]?.timestamp;
  if (!samples.length) {
    return current ? { current, chart: null } : null;
  }
  const { hashrateDivider, hashrateUnit } = hashrateScale(samples.reduce((n, row) => Math.max(n, row.avgHashrate), 0));
  const values = samples.map(d => d.avgHashrate / hashrateDivider);
  const high = Math.ceil(Math.max(...values));
  const low = Math.floor(Math.min(...values));
  const series = samples.map((d, i) => {
    const x = end === start ? 250 : 500 * (d.timestamp - start) / (end - start);
    const y = high === low ? 50 : 100 * (high - values[i]) / (high - low);
    const mean = i >= 2 && d.timestamp - samples[i-1].timestamp === 86400 &&
      samples[i-1].timestamp - samples[i-2].timestamp === 86400
      ? (values[i] + values[i-1] + values[i-2]) / 3 : null;
    return { mean, time: d.timestamp, rate: values[i], x, y };
  });
  let moving = '';
  series.forEach((sample, index) => {
    if (sample.mean !== null) {
      const y = high === low ? 50 : 100 * (high - sample.mean) / (high - low);
      // A 3-day range has exactly one complete 3-day mean.
      const isolated = !series[index - 1]?.mean && !series[index + 1]?.mean;
      moving += (series[index - 1]?.mean ? 'L' : 'M') + sample.x.toFixed(2) + ',' + y.toFixed(2) + (isolated ? 'h0' : '');
    }
  });
  // Do not imply an observed trend across days absent from the API.
  const groups: (typeof series)[] = [];
  series.forEach((point, i) => {
    if (!i || point.time - series[i - 1].time > 86400) { groups.push([]); }
    groups[groups.length - 1].push(point);
  });
  const segments = groups.map(group => {
    const coords = group.map(point => point.x.toFixed(2) + ',' + point.y.toFixed(2));
    if (group.length === 1) { coords.push(coords[0]); }
    const points = coords.join(' ');
    return { points, area: group[0].x + ',100 ' + points + ' ' + group[group.length - 1].x + ',100' };
  });
  return { current, chart: { unit: hashrateUnit, moving, samples: series, segments, start, end, low, high } };
}

@Component({
  selector: 'app-mining-dashboard',
  templateUrl: './mining-dashboard.component.html',
  styleUrls: ['./mining-dashboard.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiningDashboardComponent {
  readonly displayHashrate = displayHashrate;
  private readonly api = inject(ApiService);
  readonly state = inject(StateService);
  readonly periods = ['24h', '3d', '1w', '1m'];
  readonly hashPeriod = new BehaviorSubject('1m');
  readonly period = new BehaviorSubject('24h');
  readonly retryHash = new Subject<void>();
  readonly retryFees = new Subject<void>();
  readonly retryPools = new Subject<void>();
  readonly unknownPool = $localize`:@@e5d8bb389c702588877f039d72178f219453a72d:Unknown`;

  poolLabel(pool: { name: string; slug: string } | null | undefined): string {
    return pool?.slug && pool.slug !== 'unknown' && pool.name?.trim() ? pool.name : this.unknownPool;
  }

  selectHashPeriod(period: string): void {
    if (this.hashPeriod.value === period) { return; }
    this.day = this.reference = null;
    this.hashPeriod.next(period);
  }

  moveNode(event: KeyboardEvent, rail: HTMLElement, source: HTMLButtonElement, selector = '.relay-chip'): void {
    const nodes = Array.from(rail.querySelectorAll<HTMLButtonElement>(selector));
    const index = nodes.indexOf(source);
    const move = new Map([['ArrowLeft', index - 1], ['ArrowRight', index + 1], ['Home', 0], ['End', nodes.length - 1]]);
    const target = nodes[move.get(event.key)];
    if (!target || event.metaKey || event.ctrlKey || event.altKey) {return;}
    event.preventDefault();
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'center' });
    target.click();
  }

  measure: 'tx' | 'fee' | 'bytes' = 'tx';
  nodeValue(block: BlockExtended): number | null {
    return this.metricValue(block,this.measure);
  }

  private metricValue(block: BlockExtended, metric: 'tx' | 'fee' | 'bytes'): number | null {
    if (metric === 'tx') { return userTxCount(block); }
    const n = metric === 'fee' ? block.extras?.totalFees : block.size;
    if (!Number.isSafeInteger(n) || n < (metric === 'fee' ? 0 : 1)) { return null; }
    return n;
  }

  jumpNode(rail: HTMLElement, items: BlockExtended[], ordered: BlockExtended[]): void {
    const values = items.map(item => this.nodeValue(item) ?? -1);
    const max = Math.max(...values);
    if (max < 0) {return;}
    const peak = items[values.indexOf(max)];
    const node = rail.querySelectorAll<HTMLButtonElement>('.relay-chip')[ordered.indexOf(peak)];
    node.focus({ preventScroll: true });
    node.scrollIntoView({ inline: 'center', block: 'nearest' });
    this.inspectedId = peak.id;
  }

  selectInterval(rail: HTMLElement, block: BlockExtended, ordered: BlockExtended[]): void {
    this.inspectedId = block.id;
    rail.querySelectorAll<HTMLButtonElement>('.relay-chip')[ordered.indexOf(block)]
      ?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  revealGroup(height: number): void {
    const group = document.getElementById('aux-group-' + height) as HTMLDetailsElement;
    if (!group) { return; }
    group.open = true;
    group.querySelector('summary')?.focus({preventScroll: true});
    group.scrollIntoView({block:'center'});
  }

  compareWindow(tip: number, height: number): number {
    return height + Math.max(0, tip - height) % 6;
  }

  validTime(t: number): boolean {
    return Number.isSafeInteger(t) && t >= 0 && t <= 0xffffffff;
  }

  nodeMax(blocks: BlockExtended[]): number {
    return Math.max(1, ...blocks.map(block => this.nodeValue(block) ?? 0));
  }

  previous(item: BlockExtended, items: BlockExtended[]): BlockExtended | undefined {
    return items.find(row => row.height + 1 === item.height && row.id === item.previousblockhash &&
      /^[0-9a-f]{64}$/i.test(row.id) && this.validTime(row.timestamp) && this.validTime(item.timestamp));
  }

  gapKind: 'all' | 'same' | 'change' | 'unknown' | 'clock' = 'all';

  gapSubset(items: Interval[], selected: BlockExtended): { current: Interval | undefined; items: Interval[]; median: number | null; changed: boolean; clock: boolean; edges: Interval[] } {
    const filtered = items.filter(item => this.gapKind === 'clock' ? item.gap <= 0 : this.gapKind === 'all' ||
      item.changed === (this.gapKind === 'unknown' ? null : this.gapKind === 'change'));
    const seconds = filtered.map(item => item.gap).sort((a, b) => a - b);
    const mid = Math.floor(seconds.length / 2);
    const median = seconds.length ? (seconds[mid] + seconds[Math.floor((seconds.length - 1) / 2)]) / 2 : null;
    const edges = seconds[0]===seconds[seconds.length-1] ? [] : [
      filtered.find(item => item.gap === seconds[0]),
      filtered.find(item => item.gap === seconds[seconds.length-1]),
    ];
    return { current: filtered.find(item => item.block === selected), items: filtered, median, edges, changed: filtered.some(item => item.changed), clock: filtered.some(item => item.gap <= 0) };
  }

  private intervals(items: BlockExtended[]): Interval[] {
    const intervals = items.flatMap(block => {
      const previous = this.previous(block, items);
      if (!previous) { return []; }
      const prior = this.parent(previous);
      const current = this.parent(block);
      const gap = block.timestamp - previous.timestamp;
      const changed = current === null || prior === null ? null : current !== prior;
      return [{ block, gap, prior, current, changed, width: 0 }];
    }).sort((a, b) => a.block.height - b.block.height);
    const max = Math.max(1, ...intervals.map(entry => Math.abs(entry.gap)));
    return intervals.map(entry => ({ ...entry, width: Math.abs(entry.gap) * 100 / max }));
  }

  anchor: BlockExtended | null = null;
  intervalTotals(items: BlockExtended[], selected: BlockExtended): {
    ids: Set<string>; duration: number; transactions: number; fees: number;
  } | null {
    if (!this.anchor || this.anchor.id === selected.id) { return null; }
    const [first, last] = this.anchor.height < selected.height ? [this.anchor, selected] : [selected, this.anchor];
    if (!items.some(item => item.id === this.anchor.id)) { return null; }
    const ids = new Set<string>();
    let fees = 0;
    let transactions = 0;
    for (let current = last; current; current = this.previous(current, items)) {
      const users = userTxCount(current);
      if (ids.has(current.id) || !Number.isSafeInteger(current.extras?.totalFees) || current.extras.totalFees < 0 ||
          users === null) { return null; }
      ids.add(current.id);
      fees += current.extras.totalFees;
      transactions += users;
      if (!Number.isSafeInteger(fees) || !Number.isSafeInteger(transactions)) { return null; }
      if (current.id === first.id) {
        return { ids, transactions, fees, duration: last.timestamp - first.timestamp };
      }
    }
    return null;
  }

  metricDelta(block: BlockExtended, metric: 'tx' | 'fee' | 'bytes'): number | null {
    if (!this.anchor) {return null;}
    const a = this.metricValue(this.anchor, metric);
    const b = this.metricValue(block, metric);
    return a === null || b === null ? null : b-a;
  }

  exportRelay(items: BlockExtended[]): void {
    const gaps = new Map(this.intervals(items).map(item => [item.block.id,item]));
    const rows = items.map(block => ({
      blockId: block.id, height: block.height, timestamp: this.validTime(block.timestamp) ? block.timestamp : null,
      previousBlockId: block.previousblockhash ?? null,
      timestampGapSeconds: gaps.get(block.id)?.gap ?? null,
      candidateChanged: gaps.get(block.id)?.changed ?? null,
      parentCandidate: this.parent(block), parentCoinbase: parentCoinbase(block),
      pool: block.extras?.pool?.name ?? null, poolSlug: block.extras?.pool?.slug ?? null,
      feesSat: this.metricValue(block,'fee'), bytes: this.metricValue(block,'bytes'),
      userTransactions: this.metricValue(block,'tx'),
      // Keep the original export column readable by existing consumers.
      transactionsExcludingCoinbase: this.metricValue(block,'tx'),
    }));
    const file = document.createElement('a');
    file.href = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
    file.download = 'auxpow-' + items[0].height + '.json';
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 1000);
  }

  inspectedId: string | null = null;

  inspected(items: BlockExtended[]): BlockExtended {
    return items.find(block => block.id === this.inspectedId) ?? items[0];
  }

  readonly parent = (item: BlockExtended): number | null => parentHeight(parentCoinbase(item));

  commitment(raw: string): { offset: number; root: string; size: number; nonce: number } | null {
    if (!/^(?:[a-f0-9]{2})+$/i.test(raw)) { return null; }
    const text = raw.toLowerCase();
    const offset = text.indexOf('fabe6d6d');
    if (offset < 0 || offset % 2 || offset !== text.lastIndexOf('fabe6d6d') || text.length - offset < 88) {return null;}
    const word = (at: number): number => parseInt(text.slice(offset + at, offset + at + 8).match(/../g).reverse().join(''), 16);
    const size = word(72);
    if (!size || (size & (size - 1))) {return null;}
    return { offset, root: text.slice(offset + 8, offset + 72), size, nonce: word(80) };
  }

  baselineProof(): { root: string; size: number; nonce: number } | null {
    if (!this.anchor) { return null; }
    const bytes = this.heightBytes(this.anchor);
    return bytes ? this.commitment(bytes.rest) : null;
  }

  readableParts(hex: string): string[] {
    const octets = hex.match(/../g) || [];
    const text = octets.map(value => String.fromCharCode(parseInt(value, 16))).join('');
    return (text.match(/[ -~]{5,}/g) || []).map(part => part.trim()).filter(Boolean);
  }

  heightBytes(item: BlockExtended): { prefix: string; rest: string } | null {
    const raw = parentCoinbase(item);
    if (parentHeight(raw) === null) {return null;}
    const size = parseInt(raw.slice(0, 2), 16);
    const at = size <= 4 ? (1 + size) * 2 : 2;
    return { prefix: raw.slice(0, at), rest: raw.slice(at) };
  }

  reference: number | null = null;
  showMean = false;
  day: number | null = null;
  poolPair: { pool: Pool; total: number; period: string }[] = [];

  hasPool(pool: Pool): boolean {
    return this.poolPair.some(row => row.period === this.period.value && row.pool.slug === pool.slug && row.pool.name === pool.name);
  }

  comparePool(pool: Pool, total: number): void {
    if (this.hasPool(pool)) {
      this.poolPair = this.poolPair.filter(row => row.period !== this.period.value || row.pool.slug !== pool.slug || row.pool.name !== pool.name);
    } else if (this.poolPair.length < 2) {
      this.poolPair = this.poolPair.concat({ pool, total, period: this.period.value });
    }
  }

  shareDifference(): number {
    const [first, second] = this.poolPair;
    return 100 * (second.pool.blockCount / second.total - first.pool.blockCount / first.total);
  }

  emptyDifference(): number {
    const ratios = this.poolPair.map(row => row.pool.emptyBlocks / row.pool.blockCount);
    return (ratios[1] - ratios[0]) * 100;
  }

  poolRates = false;
  readonly missingHour = $localize`:@@polish15.mining.missingHour:No samples`;
  readonly removeSnapshot = $localize`:@@polish15.mining.remove:Remove snapshot`;
  focusedHour: number | null = null;
  bySample = false;
  hour: number | null = null;

  activePool: {height: number; key: string} | null = null;

  togglePool(height: number, key: string): void {
    this.activePool = this.activePool?.height === height && this.activePool?.key === key ? null : {height, key};
  }

  poolBlocks(height: number, rows: {key: string; blocks: BlockExtended[]}[], all: BlockExtended[]): BlockExtended[] {
    if (height === null || rows.length < 2 || this.activePool?.height !== height) {return all;}
    return rows.find(row => row.key === this.activePool.key)?.blocks ?? all;
  }

  private sumMetric(items: BlockExtended[], metric: 'tx' | 'fee'): number | null {
    let sum = 0;
    for (const block of items) {
      const n = this.metricValue(block,metric);
      if (n === null) {return null;}
      sum += n;
      if (!Number.isSafeInteger(sum)) { return null; }
    }
    return sum;
  }

  private poolRows(items: BlockExtended[]): {
    key: string; label: string | null; blocks: BlockExtended[]; transactions: number | null; fees: number | null;
  }[] {
    const rows = new Map<string, { key: string; label: string | null; blocks: BlockExtended[] }>();
    for (const block of items) {
      const pool = block.extras?.pool;
      const name = typeof pool?.name === 'string' ? pool.name.trim() : null;
      const slug = typeof pool?.slug === 'string' ? pool.slug.trim() : null;
      const key = slug && slug !== 'unknown' && name ? slug : '';
      if (!rows.has(key)) { rows.set(key, { key, label: key ? name : null, blocks: [] }); }
      rows.get(key).blocks.push(block);
    }
    return Array.from(rows.values()).sort((a, b) => b.blocks.length - a.blocks.length)
      .map(row => ({...row, transactions: this.sumMetric(row.blocks, 'tx'), fees: this.sumMetric(row.blocks, 'fee')}));
  }

  readonly candidates$ = this.state.blocks$.pipe(map(blocks => {
    // Testnet scripts can carry the OP_CAT height, not a Bitcoin mining target.
    if (this.state.isAnyTestnet()) {return null;}
    const runs: { height: number | null; items: BlockExtended[] }[] = [];
    const byHeight = new Map<number | null, BlockExtended[]>();
    for (const block of blocks) {
      const candidate = parentHeight(parentCoinbase(block));
      const tail = runs[runs.length - 1];
      if (candidate !== null && tail?.height === candidate && tail.items[tail.items.length - 1].previousblockhash === block.id
          && tail.items[tail.items.length - 1].height === block.height + 1) {
        tail.items.push(block);
      } else {
        runs.push({ height: candidate, items: [block] });
      }
      if (!byHeight.has(candidate)) {
        byHeight.set(candidate, []);
      }
      byHeight.get(candidate).push(block);
    }
    return {
      intervals: this.intervals(blocks),
      items: blocks, ordered: blocks, runs,
      count: blocks.length,
      groups: Array.from(byHeight, ([height, items]) => {
        const times = items.map(block => block.timestamp);
        return {
          height, items, pools: this.poolRows(items),
          elapsed: times.every(t => this.validTime(t)) ? Math.max(...times) - Math.min(...times) : null,
          transactions: this.sumMetric(items,'tx'),
          fees: this.sumMetric(items,'fee'),
        };
      }),
      hasHeight: byHeight.size > (byHeight.has(null) ? 1 : 0),
    };
  }));

  readonly rates = inject(HashrateReferenceService);
  readonly pools$ = this.period.pipe(
    distinctUntilChanged(),
    switchMap(period => period === '24h'
      ? this.rates.day$.pipe(
          map(day => ({ data: day.pools ? summarizePools(day.pools) : null, loading: false })),
          startWith({ data: null, loading: true })
        )
      : this.snapshot(() => this.api.listPools$(period).pipe(map(r => summarizePools(r.body))), this.retryPools)),
  );
  readonly testnetDay$ = this.snapshot(() => testnetDay(this.api), this.retryFees);
  readonly fees$ = this.snapshot(() => this.api.getHistoricalBlockFees$('24h').pipe(map(r => summarizeFees(r.body))), this.retryFees);
  baseline(samples: {time: number; rate: number; x: number}[]): {time: number; rate: number; x: number} | undefined {
    return samples.find(sample => sample.time === this.reference);
  }

  readonly hash$ = this.hashPeriod.pipe(
    switchMap(range => this.snapshot(() => this.api.getHistoricalHashrate$(range).pipe(map(r => summarizeHashrate(r.body))), this.retryHash)),
  );

  constructor() {
    const seo = inject(SeoService);
    seo.setTitle(this.state.isAnyTestnet() ? $localize`:@@mining.testnet:Testnet mining` : $localize`Merged mining`);
    seo.setDescription($localize`Explore OP_CAT Layer hashrate, mining pool block shares, transaction fees and recent blocks.`);
    inject(WebsocketService).want(['blocks']);
  }

  focusPeak(bars: HTMLElement, data: FeeSummary): void {
    const field = this.bySample ? 'average' : 'fees';
    let peak = -1;
    data.hours.forEach((hour, i) => {
      if (hour.count && (peak < 0 || hour[field] > data.hours[peak][field])) {
        peak = i;
      }
    });
    bars.querySelectorAll('button')[peak]?.focus({ preventScroll: true });
  }

  moveHour(bars: HTMLElement, index: number, direction: 1 | -1): void {
    const buttons = bars.querySelectorAll('button');
    let next = index + direction;
    while (buttons[next]?.disabled) {
      next += direction;
    }
    buttons[next]?.focus({ preventScroll: true });
  }

  private snapshot<T>(request: () => Observable<T>, refresh: Subject<void>): Observable<{ data: T | null; loading: boolean }> {
    return visibleSnapshot(this.state.isBrowser, () => request().pipe(
      timeout(20000), retry({ count: 1, delay: 350 }), catchError(() => of(null))
    ), refresh).pipe(
      map(data => ({ data, loading: false })),
      startWith({ data: null, loading: true }),
    );
  }
}
