import { LanguageService } from '@app/services/language.service';
import { blockFees, blockMetricTotal, blockTotal, userTxCount } from '@app/shared/block-count';
import { usableHeader } from '@app/shared/block-feed';
import { countKey } from './count-memory';
import { assetCount } from './asset-count';
import { visibleSnapshot } from '@app/shared/visible-snapshot';
import { DuskMotionComponent } from './dusk-motion.component';
import { SkyCatComponent } from './sky-cat.component';
import { HashrateReferenceService } from '@app/services/hashrate-reference.service';
import { dailyHashrates, displayHashrate } from '@app/shared/hashrate-share';
import { MeteorDeliveryComponent } from './meteor-delivery.component';
import { MempoolDepotComponent } from './mempool-depot.component';
import { checkedRows } from './block-cut';
import { InclusionComponent } from './inclusion.component';
import { TxIndexComponent } from './tx-index.component';
import { parentHeight } from '@app/shared/parent-height';
import { ReadIssue, poolTrend, readIssue, retryAt } from './home-health';
import { TransactionPage, feeRate, validAmount } from './transaction-page';
import { cityWindow } from './city-window';
import { DayGridComponent } from './day-grid.component';
import { BlockSkyComponent } from './block-sky.component';
import { SkyBlockComponent } from './sky-block.component';
import { CrystalComponent } from './crystal.component';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { RelativeUrlPipe } from '@app/shared/pipes/relative-url/relative-url.pipe';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, ViewChild, inject, signal } from '@angular/core';
import {
  BehaviorSubject,
  Subject,
  EMPTY,
  Observable,
  catchError,
  combineLatest,
  defer,
  distinctUntilChanged,
  exhaustMap,
  filter,
  finalize,
  fromEvent,
  map,
  merge,
  of,
  race,
  retry,
  pairwise,
  scan,
  shareReplay,
  startWith,
  switchMap,
  take,
  takeUntil,
  timer,
  tap,
  throwError,
  timeout,
} from 'rxjs';
import { ApiService } from '@app/services/api.service';
import { SeoService } from '@app/services/seo.service';
import { StateService } from '@app/services/state.service';
import { TrackerService } from '@app/services/tracker.service';
import { WebsocketService } from '@app/services/websocket.service';
import { SharedModule } from '@app/shared/shared.module';
import { BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';
import { blockHistory, sparkline } from './explorer-stats';
import { testnetDay } from './testnet-day';

class UnusableSnapshot extends Error {}

@Component({
  selector: 'app-explorer',
  standalone: true,
  imports: [
    CommonModule,
    SharedModule,
    DayGridComponent,
    SkyBlockComponent,
    BlockSkyComponent,
    CrystalComponent,
    DuskMotionComponent,
    SkyCatComponent,
    MeteorDeliveryComponent,
    MempoolDepotComponent,
    TxIndexComponent,
    InclusionComponent,
  ],
  templateUrl: './explorer.component.html',
  styleUrls: ['./explorer.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExplorerComponent {
  readonly userTxCount = userTxCount;
  readonly blockFees = blockFees;
  readonly displayHashrate = displayHashrate;
  readonly compareTitle = $localize`:@@rate.compareTitle:OP_CAT as a percentage of the Bitcoin network hashrate. Both estimates cover the last 24 hours. The chart shows daily averages over the past month.`;
  readonly feesTitle = $localize`Total fees paid to miners in BTC over the last 24 hours`;
  readonly parentCoinbase = parentCoinbase;
  readonly parentHeight = parentHeight;
  showMining = false;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  comparing = false;
  comparedHeight: number | null = null;

  openComparison(): void {
    this.sampleBlock = null;
    this.batch = null;
    this.comparing = true;
    this.closeMining();
    this.compare(this.anchor.value);
    requestAnimationFrame(() => {
      this.scrollTop();
      document.querySelector<HTMLElement>('app-block-sky h1')?.focus({ preventScroll: true });
    });
  }
  compare(height: number | null): void {
    this.comparedHeight = height;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        compare: this.comparing ? (height ?? 'latest') : null,
        sky: null,
        ...(!this.comparing ? { metric: null } : {}),
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      preserveFragment: true,
    });
  }
  closeComparison(): void {
    this.comparing = false;
    this.compare(null);
    requestAnimationFrame(() => {
      const control = document.querySelector<HTMLButtonElement>('.orbit-launch');
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: 'nearest' });
    });
  }
  indexLink = false;
  indexed: BlockExtended[] | null = null;
  openIndex(rows: BlockExtended[]): void {
    this.sampleBlock = null;
    this.batch = null;
    this.indexed = rows.slice(0, 6);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { at: rows[0].height, view: 'fees' },
      replaceUrl: true,
    });
    this.closeMining();
    requestAnimationFrame(() => {
      this.scrollTop();
      document.querySelector<HTMLElement>('app-tx-index h1')?.focus({ preventScroll: true });
    });
  }
  closeIndex(): void {
    this.indexLink = false;
    this.indexed = null;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { at: this.anchor.value },
      replaceUrl: true,
    });
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>('.index-launch');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center' });
    });
  }
  showTable = false;
  cutConflict: string | null = null;
  private cutPending = false;
  private restoreCut(blocks: BlockExtended[]): void {
    if (!this.cutPending || !blocks?.length || blocks[0].height !== this.anchor.value || !this.state.isBrowser) {
      return;
    }
    this.cutPending = false;
    const params = this.route.snapshot.queryParamMap;
    const expected = params.get('block')?.toLowerCase();
    const current = blocks[0];
    if (params.getAll('block').length > 1 || params.getAll('at').length !== 1 ||
        params.getAll('view').length !== 1 || (params.has('block') && expected !== current.id)) {
      this.cutConflict = /^[a-f0-9]{64}$/.test(expected) ? expected : 'invalid';
      return;
    }
    const path = new RelativeUrlPipe(this.state).transform('/block');
    const slot = params.getAll('slot').length > 1 ? 'invalid' : params.get('slot');
    void this.router.navigate([path, current.id], {
      queryParams: { view: 'split', slot },
      state: { data: { block: current } },
      replaceUrl: true,
    });
  }

  @ViewChild('screen') private screen?: ElementRef<HTMLDialogElement>;
  @ViewChild('expandOverview') private overviewButton?: ElementRef<HTMLButtonElement>;
  expanded = false;

  openOverview(native = true): void {
    const dialog = this.screen?.nativeElement;
    if (!dialog || dialog.open) { return; }
    this.closeMining();
    this.candidate = null;
    this.expanded = true;
    dialog.showModal();
    const stage = dialog.querySelector<HTMLElement>('.screen-stage');
    // The modal itself fills the viewport on iOS and when restoring a shared link.
    if (native && document.fullscreenEnabled && stage?.requestFullscreen) {
      void stage.requestFullscreen().catch(() => { /* The modal is already open. */ });
    }
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    if (this.expanded && !document.fullscreenElement) {
      this.closeOverview();
    }
  }

  closeOverview(): void {
    if (!this.expanded) { return; }
    this.expanded = false;
    this.candidate = null;
    const dialog = this.screen?.nativeElement;
    const exit = document.fullscreenElement && dialog?.contains(document.fullscreenElement)
      ? document.exitFullscreen().catch(() => undefined)
      : Promise.resolve();
    dialog?.close();
    // The launcher is recreated when the overview returns to the page.
    void exit.then(() => requestAnimationFrame(() => {
      if (!this.expanded && dialog?.isConnected) {
        this.overviewButton?.nativeElement.focus({ preventScroll: true });
      }
    }));
    if (this.route.snapshot.queryParamMap.has('watch')) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { watch: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  readonly clock$ = timer(0, 1000).pipe(map(() => Math.floor(Date.now() / 1000)));

  explainCity = false;
  day = false;
  cityView = true;
  measure: 'all' | 'bytes' | 'fees' | 'count' = 'all';
  readonly measures = [
    { key: 'count', name: $localize`:@@wave.sky.count:Center · user txs` },
    { key: 'bytes', name: $localize`:@@wave.sky.size:Left · bytes` },
    { key: 'fees', name: $localize`:@@wave.sky.fees:Right · fees` },
  ] as const;
  metricOf(block: BlockExtended): number | null {
    return this.measure === 'bytes'
      ? block.size
      : this.measure === 'fees'
        ? blockFees(block)
        : userTxCount(block);
  }
  highest(block: BlockExtended, blocks: BlockExtended[]): boolean {
    const value = this.metricOf(block);
    return (
      this.cityView &&
      this.measure !== 'all' &&
      Number.isFinite(value) && value > 0 &&
      blocks.every((b) => (this.metricOf(b) ?? -1) <= value)
    );
  }
  extent(blocks: BlockExtended[], field: 'bytes' | 'fees'): number {
    return Math.max(
      1,
      ...blocks.map((block) => (field === 'bytes' ? block.size : (blockFees(block) ?? 0)))
    );
  }
  peak(blocks: BlockExtended[]): number {
    return Math.max(1, ...blocks.map((block) => userTxCount(block) ?? 0));
  }
  setLayout(table: boolean, city = false): void {
    this.cityView = city;
    this.showTable = table;
    this.candidate = null;
    this.traced = null;
    try {
      localStorage.setItem('opcat-block-layout', table ? 'table' : city ? 'city' : 'chain');
    } catch {
      /* optional preference */
    }
  }

  readonly blockLabel = $localize`:@@unified.home.block:Block details`;
  scrollTop(): void {
    window.scrollTo(0, 0);
    document.body.scrollTo(0, 0);
  }

  private miningTrigger?: HTMLElement;
  toggleMining(event: Event): void {
    event.stopPropagation();
    if (this.showMining) {
      this.closeMining(true);
      return;
    }
    this.miningTrigger = event.currentTarget as HTMLElement;
    this.showMining = true;
    requestAnimationFrame(() => {
      if (this.showMining) {
        document.getElementById('close-auxpow')?.focus({ preventScroll: true });
      }
    });
  }

  @HostListener('document:click')
  outsideProof(): void {
    if (this.showMining) {
      this.closeMining();
    }
  }

  @HostListener('document:keydown.escape')
  escape(): void {
    if (this.indexed || this.indexLink) {
      return;
    }
    if (this.comparing) {
      return;
    }
    this.closeMining(true);
    this.candidate = null;
  }

  closeMining(restoreFocus = false): void {
    this.showMining = false;
    if (restoreFocus) {
      this.miningTrigger?.focus();
    }
    this.miningTrigger = undefined;
  }

  walk(event: KeyboardEvent, track: HTMLElement, index: number): void {
    if (event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }
    const buttons = track.querySelectorAll<HTMLAnchorElement>('a.gem');
    const rtl = getComputedStyle(track).direction === 'rtl' ? -1 : 1;
    const positions = { Home: 0, End: buttons.length - 1, ArrowLeft: index - rtl, ArrowRight: index + rtl };
    if (!Object.prototype.hasOwnProperty.call(positions, event.key)) {
      return;
    }
    event.preventDefault();
    const target = buttons[positions[event.key as keyof typeof positions]];
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  protected readonly language = inject(LanguageService).getLanguage();
  protected readonly state = inject(StateService);

  private api = inject(ApiService);
  private tracker = inject(TrackerService);
  private socket = inject(WebsocketService);
  private seo = inject(SeoService);
  beginTracking(rows: TransactionStripped[]): void {
    this.sampleBlock = null;
    this.batch = rows.slice();
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLButtonElement>('.seen-exit');
      el?.focus({ preventScroll: true });
      document.getElementById('selected-feed')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }
  endTracking(): void {
    if (this.route.snapshot.queryParamMap.get('view') === 'track') {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { view: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
    this.batch = null;
    this.sampleBlock = null;
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.follow-batch')?.focus());
  }
  sampleBlock: string | null = null;
  batch: TransactionStripped[] | null = null;
  readonly confirmed = new BehaviorSubject(false);
  readonly paused = new BehaviorSubject(false);
  readonly loadingRows = [1, 2, 3, 4, 5, 6];

  // A progress message can arrive well before the first block. Keep the
  // snapshot request active until the socket has supplied a usable tip.
  private readonly connected = new BehaviorSubject(!this.state.isBrowser || navigator.onLine !== false);
  readonly online$ = combineLatest([
    this.state.connectionState$, this.socket.blockFeedReady$, this.connected,
  ]).pipe(
    map(([connection, ready, device]) => device && connection === 2 && ready),
    distinctUntilChanged(),
    shareReplay({ bufferSize: 1, refCount: true })
  );

  // A restricted network may permit HTTP but block the live socket.
  readonly refresh = new Subject<void>();
  readonly reading = signal(false);
  readonly resumeLabel = $localize`:@@polish15.home.resume:Resume updates`;
  readonly pauseLabel = $localize`:@@polish15.home.pause:Pause updates`;
  readonly snapshotClock$ = timer(0, 1000).pipe(map(() => Date.now()));
  readonly issue = signal<ReadIssue | null>(null);
  readonly retryUntil = signal(0);
  readonly nextRead = signal(0);
  disconnected(): boolean { return !this.connected.value; }

  private readonly restored = new Subject<void>();

  @HostListener('window:offline')
  lostConnection(): void { this.connected.next(false); }

  @HostListener('window:online')
  restoredConnection(): void {
    if (this.disconnected() || this.issue()) {
      this.connected.next(true);
      this.restored.next();
    }
  }

  secondsLeft(until: number, tick: number): number {
    return Math.max(0, Math.ceil((until - Math.max(Date.now(), tick ?? 0)) / 1000));
  }

  private readonly fallback$ = this.online$.pipe(
    switchMap(online => {
      if (online || !this.state.isBrowser) {
        this.nextRead.set(0);
        this.issue.set(null);
        return of(null);
      }
      const network = this.state.network;
      const schedule = new Subject<number>();
      let due = this.retryUntil();
      const reconnect$ = this.restored.pipe(tap(() => { due = this.retryUntil(); }));
      const visible$ = fromEvent(document, 'visibilitychange').pipe(filter(() => !document.hidden));
      return merge(timer(1200), this.state.connectionState$.pipe(filter(status => status === 0)), this.refresh, reconnect$).pipe(
        take(1),
        // Reschedule from completion, including reads that crossed a tab switch.
        switchMap(() => merge(
          schedule.pipe(startWith(due), switchMap(at => timer(Math.max(0, at - Date.now())))),
          visible$.pipe(filter(() => Date.now() >= due)), this.refresh, reconnect$
        )),
        filter(() => !document.hidden && navigator.onLine !== false && !this.disconnected() && Date.now() >= this.retryUntil()),
        exhaustMap(() => {
          this.retryUntil.set(0);
          this.nextRead.set(0);
          this.reading.set(true);
          const read$ = this.api.getInitData$().pipe(
            timeout(20000),
            map(data => {
              const accepted = this.socket.acceptSnapshot(data, network);
              if (!accepted) { throw new UnusableSnapshot(); }
              return accepted;
            }),
            retry({
              count: 1,
              delay: error => {
                const retryable = error instanceof UnusableSnapshot || error?.name === 'TimeoutError' ||
                  error?.status === 0 || error?.status >= 500;
                const wait = retryAt(error?.headers?.get('Retry-After'), Date.now());
                return retryable && !wait && !document.hidden ? timer(650) : throwError(() => error);
              },
            }),
            catchError(error => {
              const issue = error instanceof UnusableSnapshot ? 'invalid' : readIssue(error);
              const now = Date.now();
              this.issue.set(issue);
              this.retryUntil.set(retryAt(error?.headers?.get('Retry-After'), now) || (issue === 'limit' ? now + 30000 : 0));
              return of(null);
            })
          );
          // A real offline event invalidates an outstanding transport. Release
          // the busy state so returning online can retry immediately.
          const offline$ = fromEvent(window, 'offline').pipe(take(1), map(() => null));
          return race(read$, offline$).pipe(finalize(() => this.reading.set(false)));
        }),
        tap(data => {
          if (data) { this.issue.set(null); }
          due = Date.now() + 30000;
          if (!data && this.retryUntil() > Date.now()) { due = this.retryUntil(); }
          this.nextRead.set(due);
          schedule.next(due);
        }),
        map(data => ({ data, at: data ? Date.now() : null, failed: !data })),
        // Retain the last successful body for late subscribers, including
        // users resuming a paused feed or switching back from confirmed rows.
        scan((previous, current) => current.failed ? { ...previous, failed: true } : current)
      );
    }),
    shareReplay({ bufferSize: 1, refCount: true })
  );
  readonly readFailed$ = this.fallback$.pipe(map(result => !!result?.failed));
  private readonly snapshot$ = this.fallback$.pipe(
    filter(result => !!result?.data),
    map(result => result.data),
    distinctUntilChanged()
  );
  readonly lastRead$ = this.fallback$.pipe(map(result => result?.at));

  // If neither transport supplies a first block, try the independent block
  // list once. This cannot mark the pool live or claim a complete snapshot.
  private readonly firstBlocks$ = defer(() => {
    const network = this.state.network;
    return !this.state.isBrowser ? EMPTY : timer(7000, 1000).pipe(
      filter(() => !document.hidden && navigator.onLine !== false && !this.disconnected() && Date.now() >= this.retryUntil()),
      take(1),
      switchMap(() => this.api.getBlocks$(undefined).pipe(timeout(15000))),
      map(blocks => this.socket.acceptSnapshot({ blocks }, network)?.blocks),
      filter(blocks => !!blocks),
      takeUntil(merge(this.state.blocks$, this.snapshot$)),
      catchError(() => EMPTY)
    );
  });
  readonly latest$ = merge(
    this.state.blocks$,
    this.snapshot$.pipe(map(data => data.blocks)),
    this.firstBlocks$
  ).pipe(
    map(blocks => blocks.slice(0, 6)),
    shareReplay({ bufferSize: 1, refCount: true })
  );
  readonly anchor = new BehaviorSubject<number | null>(null);
  private held: BlockExtended[] | null = null;
  hold(blocks: BlockExtended[]): void {
    if (!blocks?.length) {
      return;
    }
    this.held = blocks.slice();
    this.setAnchor(blocks[0].height);
  }
  readonly blocks$ = this.anchor.pipe(
    switchMap((height) =>
      height === null
        ? this.latest$
        : this.held?.[0]?.height === height
          ? of(this.held)
          : this.api.getBlocks$(height).pipe(
              timeout(12000),
              map(rows => {
                const page = cityWindow(rows, height);
                return page.every(usableHeader) ? page : [];
              }),
              catchError(() => of([] as BlockExtended[])),
              startWith(null as BlockExtended[])
            )
    ),
    tap((blocks) => this.restoreCut(blocks)),
    shareReplay({ bufferSize: 1, refCount: true })
  );
  forward(latest: number): void {
    const next = this.anchor.value + 6;
    this.travel(next >= latest ? null : next);
  }
  travel(height: number | null): void {
    this.cutConflict = null;
    this.cutPending = false;
    this.indexLink = false;
    this.candidate = null;
    this.traced = null;
    this.held = null;
    this.setAnchor(height);
  }
  private setAnchor(height: number | null): void {
    this.anchor.next(height);
    if (this.comparing) {
      this.comparedHeight = height;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        at: height,
        view: null,
        band: null,
        block: null,
        slot: null,
        ...(this.comparing ? { compare: this.comparedHeight ?? 'latest', sky: null } : {}),
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      preserveFragment: true,
    });
  }
  candidate: number | null = null;
  traced: number | null = null;
  readonly regularCount$ = this.blocks$.pipe(map(blocks => blockTotal(blocks)));
  readonly jobs$ = this.blocks$.pipe(
    map((blocks) => {
      // Testnet parent scripts can repeat the child height. They are not BTC mainnet jobs.
      if (this.state.isAnyTestnet()) { return []; }
      const groups: { height: number | null; blocks: BlockExtended[] }[] = [];
      for (const block of blocks ?? []) {
        const height = parentHeight(parentCoinbase(block));
        const last = groups[groups.length - 1];
        const previous = last?.blocks[last.blocks.length - 1];
        if (
          height !== null &&
          last?.height === height &&
          previous.height === block.height + 1 &&
          previous.previousblockhash === block.id
        ) {
          last.blocks.push(block);
        } else {
          groups.push({ height, blocks: [block] });
        }
      }
      return groups.map((group) => ({
        ...group,
        bytes: blockMetricTotal(group.blocks.map(block => block.size)),
        fees: blockMetricTotal(group.blocks.map(blockFees)),
        txs: blockTotal(group.blocks),
      }));
    })
  );

  // Celebrate a real one-block advance only. Ignore initial data, reconnection
  // gaps, stale heights and reorganizations.
  readonly arrival$ = combineLatest([this.latest$, this.online$]).pipe(
    map(([blocks, online]) => online ? blocks[0] : null),
    distinctUntilChanged((a, b) => a?.id === b?.id),
    pairwise(),
    switchMap(([previous, tip]) => {
      // Cancel an in-flight announcement when the socket goes offline or the tip changes.
      if (!previous || !tip || tip.previousblockhash !== previous.id || tip.height !== previous.height + 1) {
        return of(null);
      }
      return timer(4600).pipe(map(() => null), startWith(tip.height));
    })
  );

  readonly pool$ = merge(
    this.state.mempoolInfo$,
    this.snapshot$.pipe(
      filter((data) => !!data.mempoolInfo),
      map((data) => data.mempoolInfo)
    )
  );
  readonly minimum$ = merge(
    this.state.recommendedFees$,
    this.snapshot$.pipe(
      filter((data) => !!data.fees),
      map((data) => data.fees)
    )
  );
  readonly retryDay = new BehaviorSubject(0);
  readonly dayState$ = this.retryDay.pipe(
    switchMap(() =>
      this.snapshot(() =>
        this.state.isAnyTestnet()
          ? testnetDay(this.api)
          : this.api.getHistoricalBlockFees$('24h').pipe(map((r) => blockHistory(r.body)))
      ).pipe(
        map((history) => ({ history, failed: !history })),
        startWith({ history: null, failed: false })
      )
    ),
    shareReplay({ bufferSize: 1, refCount: true })
  );
  readonly history$ = this.dayState$.pipe(map((state) => state.history));
  readonly power$ = this.snapshot(() =>
    this.api.getHistoricalHashrate$('1m').pipe(
      map(({ body }) => ({
        value:
          Number.isFinite(body.currentHashrate) && body.currentHashrate > 0
            ? body.currentHashrate / 1e18
            : null,
        line: sparkline(dailyHashrates(body.hashrates).map(h => h.avgHashrate)),
      }))
    )
  );
  readonly pendingLine$ = this.snapshot(() =>
    this.api.list2HStatistics$().pipe(
      map(samples => sparkline(poolTrend(samples)))
    )
  );
  readonly retryTokens = new Subject<void>();
  readonly retryCollections = new Subject<void>();
  readonly tokenBusy = signal(false);
  readonly collectionBusy = signal(false);
  readonly tokens$ = assetCount(this.state.isBrowser, () => this.tracker.getTokens(0, 0),
    countKey(this.state.network, 'CAT20'), this.retryTokens, value => this.tokenBusy.set(value));
  readonly collections$ = assetCount(this.state.isBrowser, () => this.tracker.getCollections(0, 0),
    countKey(this.state.network, 'CAT721'), this.retryCollections, value => this.collectionBusy.set(value));

  // One stream of IDs drives the cat, the flight and the crane, including
  // equal-count replacements and batches larger than the recent-tx list.
  readonly intake$ = this.online$.pipe(
    switchMap(online => online ? this.socket.mempoolIds$.pipe(startWith(null)) : of(null))
  );

  readonly rates$ = inject(HashrateReferenceService).day$;

  private openTracker = this.route.snapshot.queryParamMap.get('view') === 'track';
  private readonly recent$ = merge(
    this.state.transactions$,
    this.snapshot$.pipe(
      filter((data) => Array.isArray(data.transactions)),
      map((data) => data.transactions)
    )
  ).pipe(
    filter((txs) => !!txs),
    map((txs) => {
      const seen = new Set<string>();
      const visible = txs
        .filter((tx) => {
          if (typeof tx?.txid !== 'string' || !/^[0-9a-f]{64}$/i.test(tx.txid)) {
            return false;
          }
          const id = tx.txid.toLowerCase();
          if (seen.has(id)) {
            return false;
          }
          seen.add(id);
          return true;
        })
        .slice(0, 10);
      const page = new TransactionPage(visible);
      if (this.openTracker && page.rows.length && this.state.isBrowser) {
        this.openTracker = false;
        this.beginTracking(page.rows);
      }
      return page;
    })
  );
  readonly reloadFeed = new BehaviorSubject(0);
  private readonly mined$ = this.latest$.pipe(
    map((blocks) => blocks[0]),
    distinctUntilChanged((a, b) => a?.id === b?.id),
    switchMap((block) => this.reloadFeed.pipe(map(() => block))),
    switchMap((block) =>
      block
        ? this.api.getStrippedBlockTransactions$(block.id).pipe(
            timeout(12000),
            map((txs) => {
              const rows = checkedRows(txs, block.tx_count);
              const feed = new TransactionPage(rows ?? [], block, rows === null);
              feed.sort(this.feedOrder);
              return feed;
            }),
            catchError(() => of(new TransactionPage([], block, true))),
            startWith(null)
          )
        : of(new TransactionPage([], block, true))
    )
  );
  readonly transactions$ = combineLatest([this.confirmed, this.paused]).pipe(
    switchMap(([confirmed, paused]) => (paused ? EMPTY : confirmed ? this.mined$ : this.recent$))
  );

  constructor() {
    const cd = inject(ChangeDetectorRef);
    // The overview and comparison use the same route. Follow header navigation
    // and accept previous sky links, including sky=1 for the rolling tip.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      // Retired demo links open the overview without an extra Back entry.
      if (params.get('view') === 'print') {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { view: null },
          queryParamsHandling: 'merge',
          preserveFragment: true,
          replaceUrl: true,
        });
      }
      // Back, Forward and the logo can change the query without recreating this page.
      const watch = params.get('watch') === '1' && this.state.isBrowser && !params.has('view') && !params.has('compare');
      const raw = params.get('at');
      const at = !watch && /^(?:0|[1-9]\d{0,8})$/.test(raw ?? '') ? Number(raw) : null;
      this.cutPending = params.get('view') === 'split' && at !== null;
      this.cutConflict = null;
      this.indexLink = params.get('view') === 'fees' && at !== null;
      // An index opened from live blocks owns a snapshot while its parent stays live.
      if (!this.indexLink || this.indexed?.[0]?.height !== at) {
        this.indexed = null;
      }
      if (!this.indexed && this.anchor.value !== at) {
        this.held = null;
        this.candidate = null;
        this.traced = null;
        this.anchor.next(at);
      } else if (this.cutPending) {
        // Legacy split links must also resolve when already at the target height.
        this.anchor.next(at);
      }
      if (watch) {
        requestAnimationFrame(() => {
          if (this.route.snapshot.queryParamMap.get('watch') === '1') {
            this.openOverview(false);
            cd.markForCheck();
          }
        });
      }
      const legacy = params.get('sky');
      const target = params.get('compare') ?? (legacy === '1' ? 'latest' : legacy);
      const enabled = /^(?:latest|0|[1-9]\d{0,8})$/.test(target ?? '');
      this.comparing = enabled;
      this.comparedHeight = enabled && target !== 'latest' ? Number(target) : null;
      cd.markForCheck();
    });
    if (this.state.isBrowser) {
      try {
        this.cityView = !['chain', 'table'].includes(localStorage.getItem('opcat-block-layout'));
        this.showTable = localStorage.getItem('opcat-block-layout') === 'table';
      } catch {
        /* optional preference */
      }
    }
    this.seo.resetTitle();
    this.seo.resetDescription();
    this.socket.want(['blocks', 'stats', 'mempool-blocks']);
  }

  private snapshot<T>(load: () => Observable<T>): Observable<T> {
    return visibleSnapshot(this.state.isBrowser, () => load().pipe(
      timeout(20000),
      retry({ count: 1, delay: 600 }),
      catchError(() => of(null))
    ));
  }

  toggleFeed(): void {
    this.confirmed.next(!this.confirmed.value);
    if (this.paused.value) {
      this.paused.next(false);
    }
  }

  readonly valid = validAmount;
  readonly rate = feeRate;
  feedOrder = '';
  sortFeed(page: TransactionPage, order: string): void {
    page.sort(order);
    this.feedOrder = page.order;
  }
}
