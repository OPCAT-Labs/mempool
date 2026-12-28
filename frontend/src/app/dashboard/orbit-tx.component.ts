import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Input,
  ViewChild,
  inject,
} from '@angular/core';
import { RouterModule } from '@angular/router';
import { SharedModule } from '@app/shared/shared.module';
import { CommonModule } from '@angular/common';
import { ApiService } from '@app/services/api.service';
import type { BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';
import { ReplaySubject, switchMap, startWith, map, catchError, of, timeout, distinctUntilChanged } from 'rxjs';
import { barWidth, columnSummary, transactionShare, validSummary } from './orbit-layout';
import type { ColumnSummary, TxMetric } from './orbit-layout';

@Component({
  selector: 'app-orbit-tx',
  standalone: true,
  imports: [CommonModule, RouterModule, SharedModule],
  templateUrl: './orbit-tx.component.html',
  styleUrls: ['./orbit-tx.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrbitTxComponent {
  private readonly api = inject(ApiService);
  private readonly source = new ReplaySubject<{ b: BlockExtended; attempt: number }>(1);
  private attempt = 0;
  @ViewChild('scroller') private scroller?: ElementRef<HTMLElement>;

  retry(b: BlockExtended): void {
    this.source.next({ b, attempt: ++this.attempt });
  }
  @Input() set block(value: BlockExtended) {
    this.source.next({ b: value, attempt: this.attempt });
  }

  feeState: 'ok' | 'mismatch' | 'unknown' = 'unknown';
  readonly labels = {
    fee: $localize`:@@tx500.fee:Fee`,
    vsize: $localize`:@@tx500.size:Virtual size`,
    value: $localize`:@@tx500.value:Output`,
  };
  readonly chunks = [0, 8, 16, 24, 32, 40, 48, 56];
  readonly limit = 24;
  readonly metrics: TxMetric[] = ['fee', 'vsize', 'value'];
  readonly width = barWidth;
  readonly share = transactionShare;
  shareLabel(value: number, total: number): string {
    const pct = transactionShare(value, total);
    if (pct === 0 && value > 0) {
      return '<0.01%';
    }
    if (pct === 100 && value < total) {
      return '>99.99%';
    }
    return pct + '%';
  }
  stats: Record<TxMetric, ColumnSummary>;
  leader: TxMetric = 'fee';
  index = 0;
  anchor: number | null = null;

  subtotal: number | null = null;
  query = '';
  isolated = false;
  togglePin(txs: TransactionStripped[]): void {
    if (this.isolated) {
      this.filter(txs, '');
    }
    this.anchor = this.anchor === null ? this.index : null;
  }
  filter(txs: TransactionStripped[], query: string, isolated = false): void {
    this.isolated = isolated;
    this.query = query;
    const needle = query.replace(/\s+/g, '').toLowerCase();
    const equality = /^(fee|vsize|value)(=|>=|<=|>|<)(\d+)$/.exec(needle);
    if (equality) {
      const key = equality[1] as TxMetric;
      const n = Number(equality[3]);
      this.order = Number.isSafeInteger(n)
        ? txs
            .map((_, i) => i)
            .filter((i) => {
              const value = txs[i][key];
              switch (equality[2]) {
                case '>':
                  return value > n;
                case '<':
                  return value < n;
                case '>=':
                  return value >= n;
                case '<=':
                  return value <= n;
                default:
                  return value === n;
              }
            })
        : [];
      this.leader = key;
    } else if (needle.startsWith('#')) {
      const positions = needle
        .split(',')
        .map((text) => (/^#[1-9]\d*$/.test(text) ? Number(text.slice(1)) - 1 : -1));
      this.order = positions.every((n) => n >= 0 && n < txs.length)
        ? [...new Set(positions)].sort((a, b) => a - b)
        : [];
    } else {
      const ends = /^([a-f0-9]+)(?:…|\.\.\.)([a-f0-9]+)$/.exec(needle);
      this.order = txs
        .map((_, i) => i)
        .filter((i) => {
          if (!needle) {
            return true;
          }
          const id = txs[i].txid.toLowerCase();
          return ends
            ? ends[1].length + ends[2].length <= 64 && id.startsWith(ends[1]) && id.endsWith(ends[2])
            : id.includes(needle);
        });
    }
    const total = this.order.reduce((sum, i) => sum + txs[i].fee, 0);
    this.subtotal = Number.isSafeInteger(total) ? total : null;
    this.arrange(txs);
    if (this.order.length) {
      this.select(this.order.includes(this.index) ? this.index : this.order[0]);
    }
  }
  readonly sameLabel = $localize`:@@tx500.same:Filter by this value`;
  same(txs: TransactionStripped[], key: TxMetric): void {
    const term = key + '=' + txs[this.index][key];
    this.filter(txs, this.query === term ? '' : term);
  }
  filterKey(e: KeyboardEvent, txs: TransactionStripped[]): void {
    if (e.isComposing) {
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape' && this.query) {
      e.stopPropagation();
      e.preventDefault();
      this.filter(txs, '');
    }
    if (e.key === 'Enter' && this.order.length) {
      e.preventDefault();
      this.select(this.index, true);
    }
  }
  order: number[] = [];
  position = 0;
  sorted: TxMetric | null = null;
  descending = true;
  readonly sortLabel = $localize`:@@tx500.sort:Sort`;
  readonly high = $localize`:@@tx500.down:Descending`;
  readonly low = $localize`:@@tx500.up:Ascending`;

  resetOrder(): void {
    this.sorted = null;
    this.order.sort((a, b) => a - b);
    this.select(this.index);
  }
  sort(txs: TransactionStripped[], key: TxMetric): void {
    this.descending = key === this.sorted ? !this.descending : true;
    this.sorted = key;
    this.leader = key;
    this.arrange(txs);
    this.select(this.index);
  }
  private arrange(txs: TransactionStripped[]): void {
    const key = this.sorted;
    if (key) {
      this.order.sort((a, b) => (txs[a][key] - txs[b][key]) * (this.descending ? -1 : 1) || a - b);
    }
  }
  get offset(): number {
    return Math.floor(this.position / this.limit) * this.limit;
  }
  jump(txs: TransactionStripped[]): void {
    if (!this.order.includes(this.anchor)) {
      this.filter(txs, '');
    }
    this.select(this.anchor);
  }
  get pair(): string {
    return '#' + (Math.min(this.index, this.anchor) + 1) + ',#' + (Math.max(this.index, this.anchor) + 1);
  }
  swap(txs: TransactionStripped[]): void {
    const previous = this.index;
    this.jump(txs);
    this.anchor = previous;
  }
  find(key: TxMetric): void {
    this.leader = key;
    this.select(this.stats[key].first);
  }
  rateChange(a: TransactionStripped, b: TransactionStripped): string {
    const delta = a.fee / a.vsize - b.fee / b.vsize;
    if (delta === 0) {
      return '0';
    }
    if (Math.abs(delta) < 0.000001) {
      return delta > 0 ? '<+0.000001' : '>-0.000001';
    }
    return (delta > 0 ? '+' : '') + delta.toFixed(6);
  }
  change(a: number, b: number): string {
    return (a > b ? '+' : '') + String(a - b);
  }
  select(index: number, focus = false): void {
    if (!this.order.length) {
      return;
    }
    this.position = this.order.indexOf(index);
    this.index = index;
    this.keepVisible(focus);
  }

  @HostListener('window:resize')
  keepVisible(focus = false): void {
    // Only move the internal list, keeping the inspector and page position stable.
    requestAnimationFrame(() => {
      const area = this.scroller?.nativeElement;
      const row = area?.querySelector<HTMLElement>('.chosen');
      if (!row) {
        return;
      }
      const top = area.scrollTop + area.querySelector<HTMLElement>('.columns').offsetHeight;
      if (row.offsetTop < top) {
        area.scrollTop += row.offsetTop - top;
      } else if (row.offsetTop + row.offsetHeight > area.scrollTop + area.clientHeight) {
        area.scrollTop = row.offsetTop + row.offsetHeight - area.clientHeight;
      }
      if (focus) {
        row.focus({ preventScroll: true });
      }
    });
  }
  clearFilter(event: KeyboardEvent, txs: TransactionStripped[], input: HTMLInputElement): void {
    if (event.key !== 'Escape' || !this.query || event.isComposing) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    this.filter(txs, '');
    input.focus({ preventScroll: true });
  }
  navigate(event: KeyboardEvent, txs: TransactionStripped[]): void {
    if (event.altKey || event.metaKey || event.shiftKey || event.ctrlKey || event.isComposing) {
      return;
    }
    if (event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) {
        this.togglePin(txs);
      }
      return;
    }
    const count = this.order.length;
    const next = {
      Home: 0,
      End: count - 1,
      ArrowRight: (this.position + 1) % count,
      ArrowDown: (this.position + 1) % count,
      ArrowLeft: (this.position + count - 1) % count,
      ArrowUp: (this.position + count - 1) % count,
      PageDown: Math.min(this.position + this.limit, count - 1),
      PageUp: Math.max(this.position - this.limit, 0),
    }[event.key];
    if (!Number.isInteger(next)) {
      return;
    }
    event.preventDefault();
    this.select(this.order[next], true);
  }

  // Detail for a rejected summary only. Never display fields from an invalid record.
  private defect(rows: TransactionStripped[]): string {
    const seen = new Map<string, number>();
    const ordinal = (n: number): string => (n === 0 ? '#0' : 'TX ' + n);
    for (let i = 0; i < rows.length; i++) {
      const tx = rows[i];
      if (!validSummary([tx], 1)) {
        let field = 'TXID';
        if (typeof tx?.txid === 'string' && /^[a-f0-9]{64}$/i.test(tx.txid)) {
          if (!Number.isSafeInteger(tx.fee) || tx.fee < 0) {
            field = this.labels.fee;
          } else if (!Number.isSafeInteger(tx.value) || tx.value < 0) {
            field = this.labels.value;
          } else {
            field = this.labels.vsize + ' (vB)';
          }
        }
        return ordinal(i) + ' · ' + field;
      }
      const id = tx.txid.toLowerCase();
      if (seen.has(id)) {
        return ordinal(i) + ' = ' + ordinal(seen.get(id)) + ' · TXID';
      }
      seen.set(id, i);
    }
    return '';
  }
  readonly view$ = this.source.pipe(
    distinctUntilChanged((a, b) => a.b.id === b.b.id && a.attempt === b.attempt),
    switchMap(({ b }) =>
      this.api.getStrippedBlockTransactions$(b.id).pipe(
        timeout(12000),
        map((txs) => {
          this.index = 0;
          this.anchor = null;
          this.leader = 'fee';
          const rows = validSummary(txs, b.tx_count) ? txs.slice(1) : null;
          if (rows) {
            this.query = '';
            this.isolated = false;
            this.order = rows.map((_, i) => i);
            this.position = 0;
            this.sorted = null;
            this.stats = {
              fee: columnSummary(rows, 'fee'),
              vsize: columnSummary(rows, 'vsize'),
              value: columnSummary(rows, 'value'),
            };
            const expected = b.extras?.totalFees;
            this.feeState =
              Number.isSafeInteger(expected) && expected >= 0 && Number.isSafeInteger(this.stats.fee.total)
                ? expected === this.stats.fee.total
                  ? 'ok'
                  : 'mismatch'
                : 'unknown';
          }
          return {
            b,
            rows,
            defect: !rows && Array.isArray(txs) && txs.length === b.tx_count ? this.defect(txs) : null,
            received: Array.isArray(txs) ? txs.length : null,
          };
        }),
        catchError(() => of({ b, rows: null as TransactionStripped[], received: null, defect: null })),
        startWith(null)
      )
    )
  );
}
