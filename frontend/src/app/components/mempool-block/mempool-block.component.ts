import type { MaterialChange } from '@app/dashboard/mempool-material';
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ElementRef, ViewChild } from '@angular/core';
import { detectWebGL } from '@app/shared/graphs.utils';
import { StateService } from '@app/services/state.service';
import { ActivatedRoute } from '@angular/router';
import { switchMap, map, tap, filter, distinctUntilChanged, auditTime } from 'rxjs/operators';
import { isMempoolDelta, MempoolBlock } from '@interfaces/websocket.interface';
import { ApiService } from '@app/services/api.service';
import { OptimizedMempoolStats, TransactionStripped } from '@interfaces/node-api.interface';
import { EMPTY, Observable, Subject, catchError, combineLatest, fromEvent, merge, of, shareReplay, startWith, timeout, timer } from 'rxjs';
import { SeoService } from '@app/services/seo.service';
import { WebsocketService } from '@app/services/websocket.service';
import { BandMetric, ListScope, PendingOrder, PendingWindow, projectionTotals, wholeAmount } from './pending-window';
import { activityCsv, activityMetrics, PeakMetric } from './activity-peaks';

@Component({
  selector: 'app-mempool-block',
  templateUrl: './mempool-block.component.html',
  styleUrls: ['./mempool-block.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MempoolBlockComponent implements OnInit, OnDestroy {
  mempoolBlockIndex: number;
  mempoolBlock$: Observable<MempoolBlock>;
  feed$: Observable<{ txs: TransactionStripped[] | null; retry: boolean }>;
  list = new PendingWindow();
  ladder = false;
  metricBy: BandMetric = 'count';
  readonly bands = ['0', '>0 – <0.001', '0.001 – <0.01', '0.01 – <0.1', '0.1 – <1', '≥ 1'];
  readonly modes: { key: BandMetric; text: string }[] = [
    {key: 'count', text: $localize`:@@polish17.pending.count:Count`},
    {key: 'bytes', text: $localize`:@@polish17.pending.bytes:Size`},
    {key: 'fees', text: $localize`:@@polish17.pending.fees:Fees`},
  ];
  readonly views: { key: ListScope; text: string }[] = [
    {key: 'current', text: $localize`:@@polish17.pending.current:Current`},
    {key: 'added', text: $localize`:@@polish17.pending.added:New`},
    {key: 'kept', text: $localize`:@@polish17.pending.kept:Still here`},
    {key: 'left', text: $localize`:@@polish17.pending.left:Left`},
  ];
  readonly headings: { key: PendingOrder; name: string }[] = [
    { key: 'time', name: $localize`:@@polish14.pending.seenId:Transaction ID · time seen` },
    { key: 'vsize', name: $localize`:@@polish14.pending.size:Size` },
    { key: 'rate', name: $localize`:@@polish14.pending.rate:Fee rate` },
    { key: 'fee', name: $localize`:@@polish14.pending.fee:Fee` },
  ];
  @ViewChild('lines') private lines?: ElementRef<HTMLElement>;
  @ViewChild('bytes') private sizeField?: ElementRef<HTMLInputElement>;

  sortBy(order: PendingOrder): void {
    this.list.sort(order);
    this.scrollList();
  }

  filterBy(query: string): void {
    this.list.filter(query);
    this.scrollList();
  }

  moveLast(): void {
    this.list.last();
    this.scrollList();
    this.lines?.nativeElement.focus({ preventScroll: true });
  }

  move(direction: number): void {
    this.list.page(direction);
    this.scrollList();
    this.lines?.nativeElement.focus({ preventScroll: true });
  }

  compare(on: boolean): void {
    if (on) { this.list.mark(Date.now()); }
    else { this.list.release(); }
    this.scrollList();
  }
  scrollList(): void {
    if (this.lines) { this.lines.nativeElement.scrollTop = 0; }
  }

  openMatch(event: KeyboardEvent, panel: HTMLElement): void {
    if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) { return; }
    if (this.list.active && this.list.total === 1) {
      panel.querySelector<HTMLAnchorElement>('.lines a')?.click();
    }
  }

  rememberMatch(event: MouseEvent, selected: string): void {
    if (event.button || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) { return; }
    const { query, order, descending } = this.list;
    try {
      history.replaceState({ ...history.state, pendingView: {
        network: this.stateService.network, slot: this.mempoolBlockIndex, selected, query, order, descending,
        bands: [...this.list.selected], minSize: this.list.minSize,
      } }, '');
    } catch { /* Navigation still works in embedded browsers with restricted history. */ }
  }

  private resumePending = true;

  private restoreMatch(): void {
    this.resumePending = false;
    if (!this.stateService.isBrowser) { return; }
    const list = this.list;
    try {
      const view = history.state?.pendingView;
      if (!view || view.network !== this.stateService.network || view.slot !== this.mempoolBlockIndex || !list.resume(view)) { return; }
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (this.list !== list || !this.lines?.nativeElement.isConnected || list.query !== view.query) { return; }
        if (document.activeElement && !['MAIN', 'BODY'].includes(document.activeElement.tagName)) { return; }
        const link = Array.from(this.lines.nativeElement.querySelectorAll<HTMLAnchorElement>('a')).find(a => a.title === view.selected);
        link?.focus({ preventScroll: true });
        link?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }));
    } catch { /* Ignore an unavailable history entry, leaving the current projection intact. */ }
  }

  useMatch(): void {
    if (!this.sizeField || this.list.total !== 1) { return; }
    const tx = this.list.visible[0];
    if (!tx || tx.vsize > this.stateService.blockVSize) { return; }
    this.setSize(String(tx.vsize), tx);
    this.sizeField.nativeElement.focus({ preventScroll: true });
    this.sizeField.nativeElement.scrollIntoView({ block: 'center' });
  }

  downloadMatches(): void {
    if (!this.list.total) { return; }
    const network = this.stateService.network || 'mainnet';
    const context = this.list.baselineAt ? 'projection-' + this.list.scope + '-' : 'pending-';
    this.download(this.list.csv(), context + network + '-' + (this.mempoolBlockIndex + 1) + '-' + Date.now() + '.csv');
  }

  readonly seenAt = (epoch: number): number | null =>
    Number.isSafeInteger(epoch) && epoch > 0 && epoch <= 253402300799 ? epoch * 1000 : null;
  readonly validMedian = (rate: number): boolean => Number.isFinite(rate) && rate >= 0;
  private readonly retryProjection = new Subject<void>();
  intake$: Observable<MaterialChange>;
  webGlEnabled: boolean;
  rate$: Observable<{ perKB: number } | null>;
  source: TransactionStripped | null = null;
  choices: TransactionStripped[] = [];

  snapshotChoices(txs: TransactionStripped[]): void {
    // Keep rows still while the picker is open, even if the live feed advances.
    this.choices = txs.filter(tx => /^[\da-f]{64}$/i.test(tx?.txid) &&
      Number.isSafeInteger(tx.vsize) && tx.vsize > 0 && tx.vsize <= this.stateService.blockVSize &&
      Number.isSafeInteger(tx.fee) && tx.fee >= 0).slice(0, 6);
  }

  band(size: number, perKB: number): { min: number; max: number } | null {
    if (!size || perKB <= 0) {return null;}
    const fee = BigInt(this.estimate(size, perKB));
    const bytes = (n: bigint): number => Number(n * BigInt(1000) / BigInt(perKB));
    return { min: bytes(fee - BigInt(1)) + 1, max: Math.min(this.stateService.blockVSize, bytes(fee)) };
  }

  budgetInput = '';

  available(perKB: number): { bytes: number; missing: number | null } | null {
    const sat = wholeAmount(this.budgetInput);
    if (sat === null || perKB <= 0) { return null; }
    const bytes = BigInt(sat) * BigInt(1000) / BigInt(perKB);
    return {
      bytes: Math.min(this.stateService.blockVSize, Number(bytes)),
      missing: this.validSize ? this.estimate(this.validSize, perKB) - sat : null,
    };
  }

  sizeInput = '1000';

  get validSize(): number | null {
    const bytes = wholeAmount(this.sizeInput);
    return bytes > 0 && bytes <= this.stateService.blockVSize ? bytes : null;
  }

  setSize(value: string, tx: TransactionStripped | null = null): void {
    this.source = tx;
    this.sizeInput = value;
  }

  estimate(size: number, perKB: number): number {
    return Number((BigInt(size) * BigInt(perKB) + BigInt(999)) / BigInt(1000));
  }

  hours = 2;

  exportSamples(rows: OptimizedMempoolStats[]): void {
    const csv = activityCsv(rows);
    if (!csv) { return; }
    this.download(csv, 'mempool-' + rows[0].added + '.csv');
  }

  private download(csv: string, name: string): void {
    const file = document.createElement('a');
    file.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    file.download = name;
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 1000);
  }

  setWindow(hours: number): void {
    if (hours !== this.hours) {
      this.fixed = null;
      this.hours = hours;
      this.refresh.next();
    }
  }

  readonly refresh = new Subject<void>();

  selectMetric(metric: PeakMetric): void {
    if (metric === this.metric) { return; }
    this.metric = metric;
    this.selectInterval(null);
  }

  selectInterval(index: number | null): void {
    this.probe = null;
    this.interval = index;
  }

  adjacent(bars: { sample: OptimizedMempoolStats | null }[], current: number, direction: number): number | null {
    for (let i = current + direction; i >= 0 && i < bars.length; i += direction) {
      if (bars[i].sample) { return i; }
    }
    return null;
  }

  activityKey(event: KeyboardEvent, bars: { sample: OptimizedMempoolStats | null }[], current: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
    let index: number | null;
    switch (event.key) {
      case 'ArrowLeft': index = this.adjacent(bars, current, -1); break;
      case 'ArrowRight': index = this.adjacent(bars, current, 1); break;
      case 'Home': index = this.adjacent(bars, -1, 1); break;
      case 'End': index = this.adjacent(bars, bars.length, -1); break;
      default: return;
    }
    event.preventDefault();
    if (index === null) { return; }
    this.selectInterval(index);
    (event.currentTarget as HTMLElement).parentElement.querySelectorAll('button')[index].focus();
  }

  retryList(): void {
    this.retryProjection.next();
    this.websocketService.startTrackMempoolBlock(this.mempoolBlockIndex, true);
  }

  metric: PeakMetric = 'count';
  readonly units: Record<PeakMetric, string> = { count: 'TXs', total_fee: 'sat', mempool_byte_weight: 'B' };

  metricValue(sample: OptimizedMempoolStats): number {
    // The statistics endpoint stores four weight units per transaction byte.
    return this.metric === 'mempool_byte_weight' ? sample.mempool_byte_weight / 4 : sample[this.metric];
  }
  fixed: OptimizedMempoolStats | null = null;
  difference(a: number, b: number, divisor = 1): number | null {
    return Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b >= 0 ? (a - b) / divisor : null;
  }

  probe: OptimizedMempoolStats | null = null;
  readonly Math = Math;
  interval: number | null = null;
  private historyFailed = false;
  readonly activity$ = merge(
    this.refresh,
    this.stateService.isBrowser ? fromEvent(window, 'online').pipe(filter(() => this.historyFailed)) : EMPTY,
  ).pipe(
    startWith(undefined),
    tap(() => {
      this.historyFailed = false;
      this.fixed = null;
      this.selectInterval(null);
    }),
    switchMap(() => (this.hours === 2 ? this.api.list2HStatistics$() : this.api.list24HStatistics$()).pipe(
      timeout(20000),
      map(rows => {
        const data = activityMetrics(rows, this.hours * 3600 / 24);
        this.historyFailed = !Object.values(data).some(Boolean);
        return { data, loading: false };
      }),
      catchError(() => {
        this.historyFailed = true;
        return of({ data: null, loading: false });
      }),
      startWith({ data: null, loading: true }),
    )),
  );

  constructor(
    private api: ApiService,
    private route: ActivatedRoute,
    public stateService: StateService,
    private seoService: SeoService,
    private websocketService: WebsocketService,
  ) {
    this.webGlEnabled = this.stateService.isBrowser && detectWebGL();
  }

  ngOnInit(): void {
    this.websocketService.want(['blocks', 'stats', 'mempool-blocks']);
    this.rate$ = this.websocketService.currentMinimumFee$.pipe(map(minimumFee => {
      // Use integer satoshis per 1000 bytes to avoid rounding up any
      // floating-point noise left by the conversion to sat per byte.
      if (!Number.isFinite(minimumFee) || minimumFee < 0) { return null; }
      const rate = minimumFee * 1000;
      const perKB = Math.round(rate);
      return Number.isSafeInteger(perKB) && perKB >= 0 && Math.abs(rate - perKB) < 1e-6 &&
        Number.isSafeInteger(this.stateService.blockVSize * perKB) ? { perKB } : null;
    }));

    this.mempoolBlock$ = this.websocketService.mempoolReady$.pipe(
      switchMap(ready => ready ? combineLatest([this.route.paramMap, this.stateService.mempoolBlocks$]) : of(null)),
      map(current => {
        if (!current) { return null; }
        const [params, blocks] = current;
        const requested = Number(params.get('id'));
        const index = Number.isSafeInteger(requested) && requested >= 0 && requested < blocks.length ? requested : 0;
        const block = blocks[index] ?? {
          index: 0, blockSize: 0, blockVSize: 0, feeRange: [0, 0], medianFee: 0, nTx: 0, totalFees: 0,
        };
        if (this.mempoolBlockIndex !== index) {
          this.source = null;
          this.choices = [];
          this.list = new PendingWindow();
          this.ladder = false;
          this.mempoolBlockIndex = index;
          this.stateService.markBlock$.next({ mempoolBlockIndex: index });
        }
        this.seoService.setTitle(this.getOrdinal(block));
        this.seoService.setDescription($localize`Explore pending OP_CAT Layer transactions, sizes and fees in the projected block.`);
        this.websocketService.startTrackMempoolBlock(index);
        return block;
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    // The summary and rows can arrive in separate frames. Never pair the
    // previous slot's rows with the current count, including on reconnect.
    const list$ = this.stateService.liveMempoolBlockTransactions$.pipe(
      map(state => {
        if (!state) { return null; }
        const rows = Object.values(state.transactions);
        const totals = projectionTotals(rows);
        return totals ? { block: state.block, rows, ...totals } : null;
      }),
    );
    this.feed$ = combineLatest([this.mempoolBlock$, list$]).pipe(
      auditTime(0),
      map(([block, list]) => {
        if (!block?.nTx) { return []; }
        // Replacements can keep the same count but change the size or fee.
        if (list?.block !== this.mempoolBlockIndex || list.rows.length !== block.nTx) { return null; }
        return list.bytes === block.blockSize && list.fees === block.totalFees ? list.rows : null;
      }),
      distinctUntilChanged(),
      tap(txs => {
        if (txs) {
          this.list.update(txs);
          if (txs.length && this.resumePending) { this.restoreMatch(); }
        }
      }),
      switchMap(txs => txs ? of({ txs, retry: false }) : this.retryProjection.pipe(
        startWith(undefined),
        switchMap(() => timer(8000).pipe(
          map(() => ({ txs: null, retry: true })),
          startWith({ txs: null, retry: false }),
        )),
      )),
    );
    // A projection snapshot (including a resync) describes installed material.
    // Only incremental additions to the selected projection operate the crane.
    this.intake$ = this.route.paramMap.pipe(switchMap(() =>
      this.stateService.mempoolBlockUpdate$.pipe(
        filter(update => update.block === this.mempoolBlockIndex),
        map(update => isMempoolDelta(update)
          ? { added: update.added.map(tx => tx.txid), removed: update.removed }
          : null),
        startWith(null)
      )
    ));
  }

  ngOnDestroy(): void {
    this.stateService.markBlock$.next({});
    this.websocketService.stopTrackMempoolBlock();
  }

  getOrdinal(mempoolBlock: MempoolBlock): string {
    const blocksInBlock = Math.ceil(mempoolBlock.blockVSize / this.stateService.blockVSize);
    if (this.mempoolBlockIndex === 0) {
      return $localize`:@@bdf0e930eb22431140a2eaeacd809cc5f8ebd38c:Next Block`;
    } else if (this.mempoolBlockIndex === this.stateService.env.KEEP_BLOCKS_AMOUNT - 1 && blocksInBlock > 1) {
      return $localize`:@@mempool-block.stack.of.blocks:Stack of ${blocksInBlock}:INTERPOLATION: mempool blocks`;
    } else {
      return $localize`:@@mempool-block.block.no:Mempool block ${this.mempoolBlockIndex + 1}:INTERPOLATION:`;
    }
  }
}
