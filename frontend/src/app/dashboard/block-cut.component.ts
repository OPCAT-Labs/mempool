import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, Output, SimpleChanges, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import type { TransactionStripped } from '@interfaces/node-api.interface';

@Component({
  selector: 'app-block-cut',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './block-cut.component.html',
  styleUrls: ['./block-cut.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockCutComponent implements OnChanges {
  @Input({ required: true }) rows: TransactionStripped[];
  @Input({ required: true }) bytes: number;
  @Input({ required: true }) fees: number;
  @Input({ required: true }) largest: number;
  @Input({ required: true }) active: number;
  @Input() pinned: number | null = null;
  @Input() needle = '';
  @Output() pick = new EventEmitter<number>();

  uniform = false;
  ceiling = 1;
  limit = typeof window !== 'undefined' && window.innerWidth < 760 ? 5 : 12;
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.rows || changes.bytes || changes.fees) {
      this.uniform = this.rows.length > 1 && this.rows.every(tx => tx.fee === this.rows[0].fee);
      this.ceiling = this.rows.reduce((peak, tx) => Math.max(peak, tx.vsize / this.bytes, tx.fee / (this.fees || 1)), 0) || 1;
    }
  }

  @HostListener('window:resize')
  resize(): void { this.limit = window.innerWidth < 760 ? 5 : 12; }
  get start(): number { return Math.floor(this.active / this.limit) * this.limit; }
  get visible(): TransactionStripped[] { return this.rows.slice(this.start, this.start + this.limit); }

  move(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) { return; }
    switch (event.key) {
      case 'ArrowLeft': this.pick.emit(Math.max(0, this.active - 1)); break;
      case 'ArrowRight': this.pick.emit(Math.min(this.rows.length - 1, this.active + 1)); break;
      case 'Home': this.pick.emit(0); break;
      case 'End': this.pick.emit(this.rows.length - 1); break;
      default: return;
    }
    event.preventDefault();
    requestAnimationFrame(() => this.host.nativeElement.querySelector<HTMLButtonElement>('.cut-slot[aria-pressed=true]')?.focus());
  }
}
