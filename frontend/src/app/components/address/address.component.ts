import { isAssetOwner, isHash, matchTransactionBatch, ownerHistoryLimit, ownerHistoryPage } from '@app/shared/asset-index';
import { hasSpendReference } from '@app/shared/spend-reference';
import { Outpoint } from './reconciliation';
import { BalanceSources } from './sources';
import { canPreviewHistory, HistoryLink, previewHistory } from './history-preview';
import { AssetHolding, catalogHoldings } from '../native-assets/catalog-page';
import { HoldingsView, holdingsPosition, readHoldingsView } from './holdings-navigation';
import { AddressLabels } from './address-labels';
import { CatService } from '@app/services/cat.service';
import { saveCsv } from '../block/save-csv';
import { collectibleCount, HoldingOrder, HoldingScope, reviewHoldings, similarHoldings } from './holding-review';
import { filterHoldings } from './address-filters';
import { AddressLedger } from './address-ledger';
import { formatTokenAmount } from '@app/shared/token-amount';
import { Component, ElementRef, OnInit, OnDestroy, HostListener } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { switchMap, filter, catchError, map, tap, startWith } from 'rxjs/operators';
import {
  Address,
  ChainStats,
  Transaction,
  Utxo,
  Vin,
} from '@interfaces/electrs.interface';
import { WebsocketService } from '@app/services/websocket.service';
import { StateService } from '@app/services/state.service';
import { AudioService } from '@app/services/audio.service';
import { ApiService } from '@app/services/api.service';
import { of, merge, Subscription, Observable, Subject, timeout, timer, EMPTY } from 'rxjs';
import { SeoService } from '@app/services/seo.service';
import { CollectionBalancesData, TokenBalancesData, TrackerService } from '@app/services/tracker.service';
import { AddressInformation } from '@interfaces/node-api.interface';
import { AddressTypeInfo } from '@app/shared/address-utils';
import { convertTransactions } from '@app/shared/transaction.utils';
import { Cat20ApiService } from '@app/services/cat20-api.service';

type BalanceTab = 'btc' | 'cat20' | 'cat721';
interface Balances {
  height: number | null;
  items: (AssetHolding & { balance: string; previous?: string })[];
  stale?: 'failed' | 'older';
  error?: boolean;
}
interface ContractAsset {
  kind: string;
  id: string;
  name: string;
}

class AddressStats implements ChainStats {
  address: string;
  scriptpubkey?: string;
  funded_txo_count: number;
  funded_txo_sum: number;
  spent_txo_count: number;
  spent_txo_sum: number;
  tx_count: number;

  constructor(stats: ChainStats, address: string, scriptpubkey?: string) {
    Object.assign(this, stats);
    this.address = address;
    this.scriptpubkey = scriptpubkey;
  }

  public addTx(tx: Transaction): void {
    for (const vin of tx.vin) {
      if (
        vin.prevout?.scriptpubkey_address === this.address ||
        (this.scriptpubkey && this.scriptpubkey === vin.prevout?.scriptpubkey)
      ) {
        this.spendTxo(vin.prevout.value);
      }
    }
    for (const vout of tx.vout) {
      if (
        vout.scriptpubkey_address === this.address ||
        (this.scriptpubkey && this.scriptpubkey === vout.scriptpubkey)
      ) {
        this.fundTxo(vout.value);
      }
    }
    this.tx_count++;
  }

  public removeTx(tx: Transaction): void {
    for (const vin of tx.vin) {
      if (
        vin.prevout?.scriptpubkey_address === this.address ||
        (this.scriptpubkey && this.scriptpubkey === vin.prevout?.scriptpubkey)
      ) {
        this.unspendTxo(vin.prevout.value);
      }
    }
    for (const vout of tx.vout) {
      if (
        vout.scriptpubkey_address === this.address ||
        (this.scriptpubkey && this.scriptpubkey === vout.scriptpubkey)
      ) {
        this.unfundTxo(vout.value);
      }
    }
    this.tx_count--;
  }

  private fundTxo(value: number): void {
    this.funded_txo_sum += value;
    this.funded_txo_count++;
  }

  private unfundTxo(value: number): void {
    this.funded_txo_sum -= value;
    this.funded_txo_count--;
  }

  private spendTxo(value: number): void {
    this.spent_txo_sum += value;
    this.spent_txo_count++;
  }

  private unspendTxo(value: number): void {
    this.spent_txo_sum -= value;
    this.spent_txo_count--;
  }

  get balance(): number {
    return this.funded_txo_sum - this.spent_txo_sum;
  }

  get totalReceived(): number {
    return this.funded_txo_sum;
  }

  get utxos(): number {
    return this.funded_txo_count - this.spent_txo_count;
  }
}

@Component({
  selector: 'app-address',
  templateUrl: './address.component.html',
  styleUrls: ['./address.component.scss', './address-ledger.scss', './sources.scss', './holding-review.scss'],
})
export class AddressComponent implements OnInit, OnDestroy {
  network = '';


  address: Address;
  addressString: string;
  isLoadingAddress = true;
  ledger = new AddressLedger();
  openAudit = false;
  private scrollToAudit = false;
  checking?: Outpoint;
  private checkSubscription?: Subscription;

