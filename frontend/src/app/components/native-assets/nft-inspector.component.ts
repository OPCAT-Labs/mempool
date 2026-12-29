import { indexField, isAssetOwner, isHash, isIndexedHeight, nftAmount, nftSerial } from '@app/shared/asset-index';
import { StateService } from '@app/services/state.service';
import { AssetNotIndexed, readAsset } from '@app/shared/asset-read';
import { NftPairComponent } from './nft-pair.component';
import { NftOriginComponent } from './nft-origin.component';
import { OutputSpendComponent } from './output-spend.component';
import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Input, OnInit, ViewChild, inject } from '@angular/core';
import { ApiService } from '@app/services/api.service';
import { EMPTY, Subject, forkJoin, catchError, fromEvent, map, merge, Observable, of, timeout } from 'rxjs';
import { NftUtxoData, NftInfo, TrackerService } from '@app/services/tracker.service';
import { SharedModule } from '@app/shared/shared.module';
import { enteredSerial, HoldingReview, holdingReview, linkSerial, pastedIds } from './art-serials';
import { mainExplorer, previewPeer, testExplorer } from '@app/shared/explorer-network';
import { networkLink } from '../search-form/network-link';

interface Holding {
  address: string;
  tip: number;
  id: string;
  ids: string[];
}

interface Confirmation {
  confirmed: boolean;
  height: number;
  hash: string;
  time: number;
}

