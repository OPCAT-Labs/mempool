import {
  indexField, collectionHistory, collectionLeaders, collectionPreviewSize, isHash, nftAmount, retryTransient,
} from '@app/shared/asset-index';
import { catalogFilter, catalogHeight, catalogMint, normalizeCatalogText } from './catalog-filter';
import { catalogId, checkCatalogPage, InvalidCatalogPage, isAssetId } from './catalog-page';
import { AssetNotIndexed, readAsset } from '@app/shared/asset-read';
import { ArtSheetComponent } from './art-sheet.component';
import { NftInspectorComponent } from './nft-inspector.component';
import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  EMPTY, Observable, Subject, catchError, combineLatest, distinctUntilChanged, filter, fromEvent,
  map, merge, of, retry, startWith, switchMap, tap, timeout,
} from 'rxjs';
import { StateService } from '@app/services/state.service';
import { ApiService } from '@app/services/api.service';
import { SeoService } from '@app/services/seo.service';
import { NftHolder, CollectionListData, TokenListData, TrackerService } from '@app/services/tracker.service';
import { SharedModule } from '@app/shared/shared.module';

type AssetList = TokenListData | CollectionListData;

interface AssetRow {
  id: string; searchable: string; outpoint: string; symbol: string; name: string;
  deployment: string | null; minter: string | null; contract: string | null;
  height: number | null; mint: number | null; lag: number | null;
  iconId: string | null; icon: string | null; hue: number;
}
interface ScriptStrip {
  id: string;
  hex: string | null;
  bytes: { value: string; hue: number }[];
}

interface ActivityNode {
  height: number;
  assets: AssetRow[];
}

function activityNodes(rows: AssetRow[], key: 'height' | 'mint'): ActivityNode[] {
  const catalogue = new Map<number, AssetRow[]>();
  for (const row of rows) {
    const height = row[key];
    if (height === null) { continue; }
    if (!catalogue.has(height)) { catalogue.set(height, []); }
    catalogue.get(height).push(row);
  }
  return Array.from(catalogue, ([height, assets]) => ({ height, assets })).sort((a,b) => a.height - b.height);
}

interface AssetPage {
  launches: ActivityNode[];
  firstMints: ActivityNode[];
  groups: number[];
  assets: AssetRow[]; duplicates: Set<string>; sharedSymbols: Set<string>; tip: number | null; page: number;
  pages: number; offset: number; total: number | null; visiblePages: number[];
}

function scriptHash(value: unknown): string | null {
  return isHash(value) ? value : null;
}

function validCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

// Names and tickers can repeat. Give each collection a stable, mirrored icon
// derived from its ID without downloading NFT media for every row.
function collectionIcon(id: string): string {
  let path = '';
  for (let i = 0; i < 15; i++) {
    const x = i % 3;
    const y = Math.floor(i / 3);
    if (parseInt(id[i], 16) >= 8) {
      path += `M${x} ${y}h1v1h-1z`;
      if (x < 2) {
        path += `M${4 - x} ${y}h1v1h-1z`;
      }
    }
  }
  return path || 'M1 1h3v3H1z';
}

