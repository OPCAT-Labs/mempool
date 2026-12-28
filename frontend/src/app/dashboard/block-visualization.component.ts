import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges } from '@angular/core';
import { RouterModule } from '@angular/router';
import { SharedModule } from '@app/shared/shared.module';
import type { BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';
import { BlockCutComponent } from './block-cut.component';
import { TxCityComponent } from './tx-city.component';

type Mode = 'split' | 'city' | 'map';

@Component({
  selector: 'app-block-visualization',
  standalone: true,
  imports: [CommonModule, RouterModule, SharedModule, BlockCutComponent, TxCityComponent],
  templateUrl: './block-visualization.component.html',
  styleUrls: ['./block-visualization.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockVisualizationComponent implements OnChanges {
  @Input({ required: true }) block: BlockExtended;
  @Input({ required: true }) rows: TransactionStripped[];
  @Input() slot: number | null = null;
  @Input() hasMap = false;
  @Output() locate = new EventEmitter<string>();
  @Output() mapChange = new EventEmitter<boolean>();

  mode: Mode = 'split';
  active = 0;
  pinned: number | null = null;
  needle = '';
  matches: number[] = [];
  bytes = 0;
  fees = 0;
  largest = 0;
  readonly keys = ['vsize', 'fee', 'value'] as const;

  ngOnChanges(changes: SimpleChanges): void {
    const newBlock = changes.block && changes.block.previousValue?.id !== this.block.id;
    if (changes.rows) {
      this.bytes = this.fees = this.largest = 0;
      for (const [i, tx] of this.rows.entries()) {
        this.bytes += tx.vsize;
        this.fees += tx.fee;
        if (tx.vsize > this.rows[this.largest].vsize) { this.largest = i; }
      }
    }
    if (newBlock || changes.slot || changes.rows?.firstChange) {
      this.mode = 'split';
      this.pinned = null;
      this.find('');
      // The share URL numbers regular transactions from 1, after the coinbase.
      this.active = this.slot === null ? this.largest : this.slot - 1;
    }
    if (!this.hasMap && this.mode === 'map') { this.mode = 'split'; }
  }

  switchMode(mode: Mode): void {
    if (mode === this.mode) { return; }
    const wasMap = this.mode === 'map';
    this.mode = mode;
    if (wasMap || mode === 'map') { this.mapChange.emit(mode === 'map'); }
  }

  share(value: number, total: number): string {
    if (!total) { return '—'; }
    const percent = value * 100 / total;
    if (value > 0 && percent < .1) { return '<0.1%'; }
    if (value < total && percent > 99.9) { return '>99.9%'; }
    return percent.toFixed(1) + '%';
  }

  delta(key: typeof this.keys[number]): number | null {
    const base = this.rows[this.pinned]?.[key];
    const value = this.rows[this.active]?.[key];
    return Number.isFinite(base) && Number.isFinite(value) ? value - base : null;
  }

  find(value: string): void {
    this.needle = value.trim().toLowerCase();
    this.matches = [];
    if (!this.needle) { return; }
    this.rows.forEach((tx, i) => {
      if (tx.txid.toLowerCase().includes(this.needle)) { this.matches.push(i); }
    });
    if (this.matches.length) { this.active = this.matches[0]; }
  }

  cycle(direction: number): void {
    const count = this.matches.length;
    if (!count) { return; }
    const i = this.matches.indexOf(this.active);
    this.active = this.matches[i < 0 ? 0 : (i + direction + count) % count];
  }
}
