import type { HolderBaseline } from './holder-watch';
import { holderMatches, holderSlice } from './holder-slice';
import {
  indexField, isAssetOwner, isHash, isIndexedHeight, matchTransactionBatch, mintedUnits, retryTransient, tokenHistoryPage,
  tokenHolderLimit, tokenHolderRows, tokenTxLimit, tokenUnits,
} from '@app/shared/asset-index';
import { catalogMint } from '../native-assets/catalog-filter';
import { isAssetId } from '../native-assets/catalog-page';
import { AssetNotIndexed, readAsset } from '@app/shared/asset-read';
import { StateService } from '@app/services/state.service';
import { CatService } from '@app/services/cat.service';
import { formatTokenAmount } from '@app/shared/token-amount';
import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Observable, Subject, Subscription, catchError, map, of, startWith, switchMap, timeout } from 'rxjs';
import { Transaction, Vout } from '@app/interfaces/electrs.interface';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { SeoService } from '@app/services/seo.service';
import { TokenUtxo, TokenHolder, TokenInfo, TrackerService } from '@app/services/tracker.service';

interface OwnerOutputs {
  rows: TokenUtxo[];
  tip: number;
  more?: boolean;
  loading?: boolean;
  failed?: boolean;
  mismatch?: boolean;
  duplicate?: boolean;
  shifted?: boolean;
  nextTip?: number;
}

interface TokenLeg {
  input: boolean;
  index: number;
  amount: string;
  owner: string;
}

interface SpendEdge {
  source: number;
  target: number;
  input: number;
  output: number;
  amount: string;
  curve: string;
}

interface OwnerNet {
  owner: string;
  raw: bigint;
  width: number;
  count: number;
  amount: string;
}

function read<T>(source: Observable<T>): Observable<T> {
  return retryTransient(source).pipe(timeout(20000));
}

@Component({
  selector: 'app-cat20-token',
  templateUrl: './cat20-token.component.html',
  styleUrls: ['./cat20-token.component.scss'],
})
export class Cat20TokenComponent implements OnInit, OnDestroy {
  readonly fold$ = this.route.queryParamMap.pipe(map(params => params.get('fold')));
  private routeSubscription: Subscription;
  private requests = new Subscription();
  token: TokenInfo & { metadata?: Record<string, unknown> };
  iconId: string;
  loading = true;
  issue: 'invalid' | 'missing' | 'failure' | null = null;
  totalSupply: string;
  supplyHeight: number;
  mintedHeight: number;

  get supplyGap(): string | null {
    if (!isIndexedHeight(this.supplyHeight) || this.mintedHeight !== this.supplyHeight ||
        this.formatAmount(this.rawSupply) === '—' || this.formatAmount(this.rawMinted) === '—') {
      return null;
    }
    const gap = BigInt(this.rawMinted) - BigInt(this.rawSupply);
    return gap < BigInt(0) ? null : gap.toString();
  }

  amountText = '';
  fromRaw = false;

  get converted(): string | null {
    // Only strip complete thousands groups emitted by formatTokenAmount.
    const input = this.amountText.trim();
    const text = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(input) ? input.replace(/,/g, '') : input;
    if (this.fromRaw) {
      const value = this.formatAmount(text);
      return value === '—' ? null : value;
    }
    const [integer, fraction = ''] = text.split('.');
    if (!/^\d+(?:\.\d+)?$/.test(text) || this.formatAmount('1') === '—' || fraction.length > this.token.decimals) {
      return null;
    }
    return BigInt(integer + fraction.padEnd(this.token.decimals, '0')).toString();
  }

  reverse(): void {
    const output = this.converted;
    if (output === null && this.amountText.trim()) { return; }
    this.amountText = output?.replace(/,/g, '') ?? '';
    this.fromRaw = !this.fromRaw;
  }