  checkSpend(point: Outpoint): void {
    if (this.checking || !this.ledger.audit?.current.includes(point)) { return; }
    this.checking = point;
    point.remote = undefined;
    point.checkedAt = undefined;
    point.lookup = undefined;
    this.checkSubscription = this.electrsApiService.getOutspends$(point.origin.txid).pipe(
      timeout(12000), catchError(() => of(null)),
    ).subscribe(result => {
      this.checking = undefined;
      const spend = Array.isArray(result) ? result[point.origin.index] : null;
      point.lookup = spend?.spent === false && !hasSpendReference(spend) ? 'unspent' : spend?.spent === true ? 'spent' : 'unknown';
      if (point.lookup === 'spent') {
        const confirmed = spend.status?.confirmed;
        const height = spend.status?.block_height;
        const confirmedSpend = confirmed === true && !point.origin.pending && Number.isSafeInteger(height)
          && height >= (point.origin.height ?? 0);
        if (typeof spend.txid === 'string' && /^[a-f0-9]{64}$/i.test(spend.txid)
          && spend.txid.toLowerCase() !== point.origin.txid.toLowerCase() && Number.isSafeInteger(spend.vin) && spend.vin >= 0 && spend.vin < 0xffffffff
          && (confirmedSpend || confirmed === false)) {
          point.remote = { txid: spend.txid, index: spend.vin, height: confirmedSpend ? height : undefined, pending: !confirmed };
        } else {
          point.lookup = 'unknown';
        }
      }
      if (point.lookup !== 'unknown') { point.checkedAt = Date.now(); }
    });
  }

  private loadedTxs: Transaction[];
  get transactions(): Transaction[] { return this.loadedTxs; }
  set transactions(value: Transaction[]) {
    this.loadedTxs = value;
    this.sources?.check(value, this.address?.address);
    if (this.activeTransactionTab === 'ledger') {this.updateLedger();}
  }

  private updateLedger(): void {
    if (this.address && this.transactions) {
      this.ledger.load(this.transactions, this.address.address, this.address.is_pubkey);
      if (this.scrollToAudit && this.transactions.length) {
        this.scrollToAudit = false;
        const ledger = this.ledger;
        requestAnimationFrame(() => {
          if (ledger === this.ledger) {
            document.querySelector('.address-page .reconcile, .address-page .audit-issue, .address-page .empty-ledger')?.scrollIntoView({block: 'start'});
          }
        });
      }
    }
  }
  sources?: BalanceSources;

  private syncSources(): void {
    if (!this.address || this.activeBalanceTab !== 'btc' || this.isContract || this.address.is_pubkey
      || this.network === 'liquid' || this.network === 'liquidtestnet') {
      this.closeSources();
      return;
    }
    const target = this.route.snapshot.queryParamMap.get('sources');
    if (target !== 'all' && !/^[a-f0-9]{64}:(0|[1-9][0-9]{0,9})$/i.test(target || '')) {
      this.closeSources();
    } else if (!this.sources) {
      this.readSources();
    } else {
      this.focusSource(this.sources, target);
    }
  }

  private focusSource(view: BalanceSources, target: string): void {
    view.pin(target);
    if (target && target !== 'all' && view.rows) {
      requestAnimationFrame(() => {
        if (this.sources === view) {
          document.querySelector('.sources .source-chosen, .sources .source-missing')?.scrollIntoView({ block: 'center' });
        }
      });
    }
  }

  closeSources(): void {
    this.sources?.request?.unsubscribe();
    this.sources = undefined;
  }

  readSources(): void {
    this.closeSources();
    const view = this.sources = new BalanceSources(this.chainStats.balance, this.mempoolStats.balance);
    view.request = this.electrsApiService.getAddressUtxos$(this.address.address).pipe(
      timeout(12000), catchError(() => of(null)),
    ).subscribe(rows => {
      view.receive(rows);
      view.check(this.transactions, this.address.address);
      this.focusSource(view, this.route.snapshot.queryParamMap.get('sources'));
    });
  }

  utxos: Utxo[];
  isLoadingTransactions = true;
  retryLoadMore = false;
  error: unknown;
  mainSubscription: Subscription;
  mempoolTxSubscription: Subscription;
  mempoolRemovedTxSubscription: Subscription;
  blockTxSubscription: Subscription;
  addressLoadingStatus$: Observable<number>;
  addressInfo: null | AddressInformation = null;
  addressTypeInfo: null | AddressTypeInfo;
  hasTapTree: boolean;

  fullyLoaded = false;
  chainStats: AddressStats;
  mempoolStats: AddressStats;

  exampleChannel?: unknown;

  now = Date.now() / 1000;
  balancePeriod: 'all' | '1m' = 'all';

  readonly balanceTabs: BalanceTab[] = ['btc', 'cat20', 'cat721'];
  readonly balancePageSize = 10;
  readonly retry$ = new Subject<void>();
  activeBalanceTab: BalanceTab = 'btc';
  indexedOwner = false;
  balancePage = 1;
  balancePageCount = 0;
  balancePages: number[] = [];
  private balanceFailed = false;
  baseUnits = false;
  assetQuery = '';
  visibleAssets: Balances['items'] = [];

  assetOrder: HoldingOrder = 'index';
  assetScope: HoldingScope = 'all';
  similarAssets = new Set<string>();
  zeroCount = 0;
  collectibleTotal = '';
  expandedAsset = '';
  refreshing = false;
  private readonly reloadBalances = new Subject<void>();

  refreshBalances(): void {
    if (this.refreshing || this.activeBalanceTab === 'btc') { return; }
    this.refreshing = true;
    this.balanceFailed = false;
    this.reloadBalances.next();
  }

  resetAssets(items: Balances['items']): void {
    this.assetScope = 'all';
    this.assetOrder = 'index';
    this.filterBalances('', items);
  }

  chooseScope(scope: HoldingScope, items: Balances['items']): void {
    this.assetScope = this.assetScope === scope ? 'all' : scope;
    this.filterBalances(this.assetQuery, items);
  }

  sortAssets(order: HoldingOrder, items: Balances['items']): void {
    this.assetOrder = this.assetOrder === order ? 'index' : order;
    this.filterBalances(this.assetQuery, items);
  }

