import { blockTotal, recordCount, userTxCount } from '@app/shared/block-count';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { SharedModule } from '@app/shared/shared.module';
import { parentHeight } from '@app/shared/parent-height';
import { StateService } from '@app/services/state.service';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import type { BlockExtended } from '@interfaces/node-api.interface';
import { OrbitTxComponent } from './orbit-tx.component';
import { knownFee, relativeSize, targetSpans, TargetSpan, windowLink } from './mining-map';

interface MapColumn {
  block: BlockExtended;
  candidate: number | null;
  reversed: boolean;
}
type Metric = 'tx' | 'bytes' | 'fees';

@Component({
  selector: 'app-block-sky',
  standalone: true,
  imports: [CommonModule, SharedModule, RouterModule, OrbitTxComponent],
  templateUrl: './block-sky.component.html',
  styleUrls: ['./block-sky.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockSkyComponent {
  @Input() at: number | null = null;
  @Input() online = false;
  @Input() loading = false;
  @Input() tip?: number;
  @Input() start: number | null = null;
  @Output() leave = new EventEmitter<void>();
  @Output() move = new EventEmitter<number | null>();
  @Output() choose = new EventEmitter<number>();
  columns: MapColumn[] = [];
  spans: TargetSpan[] = [];
  selectedMetric: Metric = 'tx';
  includeSystem = false;
  readonly state = inject(StateService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  constructor() {
    const cd = inject(ChangeDetectorRef);
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const key = params.get('metric');
      this.selectedMetric = key === 'bytes' || key === 'fees' ? key : 'tx';
      this.includeSystem = key === 'records';
      if (this.inside && String(this.inside.height) !== params.get('compare')) {
        this.inside = null;
      }
      cd.markForCheck();
    });
  }
  get viewUrl(): string {
    if (typeof window === 'undefined' || !this.focus) {
      return '';
    }
    return windowLink(
      window.location.origin,
      window.location.pathname,
      this.blocks[0].height,
      this.focus.block.height,
      this.metricKey
    );
  }
  get metricKey(): string | null {
    return this.selectedMetric === 'tx' ? (this.includeSystem ? 'records' : 'regular') : this.selectedMetric;
  }
  get showingRecords(): boolean {
    return this.selectedMetric === 'tx' && this.includeSystem;
  }
  get countLabel(): string {
    return this.showingRecords ? $localize`:@@opcat.records:Records` : $localize`:@@opcat.userTxs:User txs`;
  }
  count(block: BlockExtended): number | null {
    return this.showingRecords ? recordCount(block) : userTxCount(block);
  }
  switchMetric(metric: Metric, includeSystem = false): void {
    this.selectedMetric = metric;
    this.includeSystem = includeSystem;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { metric: this.metricKey },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      preserveFragment: true,
    });
  }
  baseline: BlockExtended | null = null;
  inside: BlockExtended | null = null;
  grouped = false;
  private current: BlockExtended[] = [];
  @Input() set blocks(rows: BlockExtended[]) {
    this.current = rows;
    const heights = rows.map((b) => this.state.isAnyTestnet() ? null : parentHeight(parentCoinbase(b)));
    this.spans = targetSpans(
      heights,
      rows.map((block) => block.height)
    );
    this.columns = rows.map((block, i) => ({
      block,
      candidate: heights[i],
      reversed:
        !!rows[i + 1] &&
        rows[i + 1].height === block.height - 1 &&
        heights[i] !== null &&
        heights[i] === heights[i + 1] &&
        block.timestamp < rows[i + 1].timestamp,
    }));
  }
  get blocks(): BlockExtended[] {
    return this.current;
  }
  get focus(): MapColumn | undefined {
    return this.columns.find((row) => row.block.height === this.start) ?? this.columns[0];
  }
  get missing(): boolean {
    return !this.inside && !this.loading && this.start !== null && this.focus?.block.height !== this.start;
  }
  fee(b: BlockExtended): number | null {
    return knownFee(b.extras?.totalFees);
  }
  get cohort(): { count: number; bytes: number; tx: number | null; fees: number | null } {
    const group = this.columns.filter((c) => this.same(c));
    return {
      count: group.length,
      bytes: group.reduce((total, c) => total + c.block.size, 0),
      tx: blockTotal(group.map(c => c.block), this.showingRecords),
      fees: group.every((c) => this.fee(c.block) !== null)
        ? group.reduce((sum, c) => sum + this.fee(c.block), 0)
        : null,
    };
  }
  get clockAnomaly(): boolean {
    return this.columns.some((c) => this.same(c) && c.reversed);
  }
  get duration(): number | null {
    const group = this.columns.filter((c) => this.same(c));
    if (group.length < 2 || this.splitTarget || this.clockAnomaly) {
      return null;
    }
    return group[0].block.timestamp - group[group.length - 1].block.timestamp;
  }
  get splitTarget(): boolean {
    const height = this.focus?.candidate;
    return (
      height !== null && height !== undefined && this.spans.filter((part) => part.height === height).length > 1
    );
  }
  same(row: MapColumn): boolean {
    return row.candidate !== null && row.candidate === this.focus?.candidate;
  }
  select(row: MapColumn): void {
    this.start = row.block.height;
    if (row.candidate === null) {
      this.grouped = false;
    }
    this.choose.emit(row.block.height);
  }
  toggleCandidate(span: TargetSpan): void {
    const active = this.columns.slice(span.start, span.start + span.width).includes(this.focus);
    if (!active) {
      this.select(this.columns[span.start]);
    }
    this.grouped = !active || !this.grouped;
  }
  measure(b: BlockExtended): number | null {
    const value =
      this.selectedMetric === 'tx'
        ? this.count(b)
        : this.selectedMetric === 'bytes'
          ? b.size
          : this.fee(b);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  get maximum(): number {
    return Math.max(0, ...this.blocks.map((row) => this.measure(row) ?? 0));
  }
  get guide(): number | null {
    const n = this.baseline ? this.measure(this.baseline) : null;
    return n !== null && this.maximum > 0 && n <= this.maximum ? (n / this.maximum) * 100 : null;
  }
  get allZero(): boolean {
    return this.blocks.length > 0 && this.blocks.every((block) => this.measure(block) === 0);
  }
  get unit(): string {
    if (this.showingRecords) { return $localize`:@@opcat.recordUnit:rows`; }
    return this.selectedMetric === 'tx' ? 'tx' : this.selectedMetric === 'bytes' ? 'B' : 'sat';
  }
  share(b: BlockExtended): number {
    return relativeSize(this.measure(b), this.maximum);
  }
  difference(n: number | null, ref: number | null): string {
    if (!Number.isFinite(n) || !Number.isFinite(ref)) {
      return '—';
    }
    return (n > ref ? '+' : '') + (n - ref).toLocaleString('en-US');
  }
  swap(): void {
    const ref = this.baseline;
    if (!ref || !this.focus) {
      return;
    }
    const visible = this.columns.find((c) => c.block.id === ref.id);
    this.baseline = this.focus.block;
    if (visible) {
      this.select(visible);
    } else {
      this.move.emit(ref.height);
    }
  }
  shift(by: number): void {
    this.inside = null;
    const height = (this.at ?? this.blocks[0]?.height) + by;
    this.move.emit(by === 0 || height >= this.tip ? null : Math.max(height, 0));
  }
  follow(): void {
    this.inside = this.blocks[0];
    this.select(this.columns[0]);
  }
  open(row: MapColumn): void {
    this.inside = row.block;
    requestAnimationFrame(() =>
      document.querySelector<HTMLButtonElement>('.back-sky')?.focus({ preventScroll: true })
    );
  }
  back(): void {
    this.inside = null;
    requestAnimationFrame(() =>
      document.querySelector<HTMLButtonElement>('.open-ring')?.focus({ preventScroll: true })
    );
  }
  dismiss(event: Event): void {
    if ((event.target as HTMLElement)?.closest('app-search-form')) {
      return;
    }
    event.stopPropagation();
    if (this.inside) {
      this.back();
    } else {
      this.leave.emit();
    }
  }
  key(event: KeyboardEvent, i: number): void {
    const n = this.columns.length;
    const index = {
      ArrowRight: (i + 1) % n,
      ArrowDown: (i + 1) % n,
      ArrowLeft: (i + n - 1) % n,
      ArrowUp: (i + n - 1) % n,
      Home: 0,
      End: n - 1,
    }[event.key];
    if (!Number.isInteger(index)) {
      return;
    }
    event.preventDefault();
    this.select(this.columns[index]);
    const row = (event.currentTarget as HTMLButtonElement).parentElement;
    row.querySelectorAll<HTMLButtonElement>('.slot')[index]?.focus();
  }
}
