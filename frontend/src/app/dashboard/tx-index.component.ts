import { blockTotal } from '@app/shared/block-count';
import { saveCsv } from '@app/components/block/save-csv';
import { ActivatedRoute } from '@angular/router';
import { readEntries } from './tx-index';
import { ApiService } from '@app/services/api.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { from, catchError, map, mergeMap, of, timeout } from 'rxjs';
import {
  Component,
  inject,
  DestroyRef,
  ChangeDetectorRef,
  OnInit,
  Input,
  Output,
  EventEmitter,
  ChangeDetectionStrategy,
} from '@angular/core';
import { StateService } from '@app/services/state.service';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { parentHeight } from '@app/shared/parent-height';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@app/shared/shared.module';
import { BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';

@Component({
  selector: 'app-tx-index',
  standalone: true,
  imports: [CommonModule, SharedModule],
  templateUrl: './tx-index.component.html',
  styleUrls: ['./tx-index.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TxIndexComponent implements OnInit {
  readonly state = inject(StateService);
  private readonly api = inject(ApiService);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly destroy = inject(DestroyRef);
  readonly data = new Map<string, TransactionStripped[] | null>();
  get ready(): number {
    return this.blocks.filter((b) => Array.isArray(this.data.get(b.id))).length;
  }
  get loaded(): number {
    return this.blocks.reduce((s, b) => s + (this.data.get(b.id)?.length ?? 0), 0);
  }
  readonly limit = 24;
  readonly pages = new Map<string, number>();
  start(id: string): number {
    return this.pages.get(id) ?? 0;
  }
  flip(id: string, step: number): void {
    this.pages.set(id, this.start(id) + step * this.limit);
    if (this.selection?.block.id === id) {
      this.selection = null;
    }
  }
  readonly bands = ['low', 'mid', 'high'];
  band = this.bands.indexOf(inject(ActivatedRoute).snapshot.queryParamMap.get('band'));
  readonly hits = new Map<string, { item: TransactionStripped; position: number }[]>();
  query = '';
  get invalid(): boolean {
    return !!this.query && !/^[a-f0-9]{1,64}$/.test(this.query);
  }
  find(value: string): void {
    this.pages.clear();
    this.query = value.trim().toLowerCase();
    this.selection = null;
    this.rebuild();
  }
  matchCount = 0;
  matchFees = 0;
  filterBand(next: number): void {
    this.pages.clear();
    this.band = this.band === next ? -1 : next;
    this.selection = null;
    this.rebuild();
  }
  top: { block: BlockExtended; item: TransactionStripped; position: number; index: number } | null = null;
  showTop(): void {
    if (!this.top || !this.canSave) {
      return;
    }
    const { block, item, position, index } = this.top;
    this.pages.set(block.id, Math.floor(index / this.limit) * this.limit);
    this.pickEntry(block, item, position);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('.ix-fee[aria-pressed=true]')?.focus({ preventScroll: true })
    );
  }
  private rebuild(): void {
    this.top = null;
    this.matchCount = 0;
    this.matchFees = 0;
    const valid = !this.invalid;
    for (const [id, items] of this.data) {
      this.hits.set(
        id,
        (items ?? [])
          .map((item, i) => ({ item, position: i + 1 }))
          .filter(
            ({ item }) =>
              valid &&
              item.txid.toLowerCase().includes(this.query) &&
              (this.band < 0 || (item.fee < 2 ? 0 : item.fee < 5 ? 1 : 2) === this.band)
          )
      );
      const found = this.hits.get(id);
      const block = this.blocks.find((b) => b.id === id);
      found.forEach(({ item, position }, index) => {
        if (
          !this.top ||
          item.fee > this.top.item.fee ||
          (item.fee === this.top.item.fee && block.height > this.top.block.height)
        ) {
          this.top = { block, item, position, index };
        }
      });
      this.matchCount += found.length;
      this.matchFees += found.reduce((n, h) => n + h.item.fee, 0);
    }
  }
  readonly conflicts = new Map<string, number>();
  selection: { block: BlockExtended; item: TransactionStripped; position: number } | null = null;
  dismiss(): void {
    document.querySelector<HTMLElement>('.ix-fee[aria-pressed=true]')?.focus({ preventScroll: true });
    this.selection = null;
  }
  move(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.selection = null;
      return;
    }
    const current = event.currentTarget as HTMLButtonElement;
    const strip = current.parentElement;
    const cells = Array.from(strip.querySelectorAll<HTMLButtonElement>('.ix-fee'));
    const index = cells.indexOf(current);
    const dir = getComputedStyle(strip).direction === 'rtl' ? -1 : 1;
    const targets = { Home: 0, End: cells.length - 1, ArrowRight: index + dir, ArrowLeft: index - dir };
    if (!Object.prototype.hasOwnProperty.call(targets, event.key)) {
      return;
    }
    event.preventDefault();
    cells[targets[event.key as keyof typeof targets]]?.focus();
  }
  pickEntry(block: BlockExtended, item: TransactionStripped, position: number): void {
    this.selection = { block, item, position };
    requestAnimationFrame(() =>
      document.querySelector('.ix-receipt')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    );
  }
  ngOnInit(): void {
    this.load(this.blocks);
  }
  load(rows: BlockExtended[]): void {
    from(rows)
      .pipe(
        mergeMap(
          (block) =>
            this.api.getStrippedBlockTransactions$(block.id).pipe(
              timeout(12000),
              map((txs) => ({ block, items: readEntries(txs, block.tx_count) })),
              catchError(() => of({ block, items: null }))
            ),
          2
        ),
        takeUntilDestroyed(this.destroy)
      )
      .subscribe(({ block, items }) => {
        this.data.set(block.id, items);
        if (items && this.fees([block]) !== null) {
          const sum = items.reduce((n, tx) => n + tx.fee, 0);
          if (sum !== block.extras.totalFees) {
            this.conflicts.set(block.id, sum);
          }
        }
        this.rebuild();
        this.cd.markForCheck();
      });
  }
  @Input() blocks: BlockExtended[] = [];
  groups: { height: number | null; rows: BlockExtended[] }[] = [];
  ngOnChanges(): void {
    this.groups = [];
    for (const block of this.blocks) {
      const height = this.state.isAnyTestnet() ? null : parentHeight(parentCoinbase(block));
      const last = this.groups[this.groups.length - 1];
      const previous = last?.rows[last.rows.length - 1];
      if (
        height !== null &&
        height === last?.height &&
        previous.height === block.height + 1 &&
        previous.previousblockhash === block.id
      ) {
        last.rows.push(block);
      } else {
        this.groups.push({ height, rows: [block] });
      }
    }
  }
  get peak(): number {
    return Math.max(1, ...this.blocks.map((b) => this.count([b]) ?? 0));
  }
  jump(block: BlockExtended): void {
    const el = document.getElementById('ix-' + block.id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  count(rows: BlockExtended[]): number | null {
    return blockTotal(rows);
  }
  fees(rows: BlockExtended[]): number | null {
    return rows.every((b) => Number.isSafeInteger(b.extras?.totalFees) && b.extras.totalFees >= 0)
      ? rows.reduce((s, b) => s + b.extras.totalFees, 0)
      : null;
  }
  get canSave(): boolean {
    return (
      this.ready === this.blocks.length &&
      this.fees(this.blocks) !== null &&
      !this.conflicts.size &&
      this.matchCount > 0
    );
  }
  download(): void {
    if (!this.canSave) {
      return;
    }
    const testnet = this.state.isAnyTestnet();
    const rows: (string | number | null)[][] = [
      ['height', 'block_hash', ...(testnet ? [] : ['btc_candidate']), 'position', 'txid', 'fee_sat', 'vsize_vB'],
    ];
    for (const group of this.groups) {
      for (const b of group.rows) {
        for (const { position, item } of this.hits.get(b.id)) {
          rows.push([
            b.height,
            b.id,
            ...(testnet ? [] : [group.height]),
            position,
            item.txid,
            item.fee,
            item.vsize > 0 ? item.vsize : null,
          ]);
        }
      }
    }
    saveCsv(
      (testnet ? 'opcat-testnet-txs-' : 'opcat-txs-') + this.blocks[0].height + '-' + this.blocks[this.blocks.length - 1].height + '.csv',
      rows
    );
  }
  @Output() leave = new EventEmitter<void>();
}