  rawSupply: string;
  minted: string;
  rawMinted: string;
  baseUnits = false;
  totalHolders: number;
  totalTransactions: number;
  invalidOwner = false;
  openOutput: TokenUtxo | null = null;
  outputs$: Observable<OwnerOutputs>;
  balance$: Observable<{ owner: string; amount: string; raw: string; tip: number }>;
  activeTab: 'transactions' | 'holders' = 'transactions';
  transactions: Transaction[] = [];
  txSample: Transaction[] = [];
  showFlow = false;
  feeMode = false;
  selectedTx = 0;

  edges: SpendEdge[] = [];

  saveLedger(): void {
    if (!this.netSample) { return; }
    const payload = {
      network: this.network, tokenId: this.token.tokenId, decimals: this.token.decimals,
      transactions: this.txSample.map(tx => ({ txid: tx.txid, entries: this.decodeLegs(tx) })),
      spends: this.edges.map(edge => ({
        sourceTxid: this.txSample[edge.source].txid, vout: edge.output,
        spendingTxid: this.txSample[edge.target].txid, vin: edge.input,
      })),
      net: this.ownerNet.map(row => ({ owner: row.owner, change: row.raw.toString() })),
    };
    this.download(payload, 'decoded');
  }

  private download(payload: object, kind: string): void {
    const file = document.createElement('a');
    file.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    file.download = this.network + '-cat20-' + kind + '-' + this.token.tokenId + '.json';
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 1000);
  }

  private buildEdges(): SpendEdge[] {
    const decoded = this.txSample.map(tx => this.decodeLegs(tx));
    return decoded.flatMap((legs, target) => legs.flatMap(leg => {
      if (!leg.input || !leg.owner) { return []; }
      const vin = this.txSample[target].vin[leg.index];
      const source = this.txSample.findIndex(tx => tx.txid === vin.txid);
      if (source < 0 || source === target || !decoded[source].some(output =>
        !output.input && output.index === vin.vout && output.owner === leg.owner && output.amount === leg.amount)) {
        return [];
      }
      const from = 50 + 100 * source;
      const to = 50 + 100 * target;
      const peak = 102 - Math.min(122, 17 + Math.abs(source - target) * 31);
      return [{ source, target, input: leg.index, output: vin.vout, amount: leg.amount,
        curve: 'M' + from + ' 106 C ' + from + ' ' + peak + ' ' + to + ' ' + peak + ' ' + to + ' 106' }];
    }));
  }

  tracked: string | null = null;

  hopFor(leg: TokenLeg): SpendEdge | undefined {
    return this.edges.find(edge => leg.input
      ? edge.target === this.selectedTx && edge.input === leg.index
      : edge.source === this.selectedTx && edge.output === leg.index);
  }

  follow(edge: SpendEdge, input: boolean): void {
    this.selectSample(input ? edge.source : edge.target);
    this.tracked = input ? 'out-' + edge.output : 'in-' + edge.input;
  }

  selectSample(index: number): void {
    this.tracked = null;
    this.selectedTx = index;
    this.flowOwner = null;
  }

  netSample = false;
  flowOwner: string | null = null;

  get visibleLegs(): TokenLeg[] {
    return this.legs.filter(leg => !this.flowOwner || this.flowOwner === leg.owner?.toLowerCase());
  }

  get legs(): TokenLeg[] {
    return this.decodeLegs(this.txSample[this.selectedTx]);
  }

  get ownerNet(): OwnerNet[] {
    const owners = new Map<string, OwnerNet>();
    const legs = this.netSample ? this.txSample.flatMap(tx => this.decodeLegs(tx)) : this.legs;
    if (!legs.length || legs.some(leg => !leg.owner)) { return []; }
    for (const leg of legs) {
      const owner = leg.owner.toLowerCase();
      const row = owners.get(owner) || { owner, raw: BigInt(0), width: 0, count: 0, amount: '' };
      row.raw += leg.input ? -BigInt(leg.amount) : BigInt(leg.amount);
      row.count++;
      owners.set(owner, row);
    }
    const rows = Array.from(owners.values());
    const max = rows.reduce((peak, row) => {
      const abs = row.raw < 0 ? -row.raw : row.raw;
      return abs > peak ? abs : peak;
    }, BigInt(0));
    for (const row of rows) {
      const magnitude = row.raw < 0 ? -row.raw : row.raw;
      row.width = max ? Number(magnitude * BigInt(50000) / max) / 1000 : 0;
      row.amount = (row.raw < 0 ? '−' : row.raw > 0 ? '+' : '') + this.formatAmount(magnitude.toString());
    }
    return rows;
  }

  private decodeLegs(tx: Transaction): TokenLeg[] {
    if (!tx) {return [];}
    return [tx.vin.map(row => row.prevout), tx.vout].flatMap((side, which) =>
      side.flatMap((output, index) => {
        const token = output?.catInfo?.tokenInfo;
        if (output?.catInfo?.type !== 'cat20' || token?.info?.tokenId !== this.token.tokenId ||
            this.formatAmount(token.cat20State?.amount) === '—') {return [];}
        return [{ input: which === 0, index, amount: token.cat20State.amount, owner: token.cat20State.address }];
      }));
  }

  flow(outputs: Vout[]): { sum: string; segments: number[] } | null {
    const amounts = outputs.filter(output => output?.catInfo?.type === 'cat20' &&
      output.catInfo.tokenInfo?.info?.tokenId === this.token.tokenId)
      .map(output => output.catInfo.tokenInfo.cat20State?.amount);
    if (!amounts.length || amounts.some(amount => this.formatAmount(amount) === '—')) {
      return null;
    }
    const total = amounts.reduce((amount, raw) => amount + BigInt(raw), BigInt(0));
    const segments = amounts.map(raw => total ? Number(BigInt(raw) * BigInt(100000) / total) / 1000 : 0);
    return { sum: this.formatAmount(total.toString()), segments };
  }

  get flows(): { sum: string; segments: number[] }[] {
    const tx = this.txSample[this.selectedTx];
    return tx ? [this.flow(tx.vin.map(v => v.prevout)), this.flow(tx.vout)] : [];
  }

  get sampleMax(): number {
    return Math.max(1, ...this.txSample.map(tx => this.feeMode ? tx.fee : tx.size));
  }
  baseline: HolderBaseline | null = null;
  refreshFailed = false;

  saveChanges(data: object): void {
    this.download({ network: this.network, tokenId: this.token.tokenId, decimals: this.token.decimals, ...data }, 'holder-changes');
  }

  holders: TokenHolder[] = [];
  range = 10;
  firstRank = 1;

  holderHeight: number;
  holderShift = false;
  holderQuery = '';
  onlyRanks = false;
  distribution = holderSlice([], '', 1, 10, false);

  summarizeLeaders(last: number, first = this.firstRank, only = this.onlyRanks): void {
    this.range = last;
    this.firstRank = Math.min(first, last);
    this.onlyRanks = only;
    this.distribution = holderSlice(this.holders, this.holderQuery, this.firstRank, last, only);
  }

  filterHolders(query: string): void {
    this.holderQuery = query;
    this.summarizeLeaders(this.range);
  }

  saveHolders(): void {
    const {selected, raw, share} = this.distribution;
    if (!selected.length) { return; }
    const snapshot = {
      network: this.network, tokenId: this.token.tokenId, decimals: this.token.decimals,
      height: this.holderHeight, loaded: this.holders.length, total: this.totalHolders,
      selected: selected.length, raw, sharePercent: share,
      rows: selected.map(row => ({ rank: row.rank, owner: row.address, raw: row.balance, sharePercent: row.percentage })),
    };
    this.download(snapshot, 'holders');
  }

  loadingTxs = false;
  loadingHolders = false;
  txError = false;
  holderError = false;
  readonly failedStats = new Set<string>();
  readonly retryStats = new Subject<void>();
  private readonly retryBalance = new Subject<void>();
  private holderCount: Subscription;
  private txOffset = 0;
  private holdersLoaded = false;
  moreTxs = true;
  repeatedTxs = false;
  get network(): string { return this.state.isAnyTestnet() ? 'testnet' : 'mainnet'; }

  @HostListener('window:online')
  resumeFailed(): void {
    if (this.issue === 'failure') { this.loadToken(); return; }
    if (!this.token) { return; }
    if (this.failedStats.size) { this.retryStats.next(); }
    if (this.activeTab === 'holders') { this.retryBalance.next(); }
    if (this.activeTab === 'holders' && this.holderError) { this.loadHolders(this.holderShift || this.refreshFailed); }
    if (this.activeTab === 'transactions' && this.txError) { this.loadTransactions(); }
  }

  constructor(
    private route: ActivatedRoute,
    private state: StateService,
    private cat: CatService,
    private seo: SeoService,
    private tracker: TrackerService,
    private electrs: ElectrsApiService,
  ) {}

  ngOnInit(): void {
    this.routeSubscription = this.route.paramMap.subscribe(() => this.loadToken());
  }

  loadToken(): void {
    this.requests.unsubscribe();
    this.requests = new Subscription();
    this.token = null;
    this.iconId = null;
    this.issue = null;
    this.loading = true;
    this.clearOwner();
    this.range = 10;
    this.firstRank = 1;
    this.holders = [];
    this.baseline = null;
    this.refreshFailed = false;
    this.holderHeight = null;
    this.holderShift = false;
    this.holderQuery = '';
    this.summarizeLeaders(10, 1, false);
    this.txSample = [];
    this.edges = [];
    this.selectedTx = 0;
    this.tracked = null;
    this.flowOwner = null;
    this.netSample = false;
    this.transactions = [];
    this.activeTab = 'transactions';
    this.totalSupply = null;
    this.rawSupply = this.rawMinted = this.minted = null;
    this.amountText = '';
    this.fromRaw = false;
    this.baseUnits = false;
    this.totalHolders = this.totalTransactions = null;
    this.txError = this.holderError = false;
    this.failedStats.clear();
    this.txOffset = 0;
    this.moreTxs = true;
    this.holdersLoaded = this.repeatedTxs = false;
    this.supplyHeight = this.mintedHeight = null;
    this.showFlow = this.feeMode = false;
    this.loadingTxs = this.loadingHolders = false;
    this.seo.setTitle($localize`CAT20 token`);
    this.seo.setDescription($localize`Explore CAT20 supply, holders, contracts and transaction history on OP_CAT Layer.`);

    const id = this.route.snapshot.paramMap.get('tokenId')?.toLowerCase();
    if (!isAssetId(id) && !isHash(id)) {
      this.issue = 'invalid';
      this.loading = false;
      return;
    }
    this.requests.add(this.tracker.getTokenInfo(id).pipe(readAsset).subscribe({
      next: token => {
        this.loading = false;
        const contract = isHash(token.tokenScriptHash) ? token.tokenScriptHash.toLowerCase() : null;
        const canonical = isAssetId(token.tokenId) ? token.tokenId.toLowerCase() : null;
        if (!canonical || 'collectionId' in token || (isHash(id) ? contract !== id : canonical !== id) ||
            !Number.isSafeInteger(token.decimals) || token.decimals < 0 || token.decimals > 255) {
          this.issue = 'failure';
          return;
        }
        this.token = {
          ...token, tokenId: canonical, tokenScriptHash: contract,
          firstMintHeight: catalogMint(token.firstMintHeight, isIndexedHeight(token.deployHeight) ? token.deployHeight : null, null),
          name: typeof token.name === 'string' && token.name.trim() ? token.name.trim() : $localize`Unnamed asset`,
          symbol: typeof token.symbol === 'string' && token.symbol.trim() ? token.symbol.trim() : '—',
          genesisTxid: isHash(token.genesisTxid) ? token.genesisTxid : null,
          deployTxid: isHash(token.deployTxid) ? token.deployTxid : null,
          minterScriptHash: isHash(token.minterScriptHash) ? token.minterScriptHash : null,
        };
        this.iconId = typeof token.info === 'string' && token.info.includes('6469636f6e') ? canonical : null;
        this.seo.setTitle(`${this.token.name} (${this.token.symbol}) - CAT20`);
        this.loadStats();
        this.loadTransactions();
      },
      error: error => {
        this.loading = false;
        this.issue = error instanceof AssetNotIndexed ? 'missing' : 'failure';
      }
    }));
  }

  private trackStat<T>(key: string, request: Observable<T>, accept: (value: T) => void): Subscription {
    const sub = indexField(request, this.retryStats, 20000).subscribe(value => {
      if (value === null) { this.failedStats.add(key); return; }
      this.failedStats.delete(key);
      if (value !== undefined) { accept(value); }
    });
    this.requests.add(sub);
    return sub;
  }

  refreshAmounts(): void {
    const supply = this.validIndex(this.supplyHeight) ? this.supplyHeight : null;
    const minted = this.validIndex(this.mintedHeight) ? this.mintedHeight : null;
    if (minted === null || (supply !== null && minted <= supply)) {
      this.rawMinted = this.minted = null;
      this.mintedHeight = null;
      this.loadMinted();
    }
    if (supply === null || (minted !== null && supply <= minted)) {
      this.rawSupply = this.totalSupply = null;
      this.supplyHeight = null;
      this.loadSupply();
    }
  }

  private loadMinted(): void {
    const id = this.token.tokenId;
    this.trackStat('minted', this.tracker.getTokenTotalMintedAmount(id).pipe(
      map(data => {
        const raw = mintedUnits(data);
        return raw === null ? null : { raw, tip: data.trackerBlockHeight };
      }),
    ), data => {
      this.minted = this.formatAmount(data.raw);
      this.rawMinted = data.raw;
      this.mintedHeight = data.tip;
    });
  }

  private loadSupply(): void {
    const id = this.token.tokenId;
    this.trackStat('supply', this.tracker.getTokenTotalSupply(id).pipe(
      map(data => {
        const raw = tokenUnits(data?.totalSupply);
        return raw === null ? null : { raw, tip: data.trackerBlockHeight };
      }),
    ), data => {
      this.totalSupply = this.formatAmount(data.raw);
      this.rawSupply = data.raw;
      this.supplyHeight = data.tip;
    });
  }

  private loadStats(): void {
    const id = this.token.tokenId;
    this.loadMinted();
    this.loadSupply();
    this.holderCount = this.trackStat('holders', this.tracker.getTokenTotalHolders(id).pipe(
      map(data => Number.isSafeInteger(data?.totalHolders) && data.totalHolders >= 0 ? data.totalHolders : null),
    ), count => this.totalHolders = count);
  }

  loadTransactions(): void {
    if (this.loadingTxs || !this.moreTxs) { return; }
    this.loadingTxs = true;
    this.txError = false;
    this.requests.add(this.tracker.getTokenTxs(this.token.tokenId, this.txOffset, tokenTxLimit).pipe(
      read,
      map(data => tokenHistoryPage(data, this.txOffset, this.transactions.map(tx => tx.txid))),
      switchMap(page => {
        if (!page.ids.length) { return of({ page, txs: [] as Transaction[] }); }
        return this.electrs.getTxsByIds$(page.ids).pipe(
          read,
          map(txs => ({ page, txs: matchTransactionBatch(page.ids, txs) })),
        );
      }),
    ).subscribe({
      next: ({ page, txs }) => {
        // Advance the index only when the entire batch has been matched.
        this.txOffset = page.offset;
        this.totalTransactions = page.total;
        this.repeatedTxs = page.duplicates;
        this.moreTxs = page.more;
        this.transactions = [...this.transactions, ...txs];
        if (this.transactions.length - txs.length < tokenTxLimit) {
          this.txSample = this.transactions.slice(0, tokenTxLimit).filter(tx => Number.isSafeInteger(tx.fee) &&
            tx.fee >= 0 && Number.isSafeInteger(tx.size) && tx.size > 0);
          this.edges = this.buildEdges();
        }
        this.loadingTxs = false;
      },
      error: () => {
        this.txError = true;
        this.loadingTxs = false;
      },
    }));
  }

  loadHolders(restart = false): void {
    if (this.loadingHolders || (!restart && this.holdersLoaded && this.holders.length === this.totalHolders)) {
      return;
    }
    this.loadingHolders = true;
    this.holderError = false;
    this.refreshFailed = false;
    const prior = restart ? [] : this.holders;
    this.requests.add(this.tracker.getTokenHolders(this.token.tokenId, prior.length, tokenHolderLimit).pipe(
      read,
      map(data => {
        const height = this.validIndex(data?.trackerBlockHeight) ? data.trackerBlockHeight : null;
        if (prior.length && (!this.validIndex(height) || height !== this.holderHeight)) { return null; }
        if (restart && this.validIndex(this.holderHeight) && (height === null || height < this.holderHeight)) {
          return null;
        }
        const holders = tokenHolderRows(data, prior, this.state.isAnyTestnet());
        if (prior.length && this.totalHolders !== data.total) { return null; }
        return { holders, total: data.total, height };
      }),
    ).subscribe({
      next: data => {
        if (!data) {
          this.holderShift = true;
          this.loadingHolders = false;
          return;
        }
        this.holderShift = false;
        this.holderHeight = data.height;
        // The completed list is authoritative even if the earlier count is still pending.
        this.holderCount?.unsubscribe();
        this.failedStats.delete('holders');
        this.holdersLoaded = true;
        this.holders = [...prior, ...data.holders];
        this.totalHolders = data.total;
        if (restart) {
          // Preserve text queries for the new list. Slider ranks can exceed
          // the new page length, so return the slider to its first window.
          this.summarizeLeaders(10, 1, false);
        } else {
          this.summarizeLeaders(this.range);
        }
        this.loadingHolders = false;
      },
      error: () => {
        this.refreshFailed = restart;
        this.holderError = true;
        this.loadingHolders = false;
      },
    }));
  }

  saveOutputs(owner: string, raw: string, height: number, outputs: OwnerOutputs): void {
    const payload = {
      network: this.network,
      source: 'CAT20 index · listed outputs only',
      asset: { id: this.token.tokenId, script: this.token.tokenScriptHash, decimals: this.token.decimals },
      owner,
      balance: { height: this.validIndex(height) ? height : null, raw },
      listed: {
        height: this.validIndex(outputs.tip) ? outputs.tip : null,
        rows: outputs.rows.map(row => ({
          outpoint: row.txId + ':' + row.outputIndex, script: row.script, ownerScript: row.state.address,
          raw: String(row.state.amount), carrierSat: row.satoshis,
        })),
      },
      balanceMinusListed: this.validIndex(height) && height === outputs.tip
        ? outputs.rows.reduce((diff, row) => diff - BigInt(row.state.amount), BigInt(raw)).toString() : null,
    };
    this.download(payload, 'outputs');
  }

  validIndex(height: number): boolean {
    return isIndexedHeight(height);
  }

  sampleSum(rows: TokenUtxo[], balance: string): { tokens: string; sats: string; gap: string; excess: boolean; equal: boolean } {
    const tokens = rows.reduce((total, row) => total + BigInt(row.state.amount), BigInt(0));
    const sats = rows.reduce((total, row) => total + BigInt(row.satoshis), BigInt(0));
    const diff = BigInt(balance) - tokens;
    const excess = diff < BigInt(0);
    const display = (value: bigint): string => this.baseUnits ? value.toString() : this.formatAmount(value.toString());
    return {
      tokens: display(tokens), sats: sats.toString(), gap: display(excess ? -diff : diff),
      excess, equal: diff === BigInt(0),
    };
  }

  private matchesOwner(script: string, owner: string): boolean {
    if (!script || typeof script !== 'string') { return false; }
    if (isHash(owner)) { return owner.toLowerCase() === script.toLowerCase(); }
    if (!/^(?:[0-9a-f]{2})+$/i.test(script)) { return false; }
    const runtime = this.cat.runtime;
    const chain = !this.state.network || this.state.network === 'mainnet' ? 'opcat-mainnet' : 'opcat-testnet';
    try {
      return runtime.Script.fromHex(script).toAddress(runtime.fromSupportedNetwork(chain))?.toString() === owner;
    } catch {
      return false;
    }
  }

  retryOutputs(owner: string): void {
    this.outputs$ = null;
    this.inspectOutputs(owner);
  }

  inspectOutputs(owner: string, current?: OwnerOutputs): void {
    if (!current) { this.openOutput = null; }
    if (this.outputs$ && !current) {
      this.outputs$ = null;
      return;
    }
    const prior = current?.rows ?? [];
    this.outputs$ = this.tracker.getTokenUtxosByOwnerAddress(this.token.tokenId, owner, prior.length, 5).pipe(
      read,
      switchMap(async data => {
        if (!isHash(owner) && data?.utxos?.length) { await this.cat.loadRuntime(); }
        return data;
      }),
      map(data => {
        if (!Array.isArray(data?.utxos) || data.utxos.length > 5 || data.utxos.some(row =>
            !isHash(row.txId) || !Number.isSafeInteger(row.outputIndex) || row.outputIndex < 0 || row.outputIndex >= 0xffffffff ||
            !Number.isSafeInteger(row.satoshis) || row.satoshis < 0 || this.formatAmount(row.state?.amount) === '—')) {
          throw new Error('Unexpected token output');
        }
        const rows = prior.concat(data.utxos);
        if (new Set(rows.map(row => row.txId.toLowerCase() + ':' + row.outputIndex)).size !== rows.length) {
          return { rows: prior.length ? prior : null, tip: current?.tip, duplicate: true };
        }
        const contract = this.token.tokenScriptHash;
        if (!isHash(contract) || data.utxos.some(row => !isHash(row.script) ||
            row.script.toLowerCase() !== contract.toLowerCase() || !this.matchesOwner(row.state.address, owner))) {
          return { rows: prior.length ? prior : null, tip: current?.tip, mismatch: true };
        }
        const tip = data.trackerBlockHeight;
        if (current && (!this.validIndex(tip) || current.tip !== tip)) {
          return { rows: prior, tip: current.tip, shifted: true, nextTip: tip };
        }
        return { rows, tip, more: this.validIndex(tip) && data.utxos.length === 5 };
      }),
      catchError(() => of(current ? { ...current, failed: true } : { rows: null, tip: null })),
      startWith(current ? { ...current, loading: true, failed: false } : null),
    );
  }

  clearOwner(): void {
    this.openOutput = null;
    this.outputs$ = null;
    this.invalidOwner = false;
    this.balance$ = null;
  }

  checkBalance(text: string): void {
    this.clearOwner();
    const owner = text.trim();
    if (!isAssetOwner(owner, this.state.isAnyTestnet())) {
      this.invalidOwner = true;
      return;
    }
    const request = this.tracker.getTokenBalanceByOwnerAddress(this.token.tokenId, owner).pipe(
      map(data => {
        const amount = this.formatAmount(data?.confirmed);
        if (!isAssetId(data?.tokenId) || data.tokenId.toLowerCase() !== this.token.tokenId || amount === '—') {
          throw new Error('Unexpected token balance');
        }
        return { owner, amount, raw: String(data.confirmed), tip: data.trackerBlockHeight };
      }),
    );
    this.balance$ = indexField(request, this.retryBalance, 20000).pipe(
      map(result => result === null ? { owner, amount: null, raw: null, tip: null } : result),
    );
  }

  findRank(owner: string): TokenHolder | undefined {
    return this.holders.find(row => row.address.length === owner.length && holderMatches(row.address, owner));
  }

  showHolders(): void {
    this.activeTab = 'holders';
    if (!this.holdersLoaded) {
      this.loadHolders();
    }
  }

  // Keep arbitrary-precision token amounts in base-10 throughout.
  formatAmount(raw: string): string {
    return formatTokenAmount(raw, this.token.decimals);
  }

  ngOnDestroy(): void {
    this.routeSubscription?.unsubscribe();
    this.requests.unsubscribe();
  }
}
