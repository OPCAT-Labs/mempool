import { Output, EventEmitter, ChangeDetectionStrategy, Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import type { TransactionStripped } from '@interfaces/node-api.interface';
@Component({
  selector: 'app-tx-city',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './tx-city.component.html',
  styleUrls: ['./tx-city.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TxCityComponent implements OnChanges {
  @Input({ required: true }) rows: TransactionStripped[];
  @Input({ required: true }) active: number;
  @Input() pinned: number | null = null;
  @Input() needle = '';
  @Output() pick = new EventEmitter<number>();
  start = 0;
  lots: TransactionStripped[] = [];
  cols = 1;
  flat = false;
  get bounds(): string {
    return this.flat
      ? '-2 -2 ' + (this.cols * 56 + 4) + ' ' + (Math.ceil(this.lots.length / this.cols) * 56 + 4)
      : -this.cols * 49 - 8 + ' -157 ' + (this.cols * 98 + 16) + ' ' + (this.cols * 46 + 150);
  }
  peak = 1;
  metric: 'vsize' | 'fee' | 'value' = 'vsize';
  measure(key: typeof this.metric): void {
    this.metric = key;
    this.peak = this.rows.reduce((max, t) => (Number.isFinite(t[key]) ? Math.max(max, t[key]) : max), 0);
  }
  readonly floors = Array.from({ length: 12 }, (_, i) => i * 8 + 6);
  ngOnChanges(changes: SimpleChanges): void {
    if (changes.rows) { this.measure(this.metric); }
    const start = Math.floor(this.active / 36) * 36;
    if (changes.rows || this.start !== start) {
      this.start = start;
      this.lots = this.rows.slice(start, start + 36);
      this.cols = Math.max(1, Math.ceil(Math.sqrt(this.lots.length)));
    }
  }
  summit(): void {
    const index = this.rows.findIndex((t) => t[this.metric] === this.peak);
    if (index >= 0) { this.pick.emit(index); }
  }
  walk(event: KeyboardEvent, i: number, plot: Element): void {
    const moves = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      ArrowUp: i - this.cols,
      ArrowDown: i + this.cols,
      Home: 0,
      End: this.lots.length - 1,
      Enter: i,
      ' ': i,
    };
    if (!Object.prototype.hasOwnProperty.call(moves, event.key)) {
      return;
    }
    event.preventDefault();
    const next = Math.max(0, Math.min(this.lots.length - 1, moves[event.key as keyof typeof moves]));
    this.pick.emit(this.start + next);
    plot.querySelectorAll<SVGGElement>('.lot')[next]?.focus({ preventScroll: true });
  }
  at(i: number): string {
    const x = i % this.cols,
      y = Math.floor(i / this.cols);
    if (this.flat) {
      return 'translate(' + x * 56 + ' ' + y * 56 + ')';
    }
    return 'translate(' + (x - y) * 49 + ' ' + (x + y) * 23 + ')';
  }
  roof(tx: TransactionStripped): number {
    return 16 + Math.round((88 * (tx[this.metric] || 0)) / (this.peak || 1));
  }
}
