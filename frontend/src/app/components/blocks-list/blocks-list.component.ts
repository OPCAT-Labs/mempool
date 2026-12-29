import { blockFees, blockMetricTotal, recordCount, userTxCount } from '@app/shared/block-count';
import { compareValues, heightPage, parseHeight } from './blocks-page';
import { blockPage } from '@app/shared/block-feed';
import { saveCsv } from '../block/save-csv';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { AfterViewChecked, Component, ElementRef, OnInit, OnDestroy, ChangeDetectionStrategy, Input, Inject, LOCALE_ID } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, Subject, fromEvent, merge, of, timeout, Subscription, catchError, distinctUntilChanged, filter, map, scan, startWith, switchMap, tap, throttleTime } from 'rxjs';
import { BlockExtended } from '@interfaces/node-api.interface';
import { ApiService } from '@app/services/api.service';
import { StateService } from '@app/services/state.service';
import { WebsocketService } from '@app/services/websocket.service';
import { SeoService } from '@app/services/seo.service';
import { RelativeUrlPipe } from '@app/shared/pipes/relative-url/relative-url.pipe';

@Component({
  selector: 'app-blocks-list',
  templateUrl: './blocks-list.component.html',
  styleUrls: ['./blocks-list.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlocksList implements OnInit, OnDestroy, AfterViewChecked {
  readonly parentCoinbase = parentCoinbase;
  readonly userTxCount = userTxCount;
  readonly blockFees = blockFees;
  @Input() widget = false;
  readonly pageSize = 15;
  get maxSize(): number {
    return this.stateService.isBrowser && window.innerWidth < 768 ? 3 : 5;
  }
  readonly retry$ = new Subject<void>();
  readonly indexingAvailable = this.stateService.env.MINING_DASHBOARD;
  readonly auditAvailable = this.indexingAvailable && this.stateService.env.AUDIT;
  blocks$: Observable<BlockExtended[]>;
  blocksCount: number;
  page = 1;
  band: BlockExtended[] = [];
  ordered: BlockExtended[] = [];
  order = 'height';
  ascending = false;
  sample: BlockExtended[] = [];
  selectedHeight: number | null = null;
  private jumpPending = false;
  jumpError: 'format' | 'range' | 'moved' | null = null;
  missing = 0;

  jump(raw: string): void {
    const height = parseHeight(raw);
    this.jumpError = height === null ? 'format' : height >= this.blocksCount ? 'range' : null;
    if (this.jumpError) { return; }
    const page = heightPage(height, this.blocksCount, this.pageSize);
    this.selectedHeight = height;
    this.jumpPending = true;
    if (page !== this.page) {
      this.pageChange(page);
    } else if (!this.band.some(block => block.height === height)) {
      this.retry$.next();
    }
  }

  ngAfterViewChecked(): void {
    if (!this.jumpPending || !this.band.length || !this.stateService.isBrowser) { return; }
    const link = this.host.nativeElement.querySelector<HTMLAnchorElement>('tr.located .height a');
    if (!link) { return; }
    this.jumpPending = false;
    link.focus({preventScroll: true});
    link.scrollIntoView({block: 'center'});
  }

  toggleCompare(): void {
    this.sample = this.sample.length ? [] : this.ordered;
    this.left = 1;
    this.right = 0;
  }

  private updatePair(): void {
    if (!this.sample.length) { return; }
    const indices = [this.left, this.right].map(index =>
      this.ordered.findIndex(item => item.id === this.sample[index].id));
    // Never transfer a comparison to replacement blocks at the same height.
    this.sample = indices.includes(-1) ? [] : this.ordered;
    if (this.sample.length) { [this.left, this.right] = indices; }
  }

  chartKey(event: KeyboardEvent, index: number): void {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) { return; }
    const dir = /^(ar|fa|he)/.test(this.locale) ? -1 : 1;
    const last = this.band.length - 1;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? last :
      event.key === 'ArrowLeft' ? index - dir : event.key === 'ArrowRight' ? index + dir : null;
    if (target === null) { return; }
    event.preventDefault();
    event.stopPropagation();
    this.host.nativeElement.querySelectorAll<HTMLAnchorElement>('.spectrum a')[Math.max(0, Math.min(last, target))]?.focus();
  }

  get transactionChange(): number | null {
    const left = userTxCount(this.sample[this.left]);
    const right = userTxCount(this.sample[this.right]);
    return left === null || right === null ? null : right - left;
  }

  get feeChange(): number | null {
    const left = blockFees(this.sample[this.left]);
    const right = blockFees(this.sample[this.right]);
    return left === null || right === null ? null : right - left;
  }

  swapPair(): void {
    [this.left, this.right] = [this.right, this.left];
  }
  left = 0;
  right = 1;
  bandTotal: number | null = null;

  exportRows(): void {
    saveCsv('blocks-' + this.band[0].height + '.csv', [
      ['height', 'hash', 'timestamp_utc', 'pool', 'transactions', 'size_bytes', 'fees_sat', 'parent_coinbase', 'user_transactions', 'network', 'previous_hash'],
      ...this.ordered.map(row => [row.height, row.id, new Date(row.timestamp * 1000).toISOString(),
        row.extras?.pool?.name, recordCount(row), row.size, blockFees(row), parentCoinbase(row), userTxCount(row),
        this.stateService.network || 'mainnet', row.previousblockhash]),
    ]);
  }

  toggleDirection(): void {
    this.ascending = !this.ascending;
    this.sortRows(this.order);
  }

  sortRows(order: string): void {
    this.order = order;
    const rate = order === 'rate';
    const value = (row: BlockExtended): number | null => order === 'transactions' ? userTxCount(row) :
      order === 'bytes' ? row.size : order === 'fees' || rate ? blockFees(row) : row.height;
    this.ordered = [...this.band].sort((a, b) => compareValues(value(a), value(b), this.ascending,
      rate ? a.size : 1, rate ? b.size : 1) || b.height - a.height);
    this.updatePair();
  }
  bandPeak = 1;
  focusBlock?: BlockExtended;
  metric = 'transactions';
  unit = 'TX';

  valueOfBlock(item: BlockExtended): number | null {
    return this.metric === 'bytes' ? item.size : this.metric === 'fees' ? blockFees(item) : userTxCount(item);
  }

  setMetric(metric: string): void {
    this.metric = metric;
    this.unit = metric === 'bytes' ? 'B' : metric === 'fees' ? 'sat' : 'TX';
    const values = this.band.map(item => this.valueOfBlock(item));
    this.missing = values.filter(v => v === null).length;
    this.bandTotal = blockMetricTotal(values);
    this.bandPeak = Math.max(1, ...values.map(v => v ?? 0));
  }
  loadFailed = false;
  private navigation: Subscription;

  constructor(
    private host: ElementRef<HTMLElement>,
    private apiService: ApiService,
    private websocketService: WebsocketService,
    public stateService: StateService,
    private seoService: SeoService,
    private route: ActivatedRoute,
    private router: Router,
    private relativeUrlPipe: RelativeUrlPipe,
    @Inject(LOCALE_ID) private locale: string,
  ) {}

  ngOnInit(): void {
    if (!this.widget) {
      this.websocketService.want(['blocks']);
      this.seoService.setTitle($localize`:@@8a7b4bd44c0ac71b2e72de0398b303257f7d2f54:Blocks`);
      this.seoService.setDescription($localize`Browse OP_CAT Layer blocks, mining pools, transactions, block sizes and fees.`);
      const previousKey = /^(ar|fa|he)/.test(this.locale) ? 'ArrowRight' : 'ArrowLeft';
      this.navigation = this.stateService.keyNavigation$.pipe(
        filter(event => (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
          !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey &&
          !(event.target instanceof Element && event.target.closest('input,textarea,button,select,[contenteditable]'))),
        throttleTime(400),
      ).subscribe(event => this.pageChange(this.page + (event.key === previousKey ? -1 : 1)));
    }

    const pages$ = this.widget ? of(1) : this.route.paramMap.pipe(
      map(params => Math.max(1, Math.trunc(Number(params.get('page'))) || 1)),
      distinctUntilChanged()
    );

    const retry = this.stateService.isBrowser
      ? merge(this.retry$, fromEvent(window, 'online').pipe(filter(() => this.loadFailed)))
      : this.retry$;
    this.blocks$ = pages$.pipe(
      switchMap(page => retry.pipe(
        startWith(undefined),
        switchMap(() => {
          this.loadFailed = false;
          return this.loadPage(page).pipe(
            catchError(() => {
              this.loadFailed = true;
              return of([]);
            }),
            startWith(null),
          );
        }),
      )),
      tap(rows => {
        if (!this.widget) {
          this.band = rows || [];
          if (!rows && !this.jumpPending) {
            this.selectedHeight = null;
            this.jumpError = null;
          }
          if (this.band.length && this.selectedHeight !== null &&
              !this.band.some(item => item.height === this.selectedHeight)) {
            if (this.jumpPending) { this.jumpError = 'moved'; }
            this.selectedHeight = null;
            this.jumpPending = false;
          }
          this.sortRows(this.order);
          this.setMetric(this.metric);
          this.focusBlock = this.band.find(block => block.id === this.focusBlock?.id);
        }
      }),
    );
  }

  private loadPage(page: number): Observable<BlockExtended[]> {
    // Keep the height boundary fixed when paging through history.
    if (this.blocksCount && page > 1) {
      return this.loadHistory(page);
    }

    return this.apiService.getBlocks$(undefined).pipe(
      timeout(15000),
      map(rows => blockPage(rows, this.pageSize)),
      switchMap(blocks => {
        if (!blocks) {
          this.loadFailed = true;
          return of([]);
        }
        this.blocksCount = blocks[0].height + 1;
        if (page > 1) {
          return this.loadHistory(page);
        }

        this.page = 1;
        const count = this.widget ? 6 : this.pageSize;
        // Render HTTP data immediately, even while the socket is reconnecting.
        // Merge a batch of new heights or a replacement at the tip without
        // mutating shared blocks or counting a height twice.
        return this.stateService.blocks$.pipe(
          startWith([] as BlockExtended[]),
          scan((current, incoming) => {
            if (!incoming.length || incoming[0].height < current[0].height) {
              return current;
            }
            const oldest = incoming[incoming.length - 1];
            const previous = current.filter(block => block.height < oldest.height);
            const linked = previous[0]?.id === oldest.previousblockhash;
            return [...incoming, ...(linked ? previous : [])].slice(0, count);
          }, blocks.slice(0, count)),
          tap(latest => this.blocksCount = latest[0].height + 1),
        );
      }),
    );
  }

  private loadHistory(page: number): Observable<BlockExtended[]> {
    this.page = Math.min(page, Math.ceil(this.blocksCount / this.pageSize));
    const fromHeight = this.blocksCount - 1 - (this.page - 1) * this.pageSize;
    return this.apiService.getBlocks$(fromHeight).pipe(
      timeout(15000),
      map(rows => blockPage(rows, this.pageSize, fromHeight) ?? []),
      tap(blocks => this.loadFailed = !blocks.length),
    );
  }

  pageChange(page: number): void {
    if (page < 1 || !this.blocksCount || page > Math.ceil(this.blocksCount / this.pageSize)) {
      return;
    }
    this.router.navigate([this.relativeUrlPipe.transform('/blocks/'), page]);
  }

  ngOnDestroy(): void {
    this.navigation?.unsubscribe();
  }
}
