import { saveCsv } from './save-csv';
import { RankedRecord, RankScope, rankSummary, rankedRecords, recordSearch, visibleId } from './record-ranking';
import { blockFees, recordCount, userTxCount } from '@app/shared/block-count';
import { blockOrder } from '@app/shared/block-records';
import { blockId, requestedBlock } from '@app/shared/block-feed';
import { checkedRows } from '@app/dashboard/block-cut';
import { HttpErrorResponse } from '@angular/common/http';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { Component, OnInit, OnDestroy, ViewChildren, QueryList, ChangeDetectorRef } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, NavigationEnd, Params, Router } from '@angular/router';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { switchMap, tap, catchError, map, shareReplay, startWith, filter, timeout } from 'rxjs/operators';
import { Observable, of, Subscription, Subject, EMPTY, combineLatest, forkJoin } from 'rxjs';
import { StateService } from '@app/services/state.service';
import { SeoService } from '@app/services/seo.service';
import { WebsocketService } from '@app/services/websocket.service';
import { RelativeUrlPipe } from '@app/shared/pipes/relative-url/relative-url.pipe';
import { Acceleration, BlockAudit, BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';
import { ApiService } from '@app/services/api.service';
import { BlockOverviewGraphComponent } from '@components/block-overview-graph/block-overview-graph.component';
import { detectWebGL } from '@app/shared/graphs.utils';
import { seoDescriptionNetwork } from '@app/shared/common.utils';
import { PriceService, Price } from '@app/services/price.service';
import { CacheService } from '@app/services/cache.service';
import { ServicesApiServices } from '@app/services/services-api.service';
import { hexToColor, mix } from '@components/block-overview-graph/utils';
import { identifyPrioritizedTransactions } from '@app/shared/transaction.utils';

@Component({
  selector: 'app-block',
  templateUrl: './block.component.html',
  styleUrls: ['./block.component.scss'],
  styles: [`
    .loadingGraphs {
      position: absolute;
      top: 50%;
      left: calc(50% - 15px);
      z-index: 100;
    }
  `],
})
export class BlockComponent implements OnInit, OnDestroy {
  readonly parentCoinbase = parentCoinbase;
  readonly userTxCount = userTxCount;
  readonly blockFees = blockFees;
  readonly recordCount = recordCount;

  // Display the bytes as serialized. This does not verify the parent chain.
  auxFields(script: string): {root: string; size: number; nonce: number} | null {
    if (script.length % 2 || !/^[a-f0-9]+$/i.test(script)) {return null;}
    const index = script.toLowerCase().indexOf('fabe6d6d');
    if (index < 0 || index % 2 || script.length < index + 88) {return null;}
    const littleEndian = (offset: number): number =>
      parseInt(script.slice(index + offset, index + offset + 8).match(/../g).reverse().join(''), 16);
    const size = littleEndian(72);
    if (!size || (size & (size - 1))) {return null;}
    return { root: script.slice(index + 8, index + 72), size, nonce: littleEndian(80) };
  }
  network = '';
  block: BlockExtended;
  blockAudit: BlockAudit = undefined;
  blockHeight: number;
  lastBlockHeight: number;
  nextBlockHeight: number;
  blockHash: string;
  isLoadingBlock = true;
  latestBlock: BlockExtended;
  latestBlocks: BlockExtended[] = [];
  oobFees: number = 0;
  strippedTransactions: TransactionStripped[];
  accelerations: Acceleration[];
  overviewTransitionDirection: string;
  isLoadingOverview = true;
  error: HttpErrorResponse | 'invalid-block' | 'block-timeout' | null;
  rankBy = 'size';
  ascending = false;
  rankMaximum = 0;
  rankScope: RankScope = 'all';
  filtered = rankSummary([], [], 'all');
  readonly reloadSummary$ = new Subject<void>();
  readonly ascendingLabel = $localize`:@@polish16.block.ascending:Sort ascending`;
  readonly descendingLabel = $localize`:@@polish16.block.descending:Sort descending`;
  get lastRankOffset(): number {
    return Math.max(0, Math.floor((this.results.matches.length - 1) / this.rankLimit) * this.rankLimit);
  }
  private ranked: RankedRecord[] = [];
  results: ReturnType<typeof recordSearch> = { matches: [] };
  largestTransactions: (RankedRecord & { label: ReturnType<typeof visibleId> })[] = [];
  txQuery = '';
  rankOffset = 0;
  readonly rankLimit = 4;

  searchSummary(value: string): void {
    this.txQuery = value;
    const found = recordSearch(this.ranked, this.strippedTransactions?.[0]?.txid, value);
    this.filtered = rankSummary(found.matches, this.visualRows ?? [], this.rankScope);
    this.results = { ...found, matches: this.filtered.selected };
    this.showRanks(0);
  }

  scopeRanks(scope: RankScope): void {
    this.rankScope = this.rankScope === scope ? 'all' : scope;
    this.searchSummary(this.txQuery);
  }

  resetRanks(): void {
    this.rankScope = 'all';
    this.searchSummary('');
  }

  rankTransactions(by: string, ascending = by === 'position'): void {
    this.ascending = ascending;
    this.rankBy = by;
    this.ranked = rankedRecords(this.visualRows ?? [], by, ascending);
    this.rankMaximum = this.ranked.reduce((max, row) => Math.max(max, row.value), 0);
    this.searchSummary(this.txQuery);
  }

  navigateRanks(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) { return; }
    const next = event.key === 'End' ? this.lastRankOffset : event.key === 'Home' ? 0 :
      event.key === 'ArrowRight' ? this.rankOffset + this.rankLimit :
      event.key === 'ArrowLeft' ? this.rankOffset - this.rankLimit : null;
    if (next === null) { return; }
    event.preventDefault();
    event.stopPropagation();
    this.showRanks(next);
  }

  downloadRanks(): void {
    if (!this.visualRows || !this.results.matches.length) { return; }
    const network = this.stateService.isAnyTestnet() ? 'testnet' : 'mainnet';
    saveCsv('opcat-' + network + '-' + this.block.height + '-users.csv', [
      ['network', 'height', 'block', 'record', 'txid', 'bytes', 'fee_sat', 'sat_per_byte'],
      ...this.results.matches.map(row => {
        const tx = this.visualRows[row.position - 1];
        return [network, this.block.height, this.block.id, row.position, row.txid, tx.vsize, tx.fee, tx.fee / tx.vsize];
      })
    ]);
  }

  showRanks(offset: number): void {
    const { matches, hash } = this.results;
    if (offset < 0 || (offset && offset >= matches.length)) { return; }
    this.rankOffset = offset;
    this.largestTransactions = matches.slice(offset, offset + this.rankLimit)
      .map(row => ({ ...row, label: visibleId(row.txid, hash) }));
  }

  locateMatch(event: KeyboardEvent): void {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
    if (event.key === 'Escape' && (this.txQuery || this.rankScope !== 'all')) {
      event.preventDefault();
      this.resetRanks();
      return;
    }
    if (event.key !== 'Enter' || !this.txQuery.trim()) { return; }
    const { system, matches } = this.results;
    if (system || matches.length === 1) {
      event.preventDefault();
      this.locateTransaction(system ?? matches[0].txid);
    }
  }
  visualOpen = false;
  visualRows: TransactionStripped[] | null = null;
  visualSlot: number | null = null;
  visualTarget: { txid: string } | null = null;
  showMap = false;

  toggleVisualization(open: boolean): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        view: open ? 'split' : this.showAudit ? this.mode : null,
        slot: null,
      },
      queryParamsHandling: 'merge',
    });
  }

  private revealVisualization(): void {
    // Wait for both the route scroll restoration and the loaded block's summary.
    if (!this.visualOpen || this.isLoadingOverview || !this.stateService.isBrowser) { return; }
    const hash = this.blockHash;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (hash !== this.blockHash || !this.visualOpen || this.visualTarget) { return; }
      const section = document.getElementById('transaction-visualization');
      section?.scrollIntoView({ block: 'start' });
      section?.focus({ preventScroll: true });
    }));
  }

  locateTransaction(txid: string): void {
    const index = this.strippedTransactions?.findIndex(tx => tx.txid === txid) ?? -1;
    if (index < 0) { return; }
    // Use the verified list, whose position zero is the system record.
    const page = 1 + Math.floor(index / this.stateService.env.ITEMS_PER_PAGE);
    this.visualTarget = { txid };
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page, spend: null, data: null, join: null },
      queryParamsHandling: 'merge',
    });
  }

  block$: Observable<BlockExtended>;
  readonly retry$ = new Subject<void>();
  private readonly lowFee = hexToColor('b2ceff');
  private readonly highFee = hexToColor('2253cf');
  maxFeeRate = 0;
  readonly mapColor = (tx: TransactionStripped): ReturnType<typeof mix> => {
    const rate = tx.vsize > 0 && tx.fee > 0 ? tx.fee / tx.vsize : 0;
    return mix(this.lowFee, this.highFee, this.maxFeeRate ? rate / this.maxFeeRate : 0);
  };
  showDetails = false;
  showPreviousBlocklink = false;
  showNextBlocklink = false;
  overviewError: unknown = null;
  webGlEnabled = true;
  auditParamEnabled: boolean = false;
  auditSupported: boolean = this.stateService.env.AUDIT && this.stateService.env.BASE_MODULE === 'mempool' && this.stateService.env.MINING_DASHBOARD === true;
  auditModeEnabled: boolean = !this.stateService.hideAudit.value;
  auditAvailable = true;
  showAudit: boolean;
  isMobile = window.innerWidth <= 767.98;
  hoverTx: string;
  numMissing: number = 0;
  paginationMaxSize = window.matchMedia('(max-width: 670px)').matches ? 3 : 5;
  numUnexpected: number = 0;
  mode: 'projected' | 'actual' = 'projected';
  currentQueryParams: Params;

  overviewSubscription: Subscription;
  accelerationsSubscription: Subscription;
  keyNavigationSubscription: Subscription;
  blocksSubscription: Subscription;
  cacheBlocksSubscription: Subscription;
  networkChangedSubscription: Subscription;
  queryParamsSubscription: Subscription;
  timeLtrSubscription: Subscription;
  timeLtr: boolean;
  childChangeSubscription: Subscription;
  auditPrefSubscription: Subscription;
  isAuditEnabledSubscription: Subscription;
  oobSubscription: Subscription;
  priceSubscription: Subscription;
  blockConversion: Price;

  @ViewChildren('blockGraphProjected') blockGraphProjected: QueryList<BlockOverviewGraphComponent>;
  @ViewChildren('blockGraphActual') blockGraphActual: QueryList<BlockOverviewGraphComponent>;

  constructor(
    private route: ActivatedRoute,
    private location: Location,
    private router: Router,
    private electrsApiService: ElectrsApiService,
    public stateService: StateService,
    private seoService: SeoService,
    private websocketService: WebsocketService,
    private relativeUrlPipe: RelativeUrlPipe,
    private apiService: ApiService,
    private priceService: PriceService,
    private cacheService: CacheService,
    private servicesApiService: ServicesApiServices,
    private cd: ChangeDetectorRef,
  ) {
    this.webGlEnabled = this.stateService.isBrowser && detectWebGL();
  }

  ngOnInit(): void {
    this.websocketService.want(['blocks', 'mempool-blocks']);
    this.network = this.stateService.network;

    this.timeLtrSubscription = this.stateService.timeLtr.subscribe((ltr) => {
      this.timeLtr = !!ltr;
    });

    this.setAuditAvailable(this.auditSupported);

    if (this.auditSupported) {
      this.isAuditEnabledSubscription = this.isAuditEnabledFromParam().subscribe(auditParam => {
        if (this.auditParamEnabled) {
          this.auditModeEnabled = auditParam;
        } else {
          this.auditPrefSubscription = this.stateService.hideAudit.subscribe(hide => {
            this.auditModeEnabled = !hide;
            this.showAudit = this.auditAvailable && this.auditModeEnabled;
          });
        }
      });
    }

    this.cacheBlocksSubscription = this.cacheService.loadedBlocks$.subscribe((block) => {
      this.loadedCacheBlock(block);
    });

    this.blocksSubscription = this.stateService.blocks$
      .subscribe((blocks) => {
        this.latestBlock = blocks[0];
        this.latestBlocks = blocks;
        this.setNextAndPreviousBlockLink();

        for (const block of blocks) {
          if (block.id === this.blockHash) {
            if (block.height === this.blockHeight && (!block.height || block.previousblockhash === this.block?.previousblockhash)) {
              this.block = this.displayBlock(block);
            }
          } else if (block.height === this.block?.height) {
            this.block.stale = true;
            this.block.canonical = block.id;
          }
        }
      });

    this.block$ = combineLatest([this.route.paramMap, this.retry$.pipe(startWith(undefined))]).pipe(
      switchMap(([params]) => {
        const blockHash: string = params.get('id') || '';
        this.block = undefined;
        this.error = undefined;
        this.blockHeight = undefined;
        this.blockHash = undefined;
        this.ranked = [];
        this.results = { matches: [] };
        this.largestTransactions = [];
        this.txQuery = '';
        this.rankScope = 'all';
        this.rankOffset = 0;
        this.showMap = false;
        this.visualRows = null;
        this.visualTarget = null;
        this.isLoadingOverview = true;
        this.strippedTransactions = undefined;
        this.blockAudit = undefined;
        this.accelerations = undefined;
        this.oobFees = 0;

        this.isLoadingBlock = true;
        this.seoService.clearSoft404();
        this.seoService.resetTitle();
        this.seoService.resetDescription();
        const isHeight = /^\d{1,10}$/.test(blockHash);
        const height = isHeight ? Number(blockHash) : undefined;
        const id = blockId(blockHash);
        if (isHeight) {
          this.blockHeight = height;
          this.stateService.markBlock$.next({ blockHeight: this.blockHeight });
        } else {
          this.stateService.markBlock$.next({});
        }
        document.body.scrollTo(0, 0);

        const cached = this.latestBlocks.find(block => isHeight ? block.height === height : block.id === id);
        if (cached && recordCount(cached) !== null) {
          return of(cached);
        }
        const linkedBlock = id && requestedBlock(history.state?.data?.block, id);
        if (linkedBlock && recordCount(linkedBlock) !== null) { return of(linkedBlock); }

        const hash$ = isHeight ? this.electrsApiService.getBlockHashFromHeight$(height) : of(id);
        return hash$.pipe(
          switchMap(value => {
            const hash = blockId(value);
            if (!hash) { return of(null); }
            return this.apiService.getBlock$(hash).pipe(map(row => requestedBlock(row, hash, height)));
          }),
          timeout(15000),
          map(block => {
            if (!block) { throw new Error('Invalid block response'); }
            return block;
          }),
          catchError(err => {
            this.error = err instanceof HttpErrorResponse ? err : err?.name === 'TimeoutError' ? 'block-timeout' : 'invalid-block';
            this.isLoadingBlock = false;
            this.isLoadingOverview = false;
            if (err.status === 404) {
              this.seoService.logSoft404();
            }
            return EMPTY;
          })
        );
      }),
      tap((block: BlockExtended) => {
        this.seoService.updateCanonical(this.relativeUrlPipe.transform('/block/' + block.id));
        this.updateAuditAvailableFromBlockHeight(block.height);
        this.block = this.displayBlock(block);
        this.blockHeight = block.height;
        this.blockHash = block.id;
        this.lastBlockHeight = this.blockHeight;
        this.nextBlockHeight = block.height + 1;
        this.setNextAndPreviousBlockLink();

        this.seoService.setTitle($localize`:@@block.component.browser-title:Block ${block.height}:BLOCK_HEIGHT:: ${block.id}:BLOCK_ID:`);
        if( this.stateService.network === 'liquid' || this.stateService.network === 'liquidtestnet' ) {
          this.seoService.setDescription($localize`:@@meta.description.liquid.block:See size, weight, fee range, included transactions, and more for Liquid${seoDescriptionNetwork(this.stateService.network)} block ${block.height}:BLOCK_HEIGHT: (${block.id}:BLOCK_ID:).`);
        } else {
          this.seoService.setDescription($localize`Explore transactions, mining pool data and fees for OP_CAT Layer block ${block.height}.`);
        }
        this.isLoadingBlock = false;
        this.stateService.markBlock$.next({ blockHeight: this.blockHeight });
        this.isLoadingOverview = true;
        this.overviewError = null;

        const cachedBlock = this.cacheService.getCachedBlock(block.height);
        if (!cachedBlock) {
          this.cacheService.loadBlock(block.height);
        } else {
          this.loadedCacheBlock(cachedBlock);
        }
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    this.overviewSubscription = this.block$.pipe(
      switchMap(block => this.reloadSummary$.pipe(startWith(undefined), map(() => block))),
      switchMap((block) => {
        this.isLoadingOverview = true;
        this.overviewError = null;
        return forkJoin([
          this.apiService.getStrippedBlockTransactions$(block.id)
            .pipe(
              timeout(12000),
              catchError((err) => {
                this.overviewError = err;
                return of(null);
              })
            ),
          !this.isAuditAvailableFromBlockHeight(block.height) ? of(null) : this.apiService.getBlockAudit$(block.id)
            .pipe(
              timeout(12000),
              catchError((err) => {
                this.overviewError = err;
                return of(null);
              })
            )
        ]).pipe(map(([transactions, blockAudit]) => ({ block, transactions, blockAudit })));
      })
    )
    .subscribe(({ block, transactions, blockAudit }) => {
      // A new route can be waiting on its block header when an older summary arrives.
      if (block.id !== this.blockHash || !this.block) { return; }
      this.strippedTransactions = blockOrder(transactions, block.tx_count);
      this.visualRows = checkedRows(this.strippedTransactions, block.tx_count);
      this.maxFeeRate = this.strippedTransactions.reduce((max, tx) =>
        tx.vsize > 0 ? Math.max(max, tx.fee / tx.vsize) : max, 0);
      this.rankTransactions(this.rankBy, this.ascending);
      this.blockAudit = blockAudit;

      this.setupBlockAudit();
      this.isLoadingOverview = false;
      this.revealVisualization();
    });

    this.accelerationsSubscription = this.block$.pipe(
      switchMap((block) => {
        return this.stateService.env.ACCELERATOR === true && block.height > 819500
          ? this.servicesApiService.getAllAccelerationHistory$({ blockHeight: block.height })
            .pipe(catchError(() => {
              return of([]);
            }))
          : of([]);
      })
    ).subscribe((accelerations) => {
      this.accelerations = accelerations;
      if (accelerations.length && this.strippedTransactions) { // Don't call setupBlockAudit if we don't have transactions yet; it will be called later in overviewSubscription
        this.setupBlockAudit();
      }
    });

    this.oobSubscription = this.block$.pipe(
      filter(() => this.stateService.env.PUBLIC_ACCELERATIONS === true && this.stateService.network === ''),
      switchMap((block) => this.apiService.getAccelerationsByHeight$(block.height)
        .pipe(
          map(accelerations => {
            return { block, accelerations };
          }),
          catchError(() => {
            return of({ block, accelerations: [] });
        }))
      ),
    ).subscribe(({ block, accelerations}) => {
      let totalFees = 0;
      for (const acc of accelerations) {
        totalFees += acc.boost_cost;
      }
      this.oobFees = totalFees;
      if (block && this.block && this.blockAudit && block?.height === this.block?.height) {
        this.blockAudit.feeDelta = this.blockAudit.expectedFees > 0 ? (this.blockAudit.expectedFees - (this.block.extras.totalFees + this.oobFees)) / this.blockAudit.expectedFees : 0;
      }
    },
    (error) => {
      this.error = error;
      this.isLoadingBlock = false;
      this.isLoadingOverview = false;
    });

    this.networkChangedSubscription = this.stateService.networkChanged$
      .subscribe((network) => this.network = network);

    this.queryParamsSubscription = this.route.queryParams.subscribe((params) => {
      this.currentQueryParams = params;
      const open = params.view === 'split';
      const slot = params.slot === undefined ? null :
        typeof params.slot === 'string' && /^[1-9]\d{0,8}$/.test(params.slot) ? Number(params.slot) : 0;
      if (open !== this.visualOpen || this.visualSlot !== slot) {
        this.showMap = false;
        this.visualTarget = null;
        this.visualOpen = open;
        this.visualSlot = slot;
        this.revealVisualization();
      }
      if (params.showDetails === 'true') {
        this.showDetails = true;
      } else {
        this.showDetails = false;
      }
      if (params.view === 'projected') {
        this.mode = 'projected';
      } else {
        this.mode = 'actual';
      }
      this.setupBlockGraphs();
    });

    // NavigationEnd also sets a default link. A synchronous cache hit or a
    // pagination change must keep the resolved block ID in the share link.
    this.queryParamsSubscription.add(this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd && this.block) {
        this.seoService.updateCanonical(this.relativeUrlPipe.transform('/block/' + this.block.id));
      }
    }));

    this.keyNavigationSubscription = this.stateService.keyNavigation$.subscribe((event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || !this.block) { return; }
      if (event.target instanceof Element && event.target.closest(
        '#transaction-visualization, app-block-lens, app-block-transactions, .sizes, select, [contenteditable="true"]'
      )) { return; }
      const prevKey = this.timeLtr ? 'ArrowLeft' : 'ArrowRight';
      const nextKey = this.timeLtr ? 'ArrowRight' : 'ArrowLeft';
      if (this.showPreviousBlocklink && event.key === prevKey && this.nextBlockHeight - 2 >= 0) {
        this.navigateToPreviousBlock();
      }
      if (event.key === nextKey && this.latestBlock && this.block) {
        if (this.showNextBlocklink) {
          this.navigateToNextBlock();
        } else {
          this.router.navigate([this.relativeUrlPipe.transform('/mempool-block'), '0']);
        }
      }
    });

    if (this.priceSubscription) {
      this.priceSubscription.unsubscribe();
    }
    this.priceSubscription = combineLatest([this.stateService.fiatCurrency$, this.block$]).pipe(
      switchMap(([currency, block]) => {
        return this.priceService.getBlockPrice$(block.timestamp, true, currency).pipe(
          tap((price) => {
            this.blockConversion = price;
          })
        );
      })
    ).subscribe();
  }

  ngAfterViewInit(): void {
    this.childChangeSubscription = combineLatest([this.blockGraphProjected.changes.pipe(startWith(null)), this.blockGraphActual.changes.pipe(startWith(null))]).subscribe(() => {
      this.setupBlockGraphs();
    });
  }

  ngOnDestroy(): void {
    this.stateService.markBlock$.next({});
    this.overviewSubscription?.unsubscribe();
    this.accelerationsSubscription?.unsubscribe();
    this.keyNavigationSubscription?.unsubscribe();
    this.blocksSubscription?.unsubscribe();
    this.cacheBlocksSubscription?.unsubscribe();
    this.networkChangedSubscription?.unsubscribe();
    this.queryParamsSubscription?.unsubscribe();
    this.timeLtrSubscription?.unsubscribe();
    this.childChangeSubscription?.unsubscribe();
    this.auditPrefSubscription?.unsubscribe();
    this.isAuditEnabledSubscription?.unsubscribe();
    this.oobSubscription?.unsubscribe();
    this.priceSubscription?.unsubscribe();
    this.blockGraphProjected.forEach(graph => {
      graph.destroy();
    });
    this.blockGraphActual.forEach(graph => {
      graph.destroy();
    });
  }

  toggleShowDetails(): void {
    if (this.showDetails) {
      this.showDetails = false;
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { showDetails: false },
        queryParamsHandling: 'merge',
        fragment: 'block'
      });
    } else {
      this.showDetails = true;
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { showDetails: true },
        queryParamsHandling: 'merge',
        fragment: 'details'
      });
    }
  }

  navigateToPreviousBlock(): void  {
    if (!this.block) {
      return;
    }
    const block = this.latestBlocks.find((b) => b.id === this.block.previousblockhash);
    this.router.navigate([this.relativeUrlPipe.transform('/block/'),
      block ? block.id : this.block.previousblockhash], { state: { data: { block, blockHeight: this.nextBlockHeight - 2 } } });
  }

  navigateToNextBlock(): void  {
    const block = this.latestBlocks.find((b) => b.height === this.nextBlockHeight);
    this.router.navigate([this.relativeUrlPipe.transform('/block/'),
      block ? block.id : this.nextBlockHeight], { state: { data: { block, blockHeight: this.nextBlockHeight } } });
  }

  setNextAndPreviousBlockLink(): void {
    this.showPreviousBlocklink = this.block?.height > 0 && !!this.block.previousblockhash;
    this.showNextBlocklink = this.latestBlock?.height > this.blockHeight;
  }

  setupBlockAudit(): void {
    const transactions = this.strippedTransactions || [];
    const blockAudit = this.blockAudit;
    const accelerations = this.accelerations || [];

    const acceleratedInBlock = {};
    for (const acc of accelerations) {
      if (acc.pools?.some(pool => pool === this.block?.extras?.pool.id)) {
        acceleratedInBlock[acc.txid] = acc;
      }
    }

    for (const tx of transactions) {
      if (acceleratedInBlock[tx.txid]) {
        tx.acc = true;
        const acceleration = acceleratedInBlock[tx.txid];
        const boostCost = acceleration.boostCost || acceleration.bidBoost;
        const acceleratedFeeRate = Math.max(acceleration.effectiveFee, acceleration.effectiveFee + boostCost) / acceleration.effectiveVsize;
        if (acceleratedFeeRate > tx.rate) {
          tx.rate = acceleratedFeeRate;
        }
      } else {
        tx.acc = false;
      }
    }

    if (transactions && blockAudit) {
      const inTemplate = {};
      const inBlock = {};
      const isUnseen = {};
      const isAdded = {};
      const isPrioritized = {};
      const isDeprioritized = {};
      const isCensored = {};
      const isMissing = {};
      const isSelected = {};
      const isFresh = {};
      const isSigop = {};
      const isRbf = {};
      const isAccelerated = {};
      this.numMissing = 0;
      this.numUnexpected = 0;

      if (blockAudit?.template) {
        // augment with locally calculated *de*prioritized transactions if possible
        const { prioritized, deprioritized } = identifyPrioritizedTransactions(transactions);
        // but if the local calculation produces returns unexpected results, don't use it
        let useLocalDeprioritized = deprioritized.length < (transactions.length * 0.1);
        for (const tx of prioritized) {
          if (!isPrioritized[tx] && !isAccelerated[tx]) {
            useLocalDeprioritized = false;
            break;
          }
        }

        for (const tx of blockAudit.template) {
          inTemplate[tx.txid] = true;
          if (tx.acc) {
            isAccelerated[tx.txid] = true;
          }
        }
        for (const tx of transactions) {
          inBlock[tx.txid] = true;
        }
        for (const txid of blockAudit.unseenTxs || []) {
          isUnseen[txid] = true;
        }
        for (const txid of blockAudit.addedTxs) {
          isAdded[txid] = true;
        }
        for (const txid of blockAudit.prioritizedTxs) {
          isPrioritized[txid] = true;
        }
        if (useLocalDeprioritized) {
          for (const txid of deprioritized || []) {
            isDeprioritized[txid] = true;
          }
        }
        for (const txid of blockAudit.missingTxs) {
          isCensored[txid] = true;
        }
        for (const txid of blockAudit.freshTxs || []) {
          isFresh[txid] = true;
        }
        for (const txid of blockAudit.sigopTxs || []) {
          isSigop[txid] = true;
        }
        for (const txid of blockAudit.fullrbfTxs || []) {
          isRbf[txid] = true;
        }
        for (const txid of blockAudit.acceleratedTxs || []) {
          isAccelerated[txid] = true;
        }
        // set transaction statuses
        for (const tx of blockAudit.template) {
          tx.context = 'projected';
          if (isCensored[tx.txid]) {
            tx.status = 'censored';
          } else if (inBlock[tx.txid]) {
            tx.status = 'found';
          } else {
            if (isFresh[tx.txid]) {
              if (tx.rate - (tx.fee / tx.vsize) >= 0.1) {
                tx.status = 'freshcpfp';
              } else {
                tx.status = 'fresh';
              }
            } else if (isSigop[tx.txid]) {
              tx.status = 'sigop';
            } else if (isRbf[tx.txid]) {
              tx.status = 'rbf';
            } else {
              tx.status = 'missing';
            }
            isMissing[tx.txid] = true;
            this.numMissing++;
          }
          if (isAccelerated[tx.txid]) {
            tx.status = 'accelerated';
          }
        }
        let anySeen = false;
        for (let index = transactions.length - 1; index >= 0; index--) {
          const tx = transactions[index];
          tx.context = 'actual';
          if (index === 0) {
            tx.status = null;
          } else if (isPrioritized[tx.txid]) {
            if (isAdded[tx.txid] || (blockAudit.version > 0 && isUnseen[tx.txid])) {
              tx.status = 'added_prioritized';
            } else {
              tx.status = 'prioritized';
            }
          } else if (isDeprioritized[tx.txid]) {
            if (isAdded[tx.txid] || (blockAudit.version > 0 && isUnseen[tx.txid])) {
              tx.status = 'added_deprioritized';
            } else {
              tx.status = 'deprioritized';
            }
          } else if (isAdded[tx.txid] && (blockAudit.version === 0 || isUnseen[tx.txid])) {
            tx.status = 'added';
          } else if (inTemplate[tx.txid]) {
            anySeen = true;
            tx.status = 'found';
          } else if (isRbf[tx.txid]) {
            tx.status = 'rbf';
          } else if (isUnseen[tx.txid] && anySeen) {
            tx.status = 'added';
          } else {
            tx.status = 'selected';
            isSelected[tx.txid] = true;
            this.numUnexpected++;
          }
          if (isAccelerated[tx.txid]) {
            tx.status = 'accelerated';
          }
        }
        for (const tx of transactions) {
          inBlock[tx.txid] = true;
        }

        blockAudit.feeDelta = blockAudit.expectedFees > 0 ? (blockAudit.expectedFees - (this.block?.extras.totalFees + this.oobFees)) / blockAudit.expectedFees : 0;
        blockAudit.weightDelta = blockAudit.expectedWeight > 0 ? (blockAudit.expectedWeight - this.block?.weight) / blockAudit.expectedWeight : 0;
        blockAudit.txDelta = blockAudit.template.length > 0 ? (blockAudit.template.length - this.block?.tx_count) / blockAudit.template.length : 0;
        this.blockAudit = blockAudit;
        this.setAuditAvailable(true);
      } else {
        this.setAuditAvailable(false);
      }
    } else {
      this.setAuditAvailable(false);
    }

    this.setupBlockGraphs();
    this.cd.markForCheck();
  }

  setupBlockGraphs(): void {
    if (this.blockAudit || this.strippedTransactions) {
      this.blockGraphProjected.forEach(graph => {
        graph.destroy();
        if (this.isMobile && this.mode === 'actual') {
          graph.setup(this.blockAudit?.transactions || this.strippedTransactions ||  []);
        } else {
          graph.setup(this.blockAudit?.template || []);
        }
      });
      this.blockGraphActual.forEach(graph => {
        graph.destroy();
        graph.setup(this.blockAudit?.transactions || this.strippedTransactions || []);
      });
    }
  }

  onResize(event: Event): void {
    const target = event.target as Window;
    const isMobile = target.innerWidth <= 767.98;
    const changed = isMobile !== this.isMobile;
    this.isMobile = isMobile;
    this.paginationMaxSize = target.innerWidth < 670 ? 3 : 5;

    if (changed && this.showAudit && !this.visualOpen) {
      this.changeMode(this.mode);
    }
  }

  changeMode(mode: 'projected' | 'actual'): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { showDetails: this.showDetails, view: mode, slot: null },
      queryParamsHandling: 'merge',
      fragment: 'overview'
    });
  }

  onTxClick(event: { tx: TransactionStripped, keyModifier: boolean }): void {
    const url = new RelativeUrlPipe(this.stateService).transform(`/tx/${event.tx.txid}`);
    if (!event.keyModifier) {
      this.router.navigate([url]);
    } else {
      window.open(url, '_blank');
    }
  }

  onTxHover(txid: string): void {
    if (txid && txid.length) {
      this.hoverTx = txid;
    } else {
      this.hoverTx = null;
    }
  }

  setAuditAvailable(available: boolean): void {
    this.auditAvailable = available;
    this.showAudit = this.auditAvailable && this.auditModeEnabled && this.auditSupported;
  }

  toggleAuditMode(): void {
    this.stateService.hideAudit.next(this.auditModeEnabled);

    const queryParams = { ...this.currentQueryParams };
    delete queryParams['audit'];

    let newUrl = this.router.url.split('?')[0];
    const queryString = new URLSearchParams(queryParams).toString();
    if (queryString) {
      newUrl += '?' + queryString;
    }
    this.location.replaceState(newUrl);

    // avoid duplicate subscriptions
    this.auditPrefSubscription?.unsubscribe();
    this.auditPrefSubscription = this.stateService.hideAudit.subscribe((hide) => {
      this.auditModeEnabled = !hide;
      this.showAudit = this.auditAvailable && this.auditModeEnabled;
    });
  }

  updateAuditAvailableFromBlockHeight(blockHeight: number): void {
    if (!this.isAuditAvailableFromBlockHeight(blockHeight)) {
      this.setAuditAvailable(false);
    }
  }

  isAuditEnabledFromParam(): Observable<boolean> {
    return this.route.queryParams.pipe(
      map(params => {
        this.auditParamEnabled = 'audit' in params;

        return this.auditParamEnabled ? !(params['audit'] === 'false') : true;
      })
    );
  }

  isAuditAvailableFromBlockHeight(blockHeight: number): boolean {
    if (!this.auditSupported) {
      return false;
    }
    switch (this.stateService.network) {
      case 'testnet':
        if (blockHeight < this.stateService.env.TESTNET_BLOCK_AUDIT_START_HEIGHT) {
          return false;
        }
        break;
      case 'signet':
        if (blockHeight < this.stateService.env.SIGNET_BLOCK_AUDIT_START_HEIGHT) {
          return false;
        }
        break;
      default:
        if (blockHeight < this.stateService.env.MAINNET_BLOCK_AUDIT_START_HEIGHT) {
          return false;
        }
    }
    return true;
  }

  getMinBlockFee(block: BlockExtended): number {
    if (block?.extras?.feeRange) {
      // heuristic to check if feeRange is adjusted for effective rates
      if (block.extras.medianFee === block.extras.feeRange[3]) {
        return block.extras.feeRange[1];
      } else {
        return block.extras.feeRange[0];
      }
    }
    return 0;
  }

  getMaxBlockFee(block: BlockExtended): number {
    if (block?.extras?.feeRange) {
      return block.extras.feeRange[block.extras.feeRange.length - 1];
    }
    return 0;
  }

  private displayBlock(block: BlockExtended): BlockExtended {
    // Stale/canonical and the fee labels belong to this view, not the shared cache.
    return {
      ...block,
      extras: block.extras && {
        ...block.extras,
        minFee: this.getMinBlockFee(block),
        maxFee: this.getMaxBlockFee(block),
      }
    };
  }

  loadedCacheBlock(block: BlockExtended): void {
    if (this.block && block.height === this.block.height && block.id !== this.block.id) {
      this.block.stale = true;
      this.block.canonical = block.id;
    }
  }
}