  filterBalances(query: string, items: Balances['items']): void {
    this.expandedAsset = '';
    this.assetQuery = query;
    this.visibleAssets = reviewHoldings(filterHoldings(items, query), this.assetScope, this.assetOrder, this.similarAssets);
    this.collectibleTotal = this.activeBalanceTab === 'cat721' ? collectibleCount(this.visibleAssets) : '';
    this.balancePageCount = Math.ceil(this.visibleAssets.length / this.balancePageSize);
    this.selectBalancePage(1);
  }

  openHolding(event: KeyboardEvent, items: Balances['items']): void {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) { return; }
    if (event.key === 'Escape' && this.assetQuery) {
      event.preventDefault();
      this.filterBalances('', items);
      return;
    }
    if (event.key === 'ArrowDown' && this.visibleAssets.length) {
      event.preventDefault();
      this.host.nativeElement.querySelector<HTMLAnchorElement>('.holdings tbody a.asset')?.focus();
      return;
    }
    if (event.key !== 'Enter' || this.visibleAssets.length !== 1) { return; }
    const link = this.host.nativeElement.querySelector<HTMLAnchorElement>('.holdings tbody a.asset');
    if (!link || link.title !== this.visibleAssets[0].id) { return; }
    event.preventDefault();
    link.click();
  }

  exportHoldings(data: Balances): void {
    const height = data.height;
    if (!this.visibleAssets.length || this.activeBalanceTab === 'btc') { return; }
    const network = this.network || 'mainnet';
    saveCsv([network, this.addressString.slice(0, 12), this.activeBalanceTab, height].join('-') + '.csv', [
      ['network', 'address', 'protocol', 'indexed_height', 'asset_id', 'contract_hash', 'name', 'symbol', 'confirmed_base_units', 'decimals',
        'confirmed_display_units', 'shared_name_or_symbol', 'snapshot_status'],
      ...this.visibleAssets.map(row => [network, this.addressString, this.activeBalanceTab, height, row.id,
        row.hash, row.name, row.symbol, row.raw, row.decimals,
        row.balance.replace(/,/g, ''), this.similarAssets.has(row.id) ? 'yes' : 'no', data.stale || 'loaded']),
    ]);
  }

  inspectMatch(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing || this.ledger.filtered.length !== 1 || !this.ledger.query.trim()) { return; }
    event.preventDefault();
    this.inspectEntry(this.ledger.filtered[0].txid);
  }

  inspectEntry(txid: string): void {
    const ledger = this.ledger;
    ledger.expanded = txid;
    requestAnimationFrame(() => {
      if (ledger !== this.ledger || ledger.expanded !== txid) { return; }
      const button = this.host.nativeElement.querySelector<HTMLButtonElement>('.ledger .explain[aria-expanded=true]');
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'center' });
    });
  }

  private readonly rememberHolding = (event: MouseEvent): void => {
    if (this.activeBalanceTab === 'btc' || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) { return; }
    const link = event.target.closest<HTMLAnchorElement>('.holdings .assets tbody a');
    const selected = link?.closest<HTMLElement>('tr')?.dataset.holding;
    if (!selected || (link.target && link.target !== '_self')) { return; }

    const view: HoldingsView = {
      network: this.network, owner: this.addressString, tab: this.activeBalanceTab,
      query: this.assetQuery, page: this.balancePage, baseUnits: this.baseUnits,
      order: this.assetOrder, scope: this.assetScope,
      selected, contract: !!link.closest('.script, .compact-contract'),
    };
    try {
      history.replaceState({ ...history.state, opcatHoldings: view }, '');
    } catch {
      // Embedded browsers may restrict history writes. Leave navigation intact.
    }
  };

  private displayHoldings(items: Balances['items']): void {
    let saved: unknown;
    try { saved = history.state?.opcatHoldings; } catch { /* History is optional in embedded browsers. */ }
    const view = readHoldingsView(saved, this.network, this.addressString, this.activeBalanceTab);
    this.assetOrder = view?.order ?? 'index';
    this.assetScope = view?.scope ?? 'all';
    this.filterBalances(view?.query ?? '', items);
    if (!view) { return; }
    this.baseUnits = view.baseUnits;
    const filtered = this.visibleAssets;
    const { page, row, contract } = holdingsPosition(filtered, view, this.balancePageSize);
    this.selectBalancePage(page);

    // Angular also restores the document scroll position after navigation.
    // Use the latest rows, after layout, unless the user has moved on.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const host = this.host.nativeElement;
      if (!host.isConnected || filtered !== this.visibleAssets || this.balancePage !== page) { return; }
      // WebKit can leave focus on the surrounding main after tapping Retry.
      // A real control focused during the request takes priority.
      const active = document.activeElement;
      if (active && active !== document.body && active !== host.closest('main')) { return; }
      const tr = row < 0 ? null : host.querySelectorAll<HTMLElement>('.holdings .assets tbody tr').item(row);
      const script = contract && Array.from(tr?.querySelectorAll<HTMLAnchorElement>('.script a, .compact-contract') || [])
        .find(a => a.getClientRects().length);
      const target = script && script.getClientRects().length ? script :
        tr?.querySelector<HTMLAnchorElement>('a.asset') ?? host.querySelector<HTMLInputElement>('.asset-filter');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }));
  }

  private selectBalancePage(page: number): void {
    this.expandedAsset = '';
    this.balancePage = page;
    const first = Math.max(1, Math.min(page - 1, this.balancePageCount - 2));
    this.balancePages = Array.from({ length: Math.min(3, this.balancePageCount) }, (_, i) => first + i);
  }

  goToBalancePage(page: number, pager: HTMLElement): void {
    if (page === this.balancePage || page < 1 || page > this.balancePageCount) { return; }
    this.selectBalancePage(page);
    const items = this.visibleAssets;
    requestAnimationFrame(() => {
      if (this.visibleAssets !== items || this.balancePage !== page || !pager.isConnected) { return; }
      const table = pager.closest('.holdings')?.querySelector<HTMLElement>('.assets');
      if (!table) { return; }
      table.querySelector<HTMLAnchorElement>('tbody a.asset')?.focus({ preventScroll: true });
      table.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }

  balances$: Observable<Balances>;
  isContract = false;
  contractAsset$: Observable<ContractAsset>;
  cat20TransactionsFailed = false;
  private networkSubscription: Subscription;
  private balanceRoute: Subscription;
  private cat20Subscription: Subscription;
  private moreSubscription: Subscription;
  private utxoSubscription: Subscription;
  private timesSubscription: Subscription;
  private validationSubscription: Subscription;
  private retryFirstPage = false;
  utxoError = false;
  cat20IndexBlocked = false;

  // Transaction tabs
  activeTransactionTab: 'all' | 'cat20' | 'ledger' = 'all';

  readonly historyLabels: AddressLabels;
  readonly tokenLabels: AddressLabels;

  get activeLabels(): AddressLabels {
    return this.activeTransactionTab === 'cat20' ? this.tokenLabels : this.historyLabels;
  }

  // CAT20 transactions data
  cat20Transactions: Transaction[] = [];
  isLoadingCat20Transactions = false;
  cat20TransactionsTotal = 0;
  cat20TransactionsOffset = 0;
  fullyCat20Loaded = false;

  private lastTransactionTxId: string;

  constructor(
    private route: ActivatedRoute,
    private host: ElementRef<HTMLElement>,
    private electrsApiService: ElectrsApiService,
    private websocketService: WebsocketService,
    public stateService: StateService,
    private audioService: AudioService,
    private apiService: ApiService,
    private seoService: SeoService,
    private tracker: TrackerService,
    private cat20ApiService: Cat20ApiService,
    cat: CatService,
  ) {
    this.historyLabels = new AddressLabels(cat);
    this.tokenLabels = new AddressLabels(cat);
  }

  ngOnInit(): void {
    this.networkSubscription = this.stateService.networkChanged$.subscribe(
      (network) => (this.network = network)
    );
    this.websocketService.want(['blocks']);
    // RouterLink writes state on the destination. Capture the source before
    // navigation, including keyboard activation of links in the holdings table.
    this.host.nativeElement.addEventListener('click', this.rememberHolding, true);

    this.addressLoadingStatus$ = this.route.paramMap.pipe(
      switchMap(() => this.stateService.loadingIndicators$),
      map((indicators) =>
        indicators['address-' + this.addressString] !== undefined
          ? indicators['address-' + this.addressString]
          : 0
      )
    );

    this.balanceRoute = this.route.queryParamMap.subscribe(() => {
      if (this.addressString) {this.syncBalanceTab();}
    });
    this.mainSubscription = this.route.paramMap
      .pipe(
        switchMap(params => {
          this.cat20Subscription?.unsubscribe();
          this.historyLabels.clear();
          this.tokenLabels.clear();
          this.cancelHistory();
          this.utxoError = false;
          this.cat20IndexBlocked = false;
          if (this.address) {
            this.websocketService.stopTrackingAddress();
          }
          this.seoService.clearSoft404();
          this.activeBalanceTab = 'btc';
          this.activeTransactionTab = 'all';
          this.checkSubscription?.unsubscribe();
          this.checking = undefined;
          this.ledger = new AddressLedger();
          const audit = this.route.snapshot.queryParamMap.get('audit');
          const byHeight = /^(0|[1-9][0-9]{0,9})$/.test(audit || '');
          this.openAudit = audit === 'outputs' || byHeight;
          if (byHeight) { this.ledger.query = '#' + audit; }
          this.scrollToAudit = this.openAudit;
          if (this.openAudit) { this.activeTransactionTab = 'ledger'; }
          this.balances$ = null;
          this.balanceFailed = false;
          this.baseUnits = false;
          this.resetAssets([]);
          this.contractAsset$ = null;
          this.retryLoadMore = this.retryFirstPage = false;
          this.lastTransactionTxId = undefined;
          this.cat20TransactionsFailed = false;
          this.error = undefined;
          this.isLoadingAddress = true;
          this.fullyLoaded = false;
          this.closeSources();
          this.address = null;
          this.isLoadingTransactions = true;
          this.transactions = null;
          this.utxos = null;
          this.addressInfo = null;
          this.exampleChannel = null;
          this.hasTapTree = false;

          // Reset CAT20 data
          this.cat20Transactions = [];
          this.cat20TransactionsOffset = 0;
          this.cat20TransactionsTotal = 0;
          this.fullyCat20Loaded = false;
          this.isLoadingCat20Transactions = false;

          document.body.scrollTo(0, 0);
          this.addressString = params.get('id') || '';
          if (
            /^[A-Z]{2,5}1[AC-HJ-NP-Z02-9]{8,100}|04[a-fA-F0-9]{128}|(02|03)[a-fA-F0-9]{64}$/.test(
              this.addressString
            )
          ) {
            this.addressString = this.addressString.toLowerCase();
          }
          this.isContract = /^[0-9a-f]{64}$/i.test(this.addressString);
          if (this.isContract) {
            this.addressString = this.addressString.toLowerCase();
            this.contractAsset$ = this.resolveContract(this.addressString);
          }
          // Only recognized owners can request indexed holdings before native
          // stats resolve. A balance link does not depend on Electrum history.
          this.indexedOwner = isAssetOwner(this.addressString, this.stateService.isAnyTestnet());
          this.syncBalanceTab();
          this.seoService.setTitle(this.isContract
            ? $localize`Contract ${this.addressString}`
            : $localize`Address ${this.addressString}`);
          this.seoService.setDescription($localize`Explore OP_CAT Layer balances, assets and transactions for ${this.addressString}.`);

          this.addressTypeInfo = new AddressTypeInfo(
            this.stateService.network || 'mainnet',
            this.addressString
          );
          return merge(
            of(true),
            // A statistics retry belongs to this route. Keep a successful
            // asset table, its filter, units, page and keyboard position.
            this.retry$.pipe(
              filter(() => !!this.error),
              tap(() => {
                this.error = undefined;
                this.isLoadingAddress = true;
                this.seoService.clearSoft404();
              }),
            ),
            this.stateService.connectionState$.pipe(
              filter(
                (state) =>
                  state === 2 &&
                  this.transactions &&
                  this.transactions.length > 0
              )
            )
          ).pipe(
            switchMap(() => {
              // Electrum encodes the returned script hash in reverse byte order.
              // Keep the route identifier for subsequent OP_CAT lookups.
              const request: Observable<Address> = this.isContract
                ? this.electrsApiService.getScriptHash(this.addressString).pipe(
                    map(data => ({ ...data, address: this.addressString })))
                : this.electrsApiService.getAddress$(this.addressString);
              return request.pipe(
                timeout(18000),
                map(address => {
                  if (address?.address !== this.addressString || ![address.chain_stats, address.mempool_stats].every(stats =>
                    stats && [stats.tx_count, stats.funded_txo_count, stats.spent_txo_count,
                      stats.funded_txo_sum, stats.spent_txo_sum].every(n => Number.isSafeInteger(n) && n >= 0))) {
                    throw new Error('Invalid address summary');
                  }
                  return address;
                }),
                catchError(err => {
                  this.isLoadingAddress = false;
                  this.error = err;
                  if (err.status === 404) {this.seoService.logSoft404();}
                  return EMPTY;
                }),
              );
            })
          );
        })
      )
      .pipe(
        filter((address) => !!address),
        tap((address: Address) => {
          this.cancelHistory();
          this.error = undefined;
          if (
            (this.stateService.network === 'liquid' ||
              this.stateService.network === 'liquidtestnet') &&
            /^([a-zA-HJ-NP-Z1-9]{26,35}|[a-z]{2,5}1[ac-hj-np-z02-9]{8,100}|[a-km-zA-HJ-NP-Z1-9]{80})$/.test(
              address.address
            )
          ) {
            this.validationSubscription = this.apiService
              .validateAddress$(address.address)
              .subscribe((addressInfo) => {
                this.addressInfo = addressInfo;
                this.websocketService.startTrackAddress(
                  addressInfo.unconfidential
                );
              });
          } else if (!this.isContract) {
            this.websocketService.startTrackAddress(address.address);
          }
        }),
      )
      .subscribe(address => {
        this.address = address;
        if (this.sources) { this.sources.stale = true; }
        this.updateChainStats();
        this.syncSources();
        this.isLoadingAddress = false;
        this.loadHistory(true);
        this.loadUtxos();
      });

    this.mempoolTxSubscription =
      this.stateService.mempoolTransactions$.subscribe((tx) => {
        if (this.transactions && this.addTransaction(tx)) {
          if (this.sources) { this.sources.stale = true; }
          this.mempoolStats.addTx(tx);
        }
      });

    this.mempoolRemovedTxSubscription =
      this.stateService.mempoolRemovedTransactions$.subscribe((tx) => {
        if (this.transactions && this.removeTransaction(tx)) {
          if (this.sources) { this.sources.stale = true; }
          this.mempoolStats.removeTx(tx);
        }
      });

    this.blockTxSubscription = this.stateService.blockTransactions$.subscribe(
      (transaction) => {
        if (!this.transactions) {return;}
        const tx = this.transactions.find((t) => t.txid.toLowerCase() === transaction.txid.toLowerCase());
        if (tx?.status?.confirmed) { return; }
        if (tx) {
          tx.status = transaction.status;
          this.transactions = this.transactions.slice();
          this.mempoolStats.removeTx(transaction);
          this.audioService.playSound('magic');
          this.confirmTransaction(tx);
        } else {
          if (this.addTransaction(transaction, false)) {
            this.audioService.playSound('magic');
          }
        }
        if (this.sources) { this.sources.stale = true; }
        this.chainStats.addTx(transaction);
      }
    );
  }

  addTransaction(transaction: Transaction, playSound: boolean = true): boolean {
    if (this.transactions.some((t) => t.txid.toLowerCase() === transaction.txid.toLowerCase())) {
      return false;
    }

    this.clearPreview();
    this.historyLabels.add([transaction]);
    this.transactions.unshift(transaction);
    this.transactions = this.transactions.slice();

    if (playSound) {
      if (
        transaction.vout.some(
          (vout) => vout?.scriptpubkey_address === this.address.address
        )
      ) {
        this.audioService.playSound('cha-ching');
      } else {
        this.audioService.playSound('chime');
      }
    }

    // update utxos in-place
    if (this.utxos) {
      let utxosChanged = false;
      for (const vin of transaction.vin) {
        const utxoIndex = this.utxos.findIndex(
          (utxo) => utxo.txid === vin.txid && utxo.vout === vin.vout
        );
        if (utxoIndex !== -1) {
          this.utxos.splice(utxoIndex, 1);
          utxosChanged = true;
        }
      }
      for (const [index, vout] of transaction.vout.entries()) {
        if (vout.scriptpubkey_address === this.address.address) {
          this.utxos.push({
            txid: transaction.txid,
            vout: index,
            value: vout.value,
            status: JSON.parse(JSON.stringify(transaction.status)),
          });
          utxosChanged = true;
        }
      }
      if (utxosChanged) {
        this.utxos = this.utxos.slice();
      }
    }
    return true;
  }

  removeTransaction(transaction: Transaction): boolean {
    const index = this.transactions.findIndex(
      (tx) => tx.txid.toLowerCase() === transaction.txid.toLowerCase() && !tx.status?.confirmed
    );
    if (index === -1) {
      return false;
    }

    this.transactions.splice(index, 1);
    this.transactions = this.transactions.slice();

    // update utxos in-place
    if (this.utxos) {
      let utxosChanged = false;
      for (const vin of transaction.vin) {
        if (vin.prevout?.scriptpubkey_address === this.address.address) {
          this.utxos.push({
            txid: vin.txid,
            vout: vin.vout,
            value: vin.prevout.value,
            status: { confirmed: true }, // Assuming the input was confirmed
          });
          utxosChanged = true;
        }
      }
      for (const [index, vout] of transaction.vout.entries()) {
        if (vout.scriptpubkey_address === this.address.address) {
          const utxoIndex = this.utxos.findIndex(
            (utxo) => utxo.txid === transaction.txid && utxo.vout === index
          );
          if (utxoIndex !== -1) {
            this.utxos.splice(utxoIndex, 1);
            utxosChanged = true;
          }
        }
      }
      if (utxosChanged) {
        this.utxos = this.utxos.slice();
      }
    }

    return true;
  }

  confirmTransaction(transaction: Transaction): void {
    // update utxos in-place
    if (this.utxos) {
      let utxosChanged = false;
      for (const vin of transaction.vin) {
        if (vin.prevout?.scriptpubkey_address === this.address.address) {
          const utxoIndex = this.utxos.findIndex(
            (utxo) => utxo.txid === vin.txid && utxo.vout === vin.vout
          );
          if (utxoIndex !== -1) {
            this.utxos[utxoIndex].status = JSON.parse(
              JSON.stringify(transaction.status)
            );
            utxosChanged = true;
          }
        }
      }
      for (const [index, vout] of transaction.vout.entries()) {
        if (vout.scriptpubkey_address === this.address.address) {
          const utxoIndex = this.utxos.findIndex(
            (utxo) => utxo.txid === transaction.txid && utxo.vout === index
          );
          if (utxoIndex !== -1) {
            this.utxos[utxoIndex].status = JSON.parse(
              JSON.stringify(transaction.status)
            );
            utxosChanged = true;
          }
        }
      }
      if (utxosChanged) {
        this.utxos = this.utxos.slice();
      }
    }
  }

  previewRows: HistoryLink[] = [];
  private previewSubscription?: Subscription;

  private clearPreview(): void {
    this.previewSubscription?.unsubscribe();
    this.previewSubscription = undefined;
    this.previewRows = [];
  }

  private allowPreview(): boolean {
    return this.address && !this.openAudit && !this.transactions?.length &&
      canPreviewHistory(this.address, this.isContract, this.chainStats.tx_count, this.mempoolStats.tx_count);
  }

  private schedulePreview(): void {
    if (this.previewSubscription || this.activeTransactionTab !== 'all' || !this.allowPreview()) { return; }
    const count = this.chainStats.tx_count;
    this.previewSubscription = timer(1600).pipe(
      switchMap(() => {
        if (!this.isLoadingTransactions || !this.allowPreview()) { return EMPTY; }
        if (this.activeTransactionTab !== 'all') {
          this.previewSubscription = undefined;
          return EMPTY;
        }
        return this.electrsApiService.getAddressSummary$(this.address.address).pipe(timeout(8000));
      }),
      catchError(() => EMPTY),
    ).subscribe(rows => {
      if (this.allowPreview() && this.chainStats.tx_count === count) {
        this.previewRows = previewHistory(rows, count);
      }
    });
  }

  private replacePreview(): void {
    const focusedId = this.previewRows.length && document.activeElement?.closest('.history-preview a')?.getAttribute('title');
    this.clearPreview();
    if (!focusedId) { return; }
    const owner = this.address;
    requestAnimationFrame(() => {
      if (this.address !== owner || this.activeTransactionTab !== 'all' || document.activeElement !== document.body) { return; }
      const target = document.querySelector<HTMLAnchorElement>(
        `.address-page app-transactions-list a.tx-link[href$="/tx/${focusedId}"]`
      );
      target?.focus({ preventScroll: true });
    });
  }

  private cancelHistory(): void {
    this.clearPreview();
    this.moreSubscription?.unsubscribe();
    this.utxoSubscription?.unsubscribe();
    this.timesSubscription?.unsubscribe();
    this.validationSubscription?.unsubscribe();
  }

  @HostListener('window:online')
  restoreFailedReads(): void {
    if (this.balanceFailed) { this.refreshBalances(); }
    if (this.error) {
      if ((this.error as {status?: number}).status !== 404) { this.retry$.next(); }
      return;
    }
    if (!this.address) { return; }
    this.historyLabels.retry();
    this.tokenLabels.retry();
    if (this.retryLoadMore) { this.loadMore(); }
    if (this.utxoError) { this.loadUtxos(); }
    if (this.cat20TransactionsFailed && this.activeTransactionTab === 'cat20') { this.loadCat20Transactions(); }
  }

  // The optional graph is independent of the ledger and the balance audit.
  loadUtxos(): void {
    this.utxoSubscription?.unsubscribe();
    this.utxos = null;
    this.utxoError = false;
    const address = this.address;
    const count = this.chainStats.utxos + this.mempoolStats.utxos;
    if (this.isContract || address.electrum || this.stateService.backend$.value !== 'esplora' ||
        count <= 2 || count > 500) { return; }
    const request = address.is_pubkey
      ? this.electrsApiService.getScriptHashUtxos$((address.address.length === 66 ? '21' : '41') + address.address + 'ac')
      : this.electrsApiService.getAddressUtxos$(address.address);
    this.utxoSubscription = request.pipe(timeout(12000), catchError(() => of(null))).subscribe(rows => {
      if (!Array.isArray(rows) || rows.some(row => !isHash(row?.txid) || !Number.isSafeInteger(row.vout)
        || row.vout < 0 || row.vout >= 0xffffffff || !Number.isSafeInteger(row.value) || row.value < 0 ||
        typeof row.status?.confirmed !== 'boolean') ||
        new Set(rows.map(row => row.txid.toLowerCase() + ':' + row.vout)).size !== rows.length) {
        this.utxoError = true;
        return;
      }
      this.utxos = rows;
    });
  }

  private fetchTimes(txs: Transaction[]): void {
    const pending = txs.filter(tx => !tx.status.confirmed);
    if (!pending.length) { return; }
    // A slow first-seen lookup must neither delay nor replace a newer list.
    this.timesSubscription = this.apiService.getTransactionTimes$(pending.map(tx => tx.txid)).pipe(
      timeout(12000), catchError(() => of(null)),
    ).subscribe(times => {
      if (!Array.isArray(times) || times.length !== pending.length) { return; }
      pending.forEach((tx, i) => {
        if (!tx.status.confirmed && Number.isSafeInteger(times[i]) && times[i] > 0) { tx.firstSeen = times[i]; }
      });
      const unconfirmed = this.transactions.filter(tx => !tx.status.confirmed);
      unconfirmed.sort((a, b) => (b.firstSeen || 0) - (a.firstSeen || 0));
      this.transactions = [...unconfirmed, ...this.transactions.filter(tx => tx.status.confirmed)];
    });
  }

  loadMore(): void {
    if (!this.address || this.isLoadingTransactions || (this.fullyLoaded && !this.retryLoadMore)) { return; }
    this.loadHistory(this.retryFirstPage);
  }

  private loadHistory(first: boolean): void {
    this.isLoadingTransactions = true;
    this.retryLoadMore = false;
    if (first) { this.schedulePreview(); }
    const cursor = first ? undefined : this.lastTransactionTxId;
    const request = this.electrsApiService.getRawAddressHistory$(
      this.isContract ? 'scripthash' : 'address', this.address.address, cursor,
    );
    this.moreSubscription = request.pipe(
      timeout(first && this.allowPreview() ? 26000 : 18000),
      map(txs => {
        if (!Array.isArray(txs) || txs.some(tx => !isHash(tx?.txid) || !Array.isArray(tx.vin) ||
          !Array.isArray(tx.vout) || typeof tx.status?.confirmed !== 'boolean')) {
          throw new Error('Invalid address history');
        }
        const seen = new Set(first ? [] : this.transactions.map(tx => tx.txid.toLowerCase()));
        const rows = txs.filter(tx => {
          const id = tx.txid.toLowerCase();
          if (seen.has(id)) { return false; }
          seen.add(id);
          return true;
        });
        if (!rows.length && seen.size < this.mempoolStats.tx_count + this.chainStats.tx_count) {
          throw new Error('Incomplete address history');
        }
        convertTransactions(rows);
        return { rows, lastId: txs[txs.length - 1]?.txid };
      }),
    ).subscribe({
      next: ({ rows, lastId }) => {
        if (first) { this.replacePreview(); }
        this.lastTransactionTxId = lastId;
        this.retryFirstPage = false;
        this.isLoadingTransactions = false;
        if (first) { this.historyLabels.clear(); }
        this.historyLabels.add(rows);
        if (first) {
          rows.sort((a, b) => Number(a.status.confirmed) - Number(b.status.confirmed) ||
            (b.status.block_height || 0) - (a.status.block_height || 0) ||
            (b.status.block_time || 0) - (a.status.block_time || 0));
          this.transactions = rows;
          this.updateAddressInfo();
          this.fetchTimes(rows);
        } else {
          this.transactions = this.transactions.concat(rows);
        }
        this.fullyLoaded = this.transactions.length >= this.mempoolStats.tx_count + this.chainStats.tx_count;
      },
      error: error => {
        this.isLoadingTransactions = false;
        this.retryLoadMore = true;
        // An expired cursor needs a fresh first page, not a document reload.
        this.retryFirstPage = first || error.status === 422;
        if (!this.transactions) { this.transactions = []; }
      },
    });
  }

  private updateAddressInfo(): void {
    const addressVin: Vin[] = [];
    const vinIds: string[] = [];
    for (const tx of this.transactions) {
      tx.vin.forEach((v, index) => {
        if (v.prevout?.scriptpubkey_address === this.address.address) {
          addressVin.push(v);
          vinIds.push(tx.txid + ':' + index);
        }
      });
    }
    this.addressTypeInfo.processInputs(addressVin, vinIds);
    this.hasTapTree = this.addressTypeInfo.tapscript &&
      this.addressTypeInfo.scripts.values().next().value?.scriptPath?.length / 2 > 33;
    this.addressTypeInfo = this.addressTypeInfo.clone();
    this.setBalancePeriod(this.showBalancePeriod() ? '1m' : 'all');
  }

  updateChainStats(): void {
    this.chainStats = new AddressStats(
      this.address.chain_stats,
      this.address.address
    );
    this.mempoolStats = new AddressStats(
      this.address.mempool_stats,
      this.address.address
    );
  }

  setBalancePeriod(period: 'all' | '1m'): boolean {
    this.balancePeriod = period;
    return false;
  }

  private syncBalanceTab(): void {
    const requested = this.route.snapshot.queryParamMap.get('balance');
    const tab = requested === 'cat20' || requested === 'cat721' ? requested : 'btc';
    if (tab !== this.activeBalanceTab) {this.setActiveBalanceTab(tab);}
    this.syncSources();
  }

  setActiveBalanceTab(tab: BalanceTab): void {
    this.activeBalanceTab = tab;
    this.refreshing = false;
    this.balanceFailed = false;
    this.baseUnits = false;
    this.resetAssets([]);
    this.balances$ = null;
    if (tab === 'btc') { return; }

    // AsyncPipe unsubscribes on address/tab changes. An online event retries
    // only the currently failed panel and never restarts a pending request.
    const collections = tab === 'cat721';
    const request: Observable<CollectionBalancesData | TokenBalancesData> = collections
      ? this.tracker.getCollectionBalances(this.addressString)
      : this.tracker.getTokenBalances(this.addressString);
    // Scope the last good snapshot to one owner, chain and tab. A failed
    // refresh must not turn a non-empty portfolio into an empty account.
    let snapshot: Balances | undefined;
    this.balances$ = this.reloadBalances.pipe(
      startWith(undefined),
      switchMap(() => request.pipe(
        timeout(18000),
        map((data): Balances => {
          const entries = catalogHoldings(data, collections);
          const height = data.trackerBlockHeight;
          if (snapshot && height < snapshot.height) { return { ...snapshot, stale: 'older' }; }
          const old = new Map(snapshot?.items.map(item => [item.id, item] as const));
          const items = entries.map(item => {
            const prev = old.get(item.id);
            const changed = prev && prev.hash === item.hash && prev.decimals === item.decimals && prev.raw !== item.raw;
            return { ...item, balance: formatTokenAmount(item.raw, item.decimals), previous: changed ? prev.balance : undefined };
          });
          this.similarAssets = similarHoldings(items);
          this.zeroCount = items.filter(item => item.raw === '0').length;
          if (snapshot) {
            const page = this.balancePage;
            this.filterBalances(this.assetQuery, items);
            this.selectBalancePage(Math.max(1, Math.min(page, this.balancePageCount)));
          } else {
            this.displayHoldings(items);
          }
          snapshot = { items, height };
          return snapshot;
        }),
        catchError(() => {
          this.balanceFailed = true;
          return of<Balances>(snapshot ? { ...snapshot, stale: 'failed' } : { error: true, items: [], height: null });
        }),
        tap(() => { this.refreshing = false; }),
      )),
    );
  }

  private resolveContract(hash: string): Observable<ContractAsset> {
    // Require an exact script match before linking a named asset.
    return this.cat20ApiService.getToken$(hash).pipe(
      switchMap(token => {
        if (token?.tokenScriptHash === hash && /^[a-f0-9]{64}_\d+$/i.test(token.tokenId)) {
          return of({ kind: 'CAT20', id: token.tokenId, name: token.name || token.symbol });
        }
        return this.tracker.getCollectionInfo(hash).pipe(
          map(collection => collection?.collectionScriptHash === hash && /^[a-f0-9]{64}_\d+$/i.test(collection.collectionId)
            ? { kind: 'CAT721', id: collection.collectionId, name: collection.name || collection.symbol }
            : null),
        );
      }),
      timeout(18000),
      catchError(() => of(null)),
    );
  }

  setActiveTransactionTab(tab: 'all' | 'cat20' | 'ledger'): void {
    this.activeTransactionTab = tab;
    if (tab === 'all' && this.isLoadingTransactions) { this.schedulePreview(); }
    if (tab === 'ledger') {this.updateLedger();}

    // Load CAT20 transactions when switching to CAT20 tab
    if (tab === 'cat20' && this.cat20Transactions.length === 0 && !this.isLoadingCat20Transactions) {
      this.loadCat20Transactions();
    }
  }

  loadCat20Transactions(): void {
    if (!this.addressString || this.isLoadingCat20Transactions || this.fullyCat20Loaded) {
      return;
    }

    this.isLoadingCat20Transactions = true;
    this.cat20TransactionsFailed = false;
    this.cat20IndexBlocked = false;
    this.cat20Subscription = this.tracker.getTokenTransactions(
      this.addressString, this.cat20TransactionsOffset, ownerHistoryLimit
    ).pipe(
      map(data => ownerHistoryPage(data, this.cat20TransactionsOffset, this.cat20Transactions.map(tx => tx.txid))),
      switchMap(page => page.ids.length
        ? this.electrsApiService.getRawTxsByIds$(page.ids).pipe(
            map(txs => ({ page, txs: matchTransactionBatch(page.ids, txs) })))
        : of({ page, txs: [] as Transaction[] })),
      timeout(24000),
    ).subscribe({
      next: ({ page, txs }) => {
        this.cat20TransactionsTotal = page.total;
        this.cat20TransactionsOffset = page.offset;
        if (txs.length) {
          this.tokenLabels.add(txs);
          this.cat20Transactions = [...this.cat20Transactions, ...txs];
        }
        this.cat20IndexBlocked = this.cat20TransactionsFailed = page.blocked;
        this.fullyCat20Loaded = this.cat20Transactions.length === page.total;
        this.isLoadingCat20Transactions = false;
      },
      error: () => {
        this.cat20TransactionsFailed = true;
        this.isLoadingCat20Transactions = false;
      }
    });
  }

  loadMoreCat20Transactions(): void {
    this.loadCat20Transactions();
  }

  showBalancePeriod(): boolean {
    return (
      this.transactions?.length &&
      (!this.transactions[0].status?.confirmed ||
        this.transactions[0].status.block_time > this.now - 60 * 60 * 24 * 30)
    );
  }

  ngOnDestroy(): void {
    this.host.nativeElement.removeEventListener('click', this.rememberHolding, true);
    this.closeSources();
    this.checkSubscription?.unsubscribe();
    this.networkSubscription?.unsubscribe();
    this.balanceRoute?.unsubscribe();
    this.cat20Subscription?.unsubscribe();
    this.cancelHistory();
    this.historyLabels.clear();
    this.tokenLabels.clear();
    this.mainSubscription.unsubscribe();
    this.mempoolTxSubscription.unsubscribe();
    this.mempoolRemovedTxSubscription.unsubscribe();
    this.blockTxSubscription.unsubscribe();
    this.websocketService.stopTrackingAddress();
  }
}
