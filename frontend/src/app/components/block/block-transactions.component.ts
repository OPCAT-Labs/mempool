import { recordBytes } from './record-ranking';
import { totalUserFees, userFee } from '@app/shared/transaction-fee';
import { checkBlockPage, RecordCheck } from '@app/shared/block-records';
import { dataTarget, DataTarget } from './block-data';
import { JointTarget, jointTarget, traceSpends } from './spend-runs';
import { TransactionStripped } from '@interfaces/node-api.interface';
import { saveCsv } from './save-csv';
import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, OnInit, Output, SimpleChanges, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, ReplaySubject, Subject, catchError, combineLatest, distinctUntilChanged, filter, finalize, map, of, startWith, switchMap, timeout } from 'rxjs';
import { CatService } from '@app/services/cat.service';
import { AddressLabels } from '../address/address-labels';
import { StateService } from '@app/services/state.service';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { Transaction, Vout } from '@interfaces/electrs.interface';
import { BlockExtended } from '@interfaces/node-api.interface';

interface ScriptUsage {
  txid: string;
  endpoint: string;
  hash: string;
  count: number;
  transactions: number;
}

interface InternalSpend {
  parent: Transaction;
  child: Transaction;
  vout: number;
  vin: number;
  path: string;
}

interface TransactionGroup {
  largest: number;
  feePeak: number;
  edges: InternalSpend[];
  scripts: ScriptUsage[];
  label: string;
  transactions: Transaction[];
}