@Component({
  selector: 'app-nft-inspector',
  standalone: true,
  imports: [CommonModule, SharedModule, OutputSpendComponent, NftOriginComponent, NftPairComponent],
  templateUrl: './nft-inspector.component.html',
  styleUrls: ['./nft-inspector.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NftInspectorComponent implements OnInit {
  @Input() initialId: string | null = null;
  @Input({ required: true }) collection: string;
  @Input() contract: string | null;
  @Input() minter: string | null;
  readonly hashMatches = isHash;
  readonly validHeight = isIndexedHeight;
  private readonly network = inject(StateService);
  readonly retryOwner = new Subject<void>();
  private readonly ownerRefresh$ = merge(this.retryOwner, this.network.isBrowser ? fromEvent(window, 'online') : EMPTY);
  invalidSerial = false;
  readonly hex = /^(?:[a-f0-9]{2})+$/i;
  private readonly tracker = inject(TrackerService);
  balance$: Observable<{ address: string; count: string; tip: number } | null>;
  invalid = false;
  locals$: Observable<{ ids: string[]; tip: number; duplicate?: boolean }>;
  limit = 24;
  idQuery = '';

  ngOnInit(): void {
    if (this.initialId !== null) { this.lookup(this.initialId); }
  }

  reverse = false;
  linkIssue: 'collection' | 'network' | 'url' | null = null;
  @ViewChild('choices') private choices?: ElementRef<HTMLElement>;
  private filtered: { list: string[]; query: string; reverse: boolean; result: HoldingReview };
  matchingIds(ids: string[]): HoldingReview {
    if (this.filtered?.list !== ids || this.filtered.query !== this.idQuery || this.filtered.reverse !== this.reverse) {
      this.filtered = { list: ids, query: this.idQuery, reverse: this.reverse, result: holdingReview(ids, this.idQuery, this.reverse) };
    }
    return this.filtered.result;
  }

  editIds(value: string): void {
    if (this.fromOwner) { this.clearRecord(); }
    this.idQuery = value;
    this.limit = 24;
  }

  pasteIds(event: ClipboardEvent, field: HTMLInputElement): void {
    const text = event.clipboardData?.getData('text/plain');
    if (!text || !/[\r\n\t]/.test(text)) { return; }
    event.preventDefault();
    field.setRangeText(pastedIds(text), field.selectionStart, field.selectionEnd, 'end');
    this.editIds(field.value);
  }

  sortIds(ids: string[]): void {
    this.reverse = !this.reverse;
    this.limit = 24;
    if (this.fromOwner) {
      this.fromOwner.ids = this.matchingIds(ids).ids;
      this.neighbours(this.fromOwner);
    }
  }

  selectionIndex = 0;
  private neighbours(source: Holding): void {
    const index = source.ids.indexOf(source.id);
    this.selectionIndex = index + 1;
    this.previous = index > 0 ? source.ids[index - 1] : null;
    this.next = index < 0 ? null : source.ids[index + 1] ?? null;
  }

  backToIds(): void {
    if (!this.fromOwner) { return; }
    this.ownerField.nativeElement.closest('details').open = true;
    this.limit = Math.max(this.limit, Math.ceil(this.selectionIndex / 24) * 24);
    this.changeDetector.detectChanges();
    const button = this.choices?.nativeElement.querySelector<HTMLButtonElement>('.local-choice[aria-pressed=true]');
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'center' });
  }

  aligned(balance: { count: string; tip: number }, index: { ids: string[]; tip: number }): boolean {
    return isIndexedHeight(index.tip) && index.tip === balance.tip && String(index.ids.length) === balance.count;
  }

  exportIds(balance: { address: string; count: string; tip: number }, index: { ids: string[]; tip: number }, filter: HoldingReview): void {
    if (!filter.ids) { return; }
    const same = this.aligned(balance, index);
    const report = {
      network: this.network.isAnyTestnet() ? 'testnet' : 'mainnet', collection: this.collection, address: balance.address,
      confirmed: balance.count, balanceHeight: isIndexedHeight(balance.tip) ? balance.tip : null,
      indexHeight: isIndexedHeight(index.tip) ? index.tip : null, indexedCount: index.ids.length,
      heightsAndCountsAgree: same, selection: this.idQuery.trim() || null,
      order: this.reverse ? 'descending' : 'ascending', requested: filter.requested ?? null,
      listedIds: filter.ids, unlistedRanges: same ? filter.gaps ?? [] : null,
    };
    const a = document.createElement('a');
    a.download = 'CAT721-' + report.network + '-' + this.collection + '-' + (report.indexHeight ?? 'unknown') + '.json';
    a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type:'application/json'}));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  @ViewChild('number') private serialField: ElementRef<HTMLInputElement>;
  @ViewChild('inspector') private inspector: ElementRef<HTMLDetailsElement>;
  selected: string | null = null;
  previous: string | null = null;
  next: string | null = null;

  find(raw: string): void {
    if (/^(?:https?:|\/)/i.test(raw.trim())) {
      this.clearRecord();
      const active = this.network.isAnyTestnet() ? 'testnet' : 'mainnet';
      const current = this.network.isBrowser ? location.origin : undefined;
      const target = networkLink(raw.trim(), active, {
        mainnet: mainExplorer, testnet: testExplorer, current, root: this.network.env.OPCAT_DEFAULT_NETWORK,
        peer: previewPeer(current, this.network.env.OPCAT_PEER_PORT),
      });
      const id = target && linkSerial(target.link, this.collection);
      if (!target || !/^\/collections\/?$/.test(target.path)) { this.linkIssue = 'url'; }
      else if (target.network !== active) { this.linkIssue = 'network'; }
      else if (target.link.searchParams.get('id') !== this.collection) { this.linkIssue = 'collection'; }
      else if (id === null) { this.linkIssue = 'url'; }
      else { raw = id; }
      if (this.linkIssue) { return; }
    }
    const serial = enteredSerial(raw);
    if (serial === null) { this.lookup(raw); return; }
    this.serialField.nativeElement.value = String(serial);
    this.lookup(String(serial));
  }

  confirmChoice(event: KeyboardEvent, address: string, tip: number, ids: string[] | null): void {
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || ids?.length !== 1) { return; }
    event.preventDefault();
    this.choose(ids[0], address, tip, ids);
  }

  choose(id: string, address: string, tip: number, ids: string[]): void {
    if (!id) { return; }
    this.inspector.nativeElement.open = true;
    const field = this.serialField.nativeElement;
    field.value = id;
    this.lookup(id, { address, tip, id, ids });
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: 'center' });
  }

  step(id: string): void {
    if (id === null) { return; }
    this.serialField.nativeElement.value = id;
    this.lookup(id, this.fromOwner && { ...this.fromOwner, id });
  }

  clearRecord(): void {
    this.linkIssue = null;
    this.fromOwner = null;
    this.selected = null;
    this.proof$ = this.state$ = this.result$ = null;
    this.invalidSerial = false;
  }

  refresh(owner: string): void {
    const query = this.idQuery;
    const reverse = this.reverse;
    this.balance(owner);
    this.loadIds(owner);
    this.idQuery = query;
    this.reverse = reverse;
  }

  contractMatches(script: string): boolean {
    return typeof script === 'string' && isHash(this.contract) && this.contract.toLowerCase() === script.toLowerCase();
  }

  holderMatches(address: string): boolean | null {
    const expected = this.fromOwner?.address;
    if (isHash(expected) && isHash(address)) {
      return expected.toLowerCase() === address.toLowerCase();
    }
    const ordinary = /^[13mn2][1-9A-HJ-NP-Za-km-z]{25,34}$/;
    return ordinary.test(expected) && ordinary.test(address) ? expected === address : null;
  }

  validSatoshis(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 0;
  }

  loadIds(owner: string): void {
    this.idQuery = '';
    this.limit = 24;
    if (this.locals$) {
      if (this.fromOwner) { this.clearRecord(); }
      this.locals$ = null;
      return;
    }
    const request = this.tracker.getCollectionNftLocalIdsByOwnerAddress(this.collection, owner).pipe(
      map(data => {
        if (!Array.isArray(data?.localIds)) { return null; }
        const ids = data.localIds.map(nftSerial);
        if (ids.includes(null)) { return null; }
        if (new Set(ids).size !== ids.length) {
          return { ids: null, tip: data.trackerBlockHeight, duplicate: true };
        }
        return { ids: ids.sort((a, b) => Number(a) - Number(b)), tip: data.trackerBlockHeight };
      }),
    );
    this.locals$ = indexField(request, this.ownerRefresh$).pipe(
      map(result => result === null ? { ids: null, tip: null } : result),
    );
  }

  fromOwner: Holding | null = null;

  resetOwner(): void {
    if (this.fromOwner) {
      this.clearRecord();
    }
    this.reverse = false;
    this.filtered = null;
    this.locals$ = null;
    this.balance$ = null;
    this.invalid = false;
  }

  private readonly changeDetector = inject(ChangeDetectorRef);
  @ViewChild('owner') private ownerField: ElementRef<HTMLInputElement>;

  inspectHolder(address: string): void {
    const input = this.ownerField.nativeElement;
    input.closest('details').open = true;
    input.value = address;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'center' });
    this.balance(address);
    this.changeDetector.markForCheck();
  }

  balance(text: string): void {
    this.resetOwner();
    const address = text.trim();
    if (!isAssetOwner(address, this.network.isAnyTestnet())) {
      this.invalid = true;
      return;
    }
    const request = this.tracker.getCollectionBalanceByOwnerAddress(this.collection, address).pipe(
      map(data => {
        const count = nftAmount(data?.confirmed);
        if (data?.collectionId !== this.collection || count === null) { return null; }
        return { address, count, tip: data.trackerBlockHeight };
      }),
    );
    this.balance$ = indexField(request, this.ownerRefresh$).pipe(
      map(result => result === null ? { address, count: null, tip: null } : result),
    );
  }

  private readonly api = inject(ApiService);
  proof$: Observable<Confirmation[]>;

  inspectMint(info: NftInfo, prior?: Confirmation[]): void {
    this.proof$ = this.proof$ && !prior ? null : forkJoin([info.commitTxid, info.mintTxid].map((id, i) =>
      prior?.[i]?.confirmed ? of(prior[i]) : this.api.getTransactionStatus$(id).pipe(
        timeout(10000),
        map(data => {
          if (typeof data?.confirmed !== 'boolean' || (data.confirmed && (!isHash(data.block_hash) ||
              !Number.isSafeInteger(data.block_time) || data.block_time < 0 || data.block_time > 8640000000000 || !isIndexedHeight(data.block_height)))) {
            return null;
          }
          return { confirmed: data.confirmed, hash: data.block_hash, height: data.block_height, time: data.block_time };
        }),
        catchError(() => of(null)),
      )));
  }

  state$: Observable<{ record: NftUtxoData | null; failed: boolean }>;
  result$: Observable<{ info: NftInfo | null; error: boolean }>;

  predatesMint(tip: number, mint: number): boolean {
    return isIndexedHeight(tip) && isIndexedHeight(mint) && tip < mint;
  }

  age(tip: number, mint: number): number | null {
    return isIndexedHeight(tip) && isIndexedHeight(mint) && tip >= mint ? tip - mint : null;
  }

  lookup(text: string, source?: Holding): void {
    this.clearRecord();
    this.fromOwner = source ?? null;
    this.invalidSerial = nftSerial(text) === null;
    if (this.invalidSerial) {
      this.result$ = null;
      return;
    }
    this.selected = text;
    if (source) {
      this.neighbours(source);
    } else {
      this.previous = +text > 0 ? String(+text - 1) : null;
      this.next = +text < Number.MAX_SAFE_INTEGER ? String(+text + 1) : null;
    }
    this.result$ = this.tracker.getNftInfo(this.collection, +text).pipe(
      readAsset,
      map(info => {
        if (info.collectionId !== this.collection || nftSerial(info.localId) !== text ||
            !isHash(info.mintTxid) || !isHash(info.commitTxid) || info.mintTxid.toLowerCase() === info.commitTxid.toLowerCase()) {
          throw new Error('Unexpected NFT record');
        }
        this.loadOutput(text);
        return { info, error: false };
      }),
      catchError(error => of({ info: null, error: !(error instanceof AssetNotIndexed) })),
    );
  }

  loadOutput(localId: string): void {
    const id = String(localId);
    this.state$ = this.tracker.getNftUtxo(this.collection, +id).pipe(
      readAsset,
      map(record => {
        const output = record.utxo;
        if (output === null) { return { record: null, failed: false }; }
        if (!output || nftSerial(output.state?.localId) !== id || !isHash(output.txId) ||
            !Number.isSafeInteger(output.outputIndex) || output.outputIndex < 0 || output.outputIndex > 0xffffffff ||
            typeof output.state.address !== 'string' || !output.state.address || !isHash(output.script) ||
            (output.data !== null && output.data !== undefined && typeof output.data !== 'string')) {
          throw new Error('Unexpected NFT output');
        }
        return { record, failed: false };
      }),
      catchError(error => of({ record: null, failed: !(error instanceof AssetNotIndexed) })),
    );
  }
}