@Component({
  selector: 'app-native-assets',
  standalone: true,
  imports: [CommonModule, SharedModule, NftInspectorComponent, ArtSheetComponent],
  templateUrl: './native-assets.component.html',
  styleUrls: ['./native-assets.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NativeAssetsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  jump(page: number, pages: number): void {
    if (Number.isSafeInteger(page) && page >= 1 && page <= pages) {
      this.router.navigate([], { relativeTo: this.route, queryParams: { page } });
    }
  }
  private readonly tracker = inject(TrackerService);
  private readonly api = inject(ApiService);
  readonly network = inject(StateService);
  readonly collections = this.route.snapshot.routeConfig.path === 'collections';
  // CAT20 rows include full encoded metadata, sometimes hundreds of KB per token.
  readonly pageSize = this.collections ? 12 : 6;
  readonly retry = new Subject<void>();
  private readonly online$ = this.network.isBrowser ? fromEvent(window, 'online') : EMPTY;
  private retryPageOnReconnect = false;
  readonly otherTotal$ = this.fetchList(!this.collections, 0, 0).pipe(
    map(data => data.total),
    // Only a failed count subscribes to the reconnect and manual retry events.
    retry({ delay: () => merge(this.online$, this.retry) }),
  );

  private selected: AssetRow[] = [];
  strips: ScriptStrip[] = [];
  distinctScripts: number | null = null;
  differingBytes: boolean[] = [];

  get picks(): AssetRow[] { return this.selected; }
  set picks(rows: AssetRow[]) {
    this.selected = rows;
    this.createStrips();
  }

  stripType: 'contract' | 'minter' | 'deployment' = 'contract';

  changeStrip(type: 'contract' | 'minter' | 'deployment'): void {
    this.stripType = type;
    this.createStrips();
  }

  private createStrips(): void {
    this.strips = this.selected.map(row => {
      const hex = row[this.stripType];
      const bytes = (hex?.match(/../g) || []).map(value => ({
        value, hue: 168 + Math.round(parseInt(value, 16) * 0.46),
      }));
      return { id: row.id, hex, bytes };
    });
    this.distinctScripts = this.strips.length && this.strips.every(strip => strip.hex)
      ? new Set(this.strips.map(strip => strip.hex.toLowerCase())).size : null;
    this.differingBytes = this.distinctScripts === null ? [] : this.strips[0].bytes.map((byte, i) =>
      this.strips.some(strip => strip.bytes[i].value.toLowerCase() !== byte.value.toLowerCase()));
  }

  downloadAssets(page?: AssetPage): void {
    const rows = page ? this.visibleAssets(page.assets) : this.picks;
    const assets = rows.map(row => ({
      id: row.id, name: row.name, symbol: row.symbol, contract: row.contract, minter: row.minter,
      deployTxid: row.deployment, deployHeight: row.height, firstMintHeight: row.mint,
    }));
    const protocol = this.collections ? 'CAT721' : 'CAT20';
    const context = page ? { page: page.page, trackerBlockHeight: page.tip } : { field: this.stripType };
    const network = this.network.isAnyTestnet() ? 'testnet' : 'mainnet';
    const data = JSON.stringify({ network, protocol, ...context, assets }, null, 2);
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    anchor.download = network + '-' + protocol + (page ? '-page-' + page.page : '-comparison') + '.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }

  picked(id: string): boolean {
    return this.picks.some(row => row.id === id);
  }

  issuePicks(assets: AssetRow[]): AssetRow[] | null {
    const group = this.visibleAssets(assets);
    const combined = this.picks.concat(group.filter(row => !this.picked(row.id)));
    return group.length >= 2 && combined.length <= 3 && combined.length > this.picks.length ? combined : null;
  }

  pick(row: AssetRow): void {
    if (this.picked(row.id)) {
      this.picks = this.picks.filter(item => item.id !== row.id);
    } else if (this.picks.length < 3) {
      this.picks = [...this.picks, row];
    }
  }

  get targetId(): string | null {
    const id = normalizeCatalogText(this.filter).replace(':', '_');
    return isAssetId(id) ? id : null;
  }

  clearFilters(): void {
    this.filter = '';
    this.issueHeight = null;
    this.mintGroup = null;
  }

  openTarget(event: KeyboardEvent, tools: HTMLElement): void {
    if (event.key !== 'Enter') { return; }
    const link = tools.querySelector<HTMLAnchorElement>('a.direct-id');
    if (link && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      link.click();
    }
  }

  issueKey: 'height' | 'mint' = 'height';
  focusIssue(event: KeyboardEvent, index: number, rail: HTMLElement): void {
    const entries = rail.querySelectorAll<HTMLButtonElement>('.issue-node');
    const moves = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: entries.length - 1 };
    if (!Object.prototype.hasOwnProperty.call(moves, event.key)) { return; }
    event.preventDefault();
    entries[moves[event.key]]?.focus();
  }

  issueHeight: number | null = null;
  mintGroup: number | null = null;
  filter = '';
  order = 'index';
  fullIds = false;

  expandedId: string | null = null;
  linkedLocalId: string | null = null;
  details$: Observable<{
    minted: string | null | undefined;
    supply: string | null | undefined;
    holders: number | null | undefined;
    transactions: number | null | undefined;
  }>;

  readonly page$ = combineLatest([
    this.route.queryParamMap.pipe(
      map(params => {
        const n = params.get('page');
        const id = this.collections ? (params.get('id')?.toLowerCase() ?? null) : null;
        const nft = id ? params.get('nft') : null;
        return { id, nft, pair:params.getAll('pair').join('|'), origin: !!nft && params.get('origin') === '1', page: !id && /^[1-9]\d{0,6}$/.test(n) ? Number(n) : 1 };
      }),
      distinctUntilChanged((a, b) => a.page === b.page && a.id === b.id && a.nft === b.nft && a.pair === b.pair && a.origin === b.origin),
    ),
    merge(this.retry, this.online$.pipe(filter(() => this.retryPageOnReconnect))).pipe(startWith(undefined)),
  ]).pipe(
    switchMap(([{ page, id, nft }]) => {
      this.retryPageOnReconnect = false;
      this.linkedLocalId = nft;
      this.expandedId = null;
      this.clearFilters();
      if (id !== null && !isAssetId(id)) {
        return of({ id, loading: false, result: null, issue: 'invalid' });
      }
      const offset = (page - 1) * this.pageSize;
      const request: Observable<AssetList> = id
        ? this.fetchCollection(id)
        : this.fetchList(this.collections, offset, this.pageSize);
      let opened = false;
      return request.pipe(
        map(data => {
          const result = this.formatList(data, page, offset, !!id);
          if (!id && (this.issueKey === 'height' ? !result.launches.length : !result.firstMints.length)) {
            this.issueKey = result.launches.length ? 'height' : 'mint';
          }
          // Optional counts and confirmation height can arrive later. Do not
          // reopen a collapsed row or restart an NFT lookup when they arrive.
          if (id && !opened) {
            this.toggleDetails(id);
            opened = true;
          }
          return { id, loading: false, result, issue: null };
        }),
        catchError(error => {
          const missing = error instanceof AssetNotIndexed;
          this.retryPageOnReconnect = !missing;
          return of({ id, loading: false, result: null, issue: missing ? 'missing' : 'failure' });
        }),
        startWith({ id, loading: true, result: null, issue: null }),
      );
    }),
  );

  constructor() {
    const seo = inject(SeoService);
    seo.setTitle(this.collections ? $localize`CAT721 collections` : $localize`CAT20 tokens`);
    seo.setDescription(this.collections
      ? $localize`Browse OP_CAT Layer NFT collections, holders, deployments and contracts.`
      : $localize`Browse OP_CAT Layer tokens, token IDs, deployments and mint history.`);
  }

  private fetchList(collections: boolean, offset: number, limit: number): Observable<AssetList> {
    const request: Observable<AssetList> = collections
      ? this.tracker.getCollections(offset, limit)
      : this.tracker.getTokens(offset, limit);
    return request.pipe(
      tap(data => checkCatalogPage(data, collections, offset, limit)),
      request$ => retryTransient(request$, error => error instanceof InvalidCatalogPage), timeout(20000),
    );
  }

  private fetchCollection(id: string): Observable<CollectionListData> {
    // A bookmark should open as soon as the collection itself is verified.
    // Neither the catalogue count nor a deployment lookup is required.
    return combineLatest({
      totals: this.fetchList(true, 0, 0).pipe(catchError(() => of(null)), startWith(null)),
      collection: this.tracker.getCollectionInfo(id).pipe(
        readAsset,
        switchMap(collection => {
          if (catalogId(collection, true) !== id) {
            throw new Error('Unexpected collection ID');
          }
          if (catalogHeight(collection.deployHeight, null) !== null || !scriptHash(collection.deployTxid)) {
            return of(collection);
          }
          return this.api.getTransactionStatus$(collection.deployTxid).pipe(
            retryTransient,
            map(status => ({ ...collection, deployHeight: status?.confirmed ? status.block_height : null })),
            timeout(4500), catchError(() => of(collection)), startWith(collection),
          );
        })
      ),
    }).pipe(map(({ totals, collection }) => ({
      list: [collection],
      total: validCount(totals?.total) && totals.total > 0 ? totals.total : null,
      trackerBlockHeight: totals?.trackerBlockHeight ?? null,
    })));
  }

  private formatList(data: AssetList, page: number, offset: number, single: boolean): AssetPage {
    const tip = catalogHeight(data.trackerBlockHeight, null);
    const assets = data.list.map(item => {
      const id = catalogId(item, this.collections);
      if (!id) { throw new InvalidCatalogPage('Invalid asset ID'); }
      const symbol = typeof item.symbol === 'string' ? item.symbol.trim() : '';
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const height = catalogHeight(item.deployHeight, tip);
      const mint = catalogMint(item.firstMintHeight, height, tip);
      const deployment = scriptHash(item.deployTxid);
      const minter = scriptHash(item.minterScriptHash);
      const contract = scriptHash('collectionId' in item ? item.collectionScriptHash : item.tokenScriptHash);
      return {
        id, deployment, minter, contract,
        searchable: normalizeCatalogText([name, symbol, id, deployment, minter, contract].join(' ')),
        outpoint: id.replace('_', ':'),
        symbol: symbol || '—',
        name: name || $localize`Unnamed asset`,
        height, mint,
        lag: mint !== null && height !== null ? mint - height : null,
        // Avoid fetching missing icons. CAT20 metadata stores the CBOR key "icon" in hex.
        iconId: !this.collections && 'info' in item && typeof item.info === 'string' && item.info.includes('6469636f6e') ? id : null,
        icon: this.collections ? collectionIcon(id) : null,
        hue: 165 + parseInt(id.slice(15, 17), 16) % 115,
      };
    });
    const names = assets.map(asset => asset.name.toLowerCase());
    const duplicates = new Set(names.filter((name, i) => names.indexOf(name) !== i));
    const symbols = assets.map(asset => normalizeCatalogText(asset.symbol));
    const sharedSymbols = new Set(symbols.filter((symbol, i) => symbol !== '—' && symbols.indexOf(symbol) !== i));
    const pages = single ? 1 : Math.ceil(data.total / this.pageSize);
    const first = Math.max(1, Math.min(page - 1, pages - 2));
    return {
      launches: activityNodes(assets, 'height'),
      firstMints: activityNodes(assets, 'mint'),
      groups: [assets.filter(a => a.lag === 0).length, assets.filter(a => a.lag > 0).length, assets.filter(a => a.lag === null).length],
      assets, duplicates, sharedSymbols, tip, page, pages, offset, total: data.total,
      visiblePages: [first, first + 1, first + 2].filter(i => i <= pages),
    };
  }

  sharedSymbol(page: AssetPage, asset: AssetRow): boolean {
    return page.sharedSymbols.has(normalizeCatalogText(asset.symbol));
  }

  visibleAssets(assets: AssetRow[]): AssetRow[] {
    const target = this.targetId;
    const matches = catalogFilter(this.filter);
    const result = assets.filter(asset => (this.issueHeight === null || asset[this.issueKey] === this.issueHeight) &&
      (target ? asset.id === target : matches(asset)) &&
      (this.mintGroup === null || this.mintGroup === (asset.lag === null ? 2 : asset.lag === 0 ? 0 : 1)));
    if (this.order === 'oldest') {return result.sort((a, b) => (a.height ?? Infinity) - (b.height ?? Infinity));}
    if (this.order === 'lag') {return result.sort((a, b) => (b.lag ?? -1) - (a.lag ?? -1));}
    return result;
  }

  readonly retryPanel = new Subject<void>();
  readonly retryStats = new Subject<void>();
  private readonly panelRefresh$ = merge(this.retryPanel, this.online$);
  private readonly statsRefresh$ = merge(this.retryStats, this.online$);
  leaders$: Observable<{ holders: NftHolder[] | null } | null>;
  activity$: Observable<{ txs: string[] | null } | null>;

  loadLeaders(id: string): void {
    this.activity$ = null;
    if (this.leaders$) {
      this.leaders$ = null;
      return;
    }
    const testnet = this.network.isAnyTestnet();
    const request = this.tracker.getCollectionHolders(id, 0, collectionPreviewSize).pipe(
      map(data => collectionLeaders(data, testnet)),
    );
    this.leaders$ = indexField(request, this.panelRefresh$).pipe(
      map(holders => holders === undefined ? null : { holders }),
    );
  }

  loadActivity(id: string): void {
    this.leaders$ = null;
    if (this.activity$) {
      this.activity$ = null;
      return;
    }
    const request = this.tracker.getCollectionTxs(id, 0, collectionPreviewSize).pipe(map(collectionHistory));
    this.activity$ = indexField(request, this.panelRefresh$).pipe(
      map(txs => txs === undefined ? null : { txs }),
    );
  }

  toggleDetails(id: string): void {
    this.leaders$ = null;
    this.activity$ = null;
    this.expandedId = this.expandedId === id ? null : id;
    if (!this.expandedId) {
      return;
    }
    this.loadDetails(id);
  }

  private loadDetails(id: string): void {
    // Keep the inspector mounted while independent counts load or recover.
    this.details$ = combineLatest({
      minted: indexField(this.tracker.getCollectionTotalMintedAmount(id).pipe(
        map(data => nftAmount(data?.amount)),
      ), this.statsRefresh$),
      supply: indexField(this.tracker.getCollectionTotalSupply(id).pipe(
        map(data => nftAmount(data?.totalSupply)),
      ), this.statsRefresh$),
      holders: indexField(this.tracker.getCollectionTotalHolders(id).pipe(
        map(data => validCount(data?.totalHolders) ? data.totalHolders : null),
      ), this.statsRefresh$),
      transactions: indexField(this.tracker.getCollectionTotalTxs(id).pipe(
        map(data => validCount(data?.totalTxs) ? data.totalTxs : null),
      ), this.statsRefresh$),
    });
  }
}