@Component({
  selector: 'app-block-transactions',
  templateUrl: './block-transactions.component.html',
  styleUrl: './block-transactions.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockTransactionsComponent implements OnInit, OnChanges {
  readonly recordBytes = recordBytes;
  positions = new Map<string, number>();

  position(tx: Transaction): number {
    return this.positions.get(tx.txid);
  }

  // A verified position takes precedence when the native API omits the
  // optional input flag, including records without inputs.
  userFee(tx: Transaction): number | null {
    return this.position(tx) === 0 ? null : userFee(tx);
  }

  totalUserFees(rows: Transaction[]): number | null {
    return totalUserFees(rows.filter(tx => this.position(tx) !== 0));
  }

  get firstRecord(): number { return (this.page - 1) * this.itemsPerPage; }
  get lastRecord(): number { return Math.min(this.page * this.itemsPerPage, this.txCount) - 1; }

  downloadRecords(rows: Transaction[]): void {
    if (this.recordCheck !== 'verified' || !rows?.length || rows.some(tx => !this.positions.has(tx.txid))) { return; }
    saveCsv(this.blockHash.slice(0, 12) + '-records-p' + this.page + '.csv', [
      ['block', 'height', 'record', 'type', 'txid', 'inputs', 'outputs', 'bytes', 'fee_sat'],
      ...rows.map(tx => [this.blockHash, this.height, this.position(tx), this.position(tx) === 0 ? 'system' : 'user',
        tx.txid, tx.vin.length, tx.vout.length, recordBytes(tx.size), this.userFee(tx)]),
    ]);
  }

  @Output() retryOrder = new EventEmitter<void>();
  @Input() order: TransactionStripped[];
  @Input() height: number;
  @Input() txCount: number;
  @Input() timestamp: number;
  @Input() blockHash: string;
  @Input() block$: Observable<BlockExtended>;
  @Input() paginationMaxSize: number;
  private readonly order$ = new ReplaySubject<{id: string; rows: TransactionStripped[]}>(1);
  recordCheck: RecordCheck | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    // undefined is still loading. An empty summary is a completed request
    // and the row statuses can then establish block membership on their own.
    if (changes.order || changes.blockHash) {
      this.order$.next({id: this.blockHash, rows: this.order});
    }
  }

  highlightedTx: string | null = null;
  private table?: HTMLTableElement;
  @ViewChild('compactTable') set compactTable(el: ElementRef<HTMLTableElement> | undefined) {
    this.table = el?.nativeElement;
    if (this.highlightedTx && this.table) { this.revealTransaction(); }
  }
  @Input() set visualTarget(target: { txid: string } | null) {
    this.highlightedTx = target?.txid ?? null;
    if (!target) { return; }
    this.selectedGroup = 0;
    this.pair = null;
    this.inspectNode(null, []);
    this.focusOpen = false;
    this.compact = true;
    if (this.table) { this.revealTransaction(); }
  }

  private revealTransaction(): void {
    // Handle both a reused table and an asynchronously loaded transaction page.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const link = this.table?.querySelector<HTMLAnchorElement>('tr.visual-hit a');
      if (!link?.isConnected) { return; }
      link.scrollIntoView({ block: 'center' });
      link.focus({ preventScroll: true });
    }));
  }

  readonly itemsPerPage = this.stateService.env.ITEMS_PER_PAGE;
  readonly retry$ = new Subject<void>();
  @ViewChild('payloadUnavailable') set unavailable(el: ElementRef<HTMLElement> | undefined) {
    if ((this.data || this.join) && el) {
      requestAnimationFrame(() => el.nativeElement.scrollIntoView({ block: 'center' }));
    }
  }
  data: DataTarget = null;
  join: JointTarget = null;
  invalidJoint = false;

  @ViewChild('invalidJointNotice') set invalidNotice(el: ElementRef<HTMLElement> | undefined) {
    if (el) { requestAnimationFrame(() => el.nativeElement.scrollIntoView({ block: 'center' })); }
  }
  page = 1;
  spendAt: number | null = null;
  selectedGroup = 0;
  arcFees = false;
  arcTarget: Transaction | null = null;
  adjacent: InternalSpend[] = [];
  neighborhood: Transaction[] = [];
  adjacentFee: number | null = null;
  adjacentSize: number | null = null;

  downloadEdges(group: TransactionGroup): void {
    const edges = this.arcTarget ? this.adjacent : group.edges;
    saveCsv((this.arcTarget?.txid || this.blockHash).slice(0, 12) + '-spends.csv', [
      ['block', 'parent', 'vout', 'child', 'vin', 'value_sat', 'type'],
      ...edges.map(e => [this.blockHash, e.parent.txid, e.vout, e.child.txid, e.vin,
        e.parent.vout[e.vout].value, e.parent.vout[e.vout].scriptpubkey_type]),
    ]);
  }

  inspectNode(tx: Transaction | null, edges: InternalSpend[]): void {
    this.arcTarget = tx === this.arcTarget ? null : tx;
    this.adjacent = this.arcTarget ? edges.filter(e => e.parent === tx || e.child === tx) : [];
    this.neighborhood = this.arcTarget ? Array.from(new Set([tx, ...this.adjacent.flatMap(e => [e.parent, e.child])])) : [];
    const total = (key: 'size'): number | null => {
      if (!this.neighborhood.every(t => recordBytes(t[key]) !== null)) { return null; }
      const amount = this.neighborhood.reduce((n, row) => n + row[key], 0);
      return Number.isSafeInteger(amount) ? amount : null;
    };
    this.adjacentFee = this.totalUserFees(this.neighborhood);
    this.adjacentSize = total('size');
  }

  compact = false;
  focusOpen = false;
  pair: Transaction[] | null = null;
  groups$: Observable<TransactionGroup[]>;
  readonly labels: AddressLabels;
  transactionsError: unknown = null;
  txsLoadingStatus$: Observable<number>;

  constructor(
    private stateService: StateService,
    private route: ActivatedRoute,
    private router: Router,
    private electrsApiService: ElectrsApiService,
    cat: CatService,
  ) {
    this.labels = new AddressLabels(cat);
  }

  ngOnInit(): void {
    this.groups$ = combineLatest([this.block$, this.route.queryParamMap]).pipe(
      map(([block, params]) => ({
        id: block.id,
        block,
        hasJoin: params.has('join'),
        join: params.has('spend') || params.has('data') || params.has('page')
          ? null : jointTarget(params.getAll('join'), block.tx_count),
        data: dataTarget(params.getAll('data'), block.tx_count),
        spend: /^[1-9]\d{0,8}$/.test(params.get('spend')) && Number(params.get('spend')) < block.tx_count
          ? Number(params.get('spend')) : null,
        page: Math.max(1, Math.min(Math.ceil(block.tx_count / this.itemsPerPage), Math.trunc(Number(params.get('page'))) || 1)),
      })),
      map(state => state.hasJoin ? { ...state, spend: state.join?.to ?? null, data: null, page: 1 } : state),
      map(state => state.data?.pos === undefined ? state :
        { ...state, page: 1 + Math.floor(state.data.pos / this.itemsPerPage), spend: null }),
      map(state => state.spend === null ? state : { ...state, page: 1 + Math.floor(state.spend / this.itemsPerPage) }),
      // Showing the block header or changing the map must not reload transactions.
      distinctUntilChanged((a, b) => a.id === b.id && a.page === b.page && a.spend === b.spend &&
        a.hasJoin === b.hasJoin && a.join?.from === b.join?.from && a.data?.key === b.data?.key),
      switchMap(({id, block, page, spend, data, join, hasJoin}) => this.retry$.pipe(
        startWith(undefined),
        switchMap(() => {
          this.data = data;
          this.join = join;
          this.invalidJoint = hasJoin && !join;
          this.spendAt = spend;
          this.page = page;
          this.focusOpen = false;
          this.selectedGroup = 0;
          this.pair = null;
          this.inspectNode(null, []);
          this.transactionsError = null;
          this.recordCheck = null;
          const start = (page - 1) * this.itemsPerPage;
          // Fetch in parallel. A late summary must verify this exact page
          // before its rows reach any links, caches or spend inspectors.
          return combineLatest([
            this.electrsApiService.getBlockRecords$(id, start).pipe(timeout(20000)),
            this.order$.pipe(filter(summary => summary.id === id && !!summary.rows)),
          ]).pipe(
            map(([txs, summary]) => {
              this.recordCheck = checkBlockPage(txs, summary.rows, block, start, this.itemsPerPage);
              return this.recordCheck === 'invalid' || this.recordCheck === 'conflict' ? null : txs;
            }),
            distinctUntilChanged(),
            switchMap(txs => txs ? this.pageGroups(txs) : of([])),
            startWith(null),
            catchError(err => {
              this.transactionsError = err;
              return of([]);
            })
          );
        }),
      )),
    );
    this.txsLoadingStatus$ = this.stateService.loadingIndicators$.pipe(
      map(indicators => indicators['blocktxs-' + this.blockHash] ?? 0)
    );
  }

  private pageGroups(txs: Transaction[]): Observable<TransactionGroup[]> {
    // Keep original record numbers across filtering, pair inspection and label retries.
    this.positions = new Map(txs.map((tx, i) => [tx.txid, this.firstRecord + i]));
    let groups = this.groupTransactions(txs);
    this.labels.add(txs);
    // The async pipe renders verified records immediately. Only newly resolved
    // tokens can change the filters. Preserve the active filter when CAT20
    // appears before Data outputs, including during a label-only retry.
    return this.labels.progress$.pipe(
      startWith(null),
      map(status => {
        if (status === 'updated') {
          const selected = groups[this.selectedGroup]?.label;
          groups = this.groupTransactions(txs, groups);
          this.selectedGroup = Math.max(0, groups.findIndex(group => group.label === selected));
        }
        return groups;
      }),
      finalize(() => this.labels.clear()),
    );
  }

  // A transaction can both spend a contract and create a data output. Only
  // count CAT20 when the tracker resolved the token or minter for this UTXO.
  private scriptUsage(transactions: Transaction[]): ScriptUsage[] {
    const usage = new Map<string, ScriptUsage>();
    for (const tx of transactions) {
      const seen = new Set<string>();
      for (const [i, output] of [...tx.vin.map(vin => vin.prevout), ...tx.vout].entries()) {
        const raw = output?.scriptpubkey_address;
        if (output?.scriptpubkey_type !== 'contract' || typeof raw !== 'string' || !/^[0-9a-f]{64}$/i.test(raw)) {continue;}
        const hash = raw.toLowerCase();
        const endpoint = i < tx.vin.length ? 'vin-' + i : 'vout-' + (i - tx.vin.length);
        const entry = usage.get(hash) ?? { hash, count: 0, transactions: 0, txid: tx.txid, endpoint };
        entry.count++;
        if (!seen.has(hash)) {entry.transactions++;}
        seen.add(hash);
        usage.set(hash, entry);
      }
    }
    return Array.from(usage.values()).sort((a, b) => b.transactions - a.transactions || b.count - a.count);
  }

  private internalSpends(transactions: Transaction[], accepted: Set<string>): InternalSpend[] {
    const byId = new Map(transactions.map(tx => [tx.txid, tx]));
    const positions = new Map(transactions.map((tx, i) => [tx.txid, (i + 0.5) * 100]));
    const lanes = new Map<string, number>();
    const edges: InternalSpend[] = [];
    for (const child of transactions) {
      child.vin.forEach((input, vin) => {
        const parent = byId.get(input.txid);
        if (parent && accepted.has(child.txid + ':' + vin)) {
          const a = positions.get(parent.txid);
          const b = positions.get(child.txid);
          const key = a + '-' + b;
          const lane = lanes.get(key) || 0;
          lanes.set(key, lane + 1);
          const top = 72 - Math.min(40, Math.abs(b - a) / 9) - 46 * (lane % 2) - 3 * (lane % 6);
          const path = 'M' + a + ',112 C' + a + ',' + top + ' ' + b + ',' + top + ' ' + b + ',112';
          edges.push({parent, child, vout: input.vout, vin, path});
        }
      });
    }
    return edges;
  }

  private groupTransactions(transactions: Transaction[], previous: TransactionGroup[] = []): TransactionGroup[] {
    const start = (this.page - 1) * this.itemsPerPage;
    const byPosition = new Map(transactions.map((tx, i) => [start + i, tx]));
    const accepted = new Set<string>();
    if (transactions.every(tx => tx.status?.confirmed && tx.status.block_hash === this.blockHash && tx.status.block_height === this.height)
        && new Set(transactions.map(tx => tx.txid)).size === transactions.length) {
      for (const link of traceSpends(byPosition).links) {
        accepted.add(byPosition.get(link.to).txid + ':' + link.vin);
      }
    }
    const contract = (out: Vout): boolean => out?.scriptpubkey_type === 'contract';
    const cat20 = (out: Vout): boolean => out?.catInfo?.type === 'cat20' || out?.catInfo?.type === 'cat20Minter';
    const involves = (match: (out: Vout) => boolean): ((tx: Transaction) => boolean) => (tx: Transaction): boolean =>
      tx.vin.some(input => match(input.prevout)) || tx.vout.some(match);

    return [
      { label: $localize`All`, transactions },
      { label: $localize`Contracts`, transactions: transactions.filter(involves(contract)) },
      { label: 'CAT20', transactions: transactions.filter(involves(cat20)) },
      { label: $localize`Data outputs`, transactions: transactions.filter(tx => tx.vout.some(out => out.data?.length > 0)) },
    ].filter(group => group.transactions.length > 0)
      .map(group => {
        // A new transactions input resets expanded inputs/outputs in the list.
        const prior = previous.find(item => item.label === group.label);
        if (prior?.transactions.length === group.transactions.length &&
            group.transactions.every((tx, i) => tx === prior.transactions[i])) { return prior; }
        return { ...group,
          largest: Math.max(1, ...group.transactions.map(tx => recordBytes(tx.size) ?? 0)),
          feePeak: Math.max(1, ...group.transactions.map(tx => this.userFee(tx) ?? 0)),
          scripts: this.scriptUsage(group.transactions), edges: this.internalSpends(group.transactions, accepted) };
      });
  }

  pageChange(page: number, target: HTMLElement): void {
    target.querySelector('h2')?.focus({ preventScroll: true });
    target.scrollIntoView();
    this.router.navigate([], { queryParams: { page, spend: null, data: null, join: null }, queryParamsHandling: 'merge' });
  }
}
