import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges } from '@angular/core';
import { formatTokenAmount } from '@app/shared/token-amount';
import type { TokenHolder, TokenInfo } from '@app/services/tracker.service';
import { compareHolders, HolderBaseline, HolderChange } from './holder-watch';

@Component({
  selector: 'app-holder-watch',
  templateUrl: './holder-watch.component.html',
  styleUrls: ['./holder-watch.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HolderWatchComponent implements OnChanges {
  @Input() token: TokenInfo;
  @Input() height: number;
  @Input() rows: TokenHolder[];
  @Input() total: number;
  @Input() selected: TokenHolder[];
  @Input() baseline: HolderBaseline | null;
  @Input() busy = false;
  @Input() stale = false;
  @Input() error = false;
  @Input() raw = false;
  @Output() baselineChange = new EventEmitter<HolderBaseline | null>();
  @Output() reload = new EventEmitter<boolean>();
  @Output() inspect = new EventEmitter<string>();
  @Output() save = new EventEmitter<object>();

  result: ReturnType<typeof compareHolders>;
  mode: 'all' | 'changed' | 'moved' | 'unseen' = 'all';
  page = 0;
  items: HolderChange[] = [];
  visible: HolderChange[] = [];
  readonly limit = 5;

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes.baseline && !changes.rows && !changes.height) { return; }
    if (changes.baseline) { this.mode = 'all'; }
    this.result = this.baseline ? compareHolders(this.baseline, this.rows, this.height) : null;
    this.view(this.mode);
  }

  get canPin(): boolean {
    return !!this.selected.length && Number.isSafeInteger(this.height) && this.height >= 0;
  }

  pin(): void {
    if (!this.canPin) { return; }
    this.baselineChange.emit({ height: this.height, rows: this.selected.map(row => ({ ...row })) });
  }

  view(mode: typeof this.mode, page = 0): void {
    this.mode = mode;
    const rows = this.result?.rows ?? [];
    this.items = rows.filter(item => {
      switch (mode) {
        case 'changed': return item.status === 'up' || item.status === 'down';
        case 'moved': return item.to !== null && item.from !== item.to;
        case 'unseen': return item.status === 'unseen';
        default: return true;
      }
    });
    this.page = page;
    this.visible = this.items.slice(page * this.limit, (page + 1) * this.limit);
  }

  amount(value: string, sign = false): string {
    if (value === null) { return '—'; }
    const digits = value.replace(/^-/, '');
    const prefix = value.startsWith('-') ? '−' : sign && value !== '0' ? '+' : '';
    return prefix + (this.raw ? digits : formatTokenAmount(digits, this.token.decimals));
  }

  exportChanges(): void {
    if (!this.result?.advanced) { return; }
    this.save.emit({
      fromHeight: this.baseline.height, toHeight: this.height,
      loaded: this.rows.length, total: this.total, tracked: this.baseline.rows.length,
      matched: this.result.matched, changed: this.result.changed, moved: this.result.moved,
      netMatchedRaw: this.result.net, rows: this.result.rows,
    });
  }
}
