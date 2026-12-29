import { selectTracked, trackingTotal, TrackingFilter } from './tracking-view';
import { StateService } from '@app/services/state.service';
import { validAmount } from './transaction-page';
import { Probe, nodeReading } from './inclusion';
import { cityWindow } from './city-window';
import { saveCsv } from '@app/components/block/save-csv';
import { ApiService } from '@app/services/api.service';
import { ChangeDetectorRef, inject, HostListener, OnChanges, DestroyRef } from '@angular/core';
import { catchError, of, timeout, from, mergeMap, map, Subscription, tap, EMPTY, finalize, Observable } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { readEntries } from './tx-index';
import { ChangeDetectionStrategy, Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@app/shared/shared.module';
import { BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';

@Component({
  selector: 'app-inclusion',
  standalone: true,
  imports: [CommonModule, SharedModule],
  templateUrl: './inclusion.component.html',
  styleUrls: ['./inclusion.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InclusionComponent implements OnChanges {
  private readonly api = inject(ApiService);
  private readonly cd = inject(ChangeDetectorRef);
  latest: BlockExtended[] = [];
  @Input() set blocks(value: BlockExtended[]) {
    const window = cityWindow(value, value?.[0]?.height);
    this.latest = new Set(window.map((b) => b.id.toLowerCase())).size === window.length ? window : [];
  }
  positions = new Map<string, number>();
  found = new Map<string, BlockExtended>();
  private readonly destroy = inject(DestroyRef);
  @Output() reflectBlock = new EventEmitter<string | null>();
  activeId: string | null = null;
  private readonly state = inject(StateService);
  readonly matchedLabel = $localize`:@@polish16.home.matched:Matched`;
  readonly unreadLabel = $localize`:@@land700.missing:Not checked`;
  readonly valid = validAmount;
  readonly total = trackingTotal;
  mode: TrackingFilter = 'all';
  query = '';
  checking = false;
  get visible(): TransactionStripped[] {
    return selectTracked(this.source, this.found, this.mode, this.activeId, this.query);
  }
  get missing(): BlockExtended[] {
    return this.latest.filter(b => this.summaries.get(b.id) === null);
  }
  retryMissing(): void {
    const pending = this.missing;
    for (const b of pending) { this.summaries.delete(b.id); }
    this.read(pending);
  }
  filterBy(mode: TrackingFilter): void {
    this.mode = mode;
    if (this.activeId) { this.activate(this.activeId); }
  }
  resetView(): void {
    this.query = '';
    this.filterBy('all');
  }
  get candidates(): TransactionStripped[] {
    return this.visible.filter(row => this.canCheck(row.txid));
  }
  private canCheck(id: string): boolean {
    return !this.found.has(id.toLowerCase()) && !this.conflicts.has(id.toLowerCase()) &&
      this.probes.get(id) !== 'loading';
  }
  activate(id: string): void {
    if (this.activeId !== id) { this.mode = 'all'; this.query = ''; }
    this.activeId = this.activeId === id ? null : id;
    this.reflectBlock.emit(this.activeId);
  }
  hits(b: BlockExtended): number {
    return this.source.filter((tx) => this.found.get(tx.txid.toLowerCase())?.id === b.id).length;
  }
  get complete(): number {
    return this.latest.filter((b) => !!this.summaries.get(b.id)).length;
  }
  summaries = new Map<string, TransactionStripped[] | null>();
  firstIds = new Set<string>();
  reported = new Map<string, { height: number; hash: string }>();
  checkedAt = new Map<string, number>();
  probes = new Map<string, Probe>();
  checkStatus(id: string): void {
    if (this.checking || !this.canCheck(id)) { return; }
    this.requests.add(this.probe(id).subscribe());
  }
  checkVisible(): void {
    if (this.checking || !this.candidates.length) { return; }
    this.checking = true;
    this.requests.add(from(this.candidates).pipe(
      mergeMap(row => this.canCheck(row.txid) ? this.probe(row.txid) : EMPTY, 2),
      takeUntilDestroyed(this.destroy),
      finalize(() => { this.checking = false; this.cd.markForCheck(); })
    ).subscribe());
  }
  private probe(id: string): Observable<unknown> {
    this.checkedAt.delete(id);
    this.reported.delete(id);
    this.probes.set(id, 'loading');
    return this.api.getTransactionStatus$(id).pipe(
      timeout(9000),
      catchError(() => of(null)),
      takeUntilDestroyed(this.destroy),
      tap(value => {
        if (this.found.has(id.toLowerCase()) || this.conflicts.has(id.toLowerCase())) {
          this.probes.delete(id);
          return;
        }
        this.checkedAt.set(id, Date.now());
        const status = nodeReading(value, this.latest, hash => !!this.summaries.get(hash));
        this.probes.set(id, status);
        if (status === 'reported') {
          this.reported.set(id, { height: value.block_height, hash: value.block_hash.toLowerCase() });
        }
        this.cd.markForCheck();
      })
    );
  }
  private requests = new Subscription();
  private previous: BlockExtended[] = [];
  displaced: number | null = null;
  ngOnChanges(): void {
    // Repeated snapshots of the same chain must not cancel an explicit node check.
    if (
      this.latest.length === this.previous.length &&
      this.latest.every((block, i) => {
        const prev = this.previous[i];
        return prev.id === block.id && prev.height === block.height && prev.tx_count === block.tx_count;
      })
    ) {
      return;
    }
    const replaced = this.previous.find((old) =>
      this.latest.some((b) => b.height === old.height && b.id !== old.id)
    );
    if (replaced) {
      this.displaced = replaced.height;
    }
    this.previous = this.latest.slice();
    if (!this.firstIds.size) {
      this.firstIds = new Set(this.latest.map((b) => b.id));
    }
    this.checkedAt.clear();
    this.reported.clear();
    this.probes.clear();
    this.requests.unsubscribe();
    this.requests = new Subscription();
    for (const id of this.summaries.keys()) {
      if (!this.latest.some((b) => b.id === id)) {
        this.summaries.delete(id);
      }
    }
    if (this.activeId && !this.latest.some((b) => b.id === this.activeId)) {
      this.activeId = null;
      queueMicrotask(() => this.reflectBlock.emit(null));
    }
    this.reconcile();
    this.read(this.latest.filter((b) => !this.summaries.has(b.id)));
  }
  retryBlock(b: BlockExtended): void {
    if (this.summaries.get(b.id) !== null) {
      return;
    }
    this.summaries.delete(b.id);
    this.read([b]);
  }
  private read(blocks: BlockExtended[]): void {
    this.requests.add(
      from(blocks)
        .pipe(
          mergeMap(
            (b) =>
              this.api.getStrippedBlockTransactions$(b.id).pipe(
                timeout(9000),
                map((rows) => readEntries(rows, b.tx_count)),
                catchError(() => of(null)),
                map((entries) => ({ b, entries }))
              ),
            2
          ),
          takeUntilDestroyed(this.destroy)
        )
        .subscribe(({ b, entries }) => {
          this.summaries.set(b.id, entries);
          this.reconcile();
          this.cd.markForCheck();
        })
    );
  }
  conflicts = new Set<string>();
  reconcile(): void {
    this.conflicts.clear();
    const wanted = new Set(this.source.map((x) => x.txid.toLowerCase()));
    this.found.clear();
    this.positions.clear();
    for (const b of this.latest) {
      this.summaries.get(b.id)?.forEach((tx, i) => {
        const id = tx.txid.toLowerCase();
        if (!wanted.has(id)) {
          return;
        }
        if (this.found.has(id) || this.conflicts.has(id)) {
          this.conflicts.add(id);
          this.found.delete(id);
          this.positions.delete(id);
          return;
        }
        this.found.set(id, b);
        this.positions.set(id, i + 1);
      });
    }
    for (const {txid} of this.source) {
      if (this.found.has(txid.toLowerCase()) || this.conflicts.has(txid.toLowerCase())) {
        this.probes.delete(txid);
        this.reported.delete(txid);
        this.checkedAt.delete(txid);
      }
    }
    if (this.activeId && ![...this.found.values()].some(b => b.id === this.activeId)) {
      this.activeId = null;
      queueMicrotask(() => this.reflectBlock.emit(null));
    }
  }
  @Input() source: TransactionStripped[] = [];
  save(): void {
    if (!this.latest.length || !this.visible.length) {
      return;
    }
    const network = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
    const suffix = this.visible.length < this.source.length ? '-filtered' : '';
    saveCsv('opcat-sample-' + network + '-' + this.latest[0].height + suffix + '.csv', [
      [
        'row',
        'txid',
        'fee_sat',
        'tip',
        'tip_hash',
        'blocks_checked',
        'window_size',
        'match',
        'block_height',
        'block_hash',
        'position',
        'node_result',
        'node_height',
        'node_block',
        'node_read_utc', 'network', 'size_bytes', 'confirmations_at_tip',
      ],
      ...this.visible.map(t => {
        const id = t.txid.toLowerCase(),
          b = this.found.get(id);
        const at = this.checkedAt.get(t.txid),
          node = this.reported.get(t.txid);
        return [
          this.source.indexOf(t) + 1,
          t.txid,
          validAmount(t.fee),
          this.latest[0].height,
          this.latest[0].id,
          this.complete,
          this.latest.length,
          this.conflicts.has(id)
            ? 'conflict'
            : b
              ? this.firstIds.has(b.id)
                ? 'initial'
                : 'later'
              : this.complete === this.latest.length
                ? 'not_in_window'
                : 'incomplete',
          b?.height,
          b?.id,
          this.positions.get(id),
          this.probes.get(t.txid),
          node?.height,
          node?.hash,
          at ? new Date(at).toISOString() : null,
          network,
          validAmount(t.vsize, 1),
          b ? this.latest[0].height - b.height + 1 : null,
        ];
      }),
    ]);
  }
  @HostListener('keydown.escape', ['$event'])
  close(event: KeyboardEvent): void {
    event.stopPropagation();
    if (this.query || this.mode !== 'all' || this.activeId) {
      event.preventDefault();
      this.resetView();
      return;
    }
    this.leave.emit();
  }
  @Output() leave = new EventEmitter<void>();
}
