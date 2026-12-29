import { Location } from '@angular/common';
import { saveCsv } from './save-csv';
import { Subscription, take, timeout } from 'rxjs';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { DataTarget, dataBand, nftMarker } from './block-data';
import { ChangeDetectionStrategy, Component, Input, OnChanges, AfterViewInit, ElementRef, ChangeDetectorRef, OnDestroy } from '@angular/core';
import type { Transaction } from '@interfaces/electrs.interface';
import type { TransactionStripped } from '@interfaces/node-api.interface';
import { inspectBytes, byteFields, ByteField } from '../transaction/byte-tape';

interface Payload {
  marked: boolean;
  pos: number;
  id: string;
  bytes: number;
  locks: number;
  tx: Transaction;
}

@Component({
  selector: 'app-block-data',
  templateUrl: './block-data.component.html',
  styleUrl: './block-data.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockDataComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input() target: DataTarget | null;
  constructor(readonly location: Location, private host: ElementRef<HTMLElement>, private api: ElectrsApiService, private cd: ChangeDetectorRef) {}
  private request?: Subscription;
  retryAt: number | null = null;
  unreadable = false;
  loading = false;
  get previous(): number {
    return this.rows.length ? Math.floor(this.rows[0].pos / this.limit) * this.limit - this.limit : -1;
  }
  get end(): number {
    return this.rows.length ? this.rows[this.rows.length - 1].pos + 1 : this.offset;
  }
  ngOnDestroy(): void { this.request?.unsubscribe(); }
  load(start: number): void {
    if (this.loading || (start !== this.end && start !== this.previous) || start >= this.order.length || start < 0) { return; }
    this.retryAt = start;
    this.unreadable = false;
    this.loading = true;
    this.failed = false;
    this.request = this.api.getBlockTransactions$(this.hash, start).pipe(take(1), timeout(15000)).subscribe({
      next: txs => {
        this.loading = false;
        this.accept(start, txs);
        this.cd.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.unreadable = true;
        this.failed = true;
        this.cd.markForCheck();
      }
    });
  }
  ngAfterViewInit(): void {
    if (this.target) {
      requestAnimationFrame(() => this.host.nativeElement.querySelector('.payload-missing, .payload-chosen, .payload-error')?.scrollIntoView({block:'center'}));
    }
  }
  @Input() seed: Transaction[];
  @Input() order: TransactionStripped[];
  @Input() height: number;
  @Input() hash: string;
  @Input() offset: number;
  @Input() limit: number;
  chosen: Payload | null = null;
  band = -1;
  matches: Payload[] = [];
  filtered = 0;
  bands = ['0 B', '1–255 B', '256–511 B', '≥512 B'].map((label, index) => ({ label, index, count: 0 }));
  move(event: KeyboardEvent, row: Payload): void {
    if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) { return; }
    const index = this.matches.indexOf(row);
    const last = this.matches.length - 1;
    const i = event.key === 'ArrowRight' ? Math.min(index + 1, last) :
      event.key === 'ArrowLeft' ? Math.max(index - 1, 0) :
      event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
    if (i < 0) { return; }
    event.preventDefault();
    event.stopPropagation();
    const next = this.matches[i];
    this.select(next);
    this.host.nativeElement.querySelector<HTMLButtonElement>('[data-payload="' + next.pos + '"]')?.focus();
  }
  exportRows(): void {
    saveCsv('block-' + this.height + '-data.csv', [
      ['block_hash','height','regular_txs','loaded_start','loaded_end','band','position','txid','size_B','data_B','scriptPubKey_B'],
      ...this.matches.map(row => [this.hash, this.height, this.order.length - 1, this.rows[0].pos, this.end - 1,
        this.bands[this.band]?.label ?? 'all', row.pos, row.id, row.tx.size, row.bytes, row.locks]),
    ]);
  }
  marked: Payload[] = [];
  markerCount = 0;
  nextMarked(): void {
    const next = this.marked.find(row => row.pos > this.chosen?.pos) || this.marked[0];
    if (next) { this.select(next, 0); }
  }
  largest(): void {
    const first = this.matches.reduce((peak, row) => row.bytes > peak.bytes ? row : peak, this.matches[0]);
    if (first) { this.select(first); }
  }
  filterBy(index: number, choose = true): void {
    this.band = index;
    this.matches = index === -1 ? this.rows : this.rows.filter(row => dataBand(row.bytes) === index);
    this.marked = this.matches.filter(row => row.marked);
    this.filtered = this.matches.reduce((sum, row) => sum + row.bytes, 0);
    if (choose && !this.matches.includes(this.chosen)) { this.select(this.matches[0]); }
  }
  peak = 1;
  selectedPart?: ByteField;
  preview = '';
  missing = false;
  point?: number;
  parts: ByteField[] = [];
  scripts = new Map<number, ByteField>();
  pointTo(event: MouseEvent, index: number): void {
    if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) { return; }
    event.preventDefault();
    this.select(this.chosen, index);
  }
  select(row: Payload, output?: number): void {
    const fields = row ? byteFields(row.tx) : [];
    this.scripts = new Map(fields.filter(f => f.part === 'output').map(f => [f.index, f]));
    this.parts = fields.filter(f => f.part === 'data');
    this.point = output ?? (row?.pos === this.target?.pos ? this.target?.output : undefined);
    this.missing = this.point !== undefined && !this.parts.some(item => item.index === this.point);
    this.selectedPart = this.parts.find(item => item.index === this.point);
    const hex = this.selectedPart?.hex;
    this.preview = hex?.length ? hex.slice(0, 32).match(/../g).join(' ') + (hex.length > 32 ? ' …' : '') : '';
    this.chosen = row;
  }
  rows: Payload[] = [];
  bytes = 0;
  locks = 0;
  total = 0;
  failed = false;
  ngOnChanges(): void {
    this.request?.unsubscribe();
    this.loading = false;
    this.unreadable = false;
    this.retryAt = null;
    this.chosen = null;
    this.missing = false;
    this.band = -1;
    this.rows = [];
    this.marked = [];
    this.markerCount = 0;
    this.matches = [];
    this.bytes = this.locks = this.total = 0;
    if (!this.order.every(row => typeof row?.txid === 'string' && /^[a-f0-9]{64}$/i.test(row.txid)) ||
        new Set(this.order.map(row => row.txid.toLowerCase())).size !== this.order.length) {
      this.failed = true;
      return;
    }
    this.accept(this.offset, this.seed);
  }

  private accept(start: number, txs: Transaction[]): void {
    this.failed = true;
    if (!Array.isArray(txs) || txs.length !== Math.min(this.limit, this.order.length - start)) { return; }
    const batch: Payload[] = [];
    for (const [i, tx] of txs.entries()) {
      const pos = start + i;
      if (!tx || !/^[a-f0-9]{64}$/i.test(tx.txid) || tx.txid !== this.order[pos]?.txid ||
          tx.status?.confirmed !== true || tx.status.block_hash !== this.hash || tx.status.block_height !== this.height ||
          !Array.isArray(tx.vin) || !tx.vin.length || !tx.vin.every(v => v?.is_coinbase === (pos === 0))) { return; }
      if (!pos) { continue; }
      const info = inspectBytes(tx);
      if (!info || info.size !== tx.size) { return; }
      batch.push({ pos, tx, marked: nftMarker(tx.vout[0]?.data), id: tx.txid, bytes: info.data, locks: info.output });
    }
    this.failed = false;
    this.rows = [...this.rows, ...batch].sort((a,b) => a.pos - b.pos);
    for (const band of this.bands) { band.count = this.rows.filter(row => dataBand(row.bytes) === band.index).length; }
    this.markerCount += batch.filter(row => row.marked).length;
    this.filterBy(this.band, false);
    this.peak = this.rows.reduce((max, r) => Math.max(max, r.bytes), 1);
    if (!this.chosen && this.target?.invalid) {
      this.missing = true;
    } else if (!this.chosen) {
      this.select(this.rows.find(row => row.pos === this.target?.pos) ?? this.rows[0]);
    }
    this.locks = this.rows.reduce((sum, row) => sum + row.locks, 0);
    this.total = this.rows.reduce((sum, row) => sum + row.tx.size, 0);
    this.bytes = this.rows.reduce((sum, row) => sum + row.bytes, 0);
  }
}
