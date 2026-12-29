import {
  AfterViewInit, Component, ChangeDetectionStrategy, ChangeDetectorRef, ElementRef, EventEmitter,
  HostListener, inject, Input, OnChanges, OnDestroy, Output, SimpleChanges,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { StateService } from '@app/services/state.service';
import { feeKnown, intervalReadings, replayCsv, replayExtremes, replayNext, replayRange, replayStart } from './replay-range';
import type { FeeSample } from './explorer-stats';

@Component({
  selector: 'app-block-replay',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './block-replay.component.html',
  styleUrls: ['./block-replay.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockReplayComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Output() visit = new EventEmitter<number>();
  @Input() fullPeak = 0;
  @Input() rows: FeeSample[] = [];
  @Input() end: number;
  @Input() local = false;
  @Input() timeline: FeeSample[] = [];
  @Input() feesAvailable = true;
  private seconds = new Map<number, number>();
  private longest = 0;
  intervals = false;
  readonly unavailable = $localize`:@@polish37.replay.noInterval:Interval unavailable`;
  private readonly state = inject(StateService);
  private readonly change = inject(ChangeDetectorRef);
  private readonly host = inject(ElementRef<HTMLElement>);
  private clock: ReturnType<typeof setInterval> | null = null;
  private observer?: ResizeObserver;
  private columns = 7;
  readonly known = feeKnown;
  readonly rates = [.5, 1, 2, 4];
  readonly unknown = $localize`:@@polish37.replay.missing:Fee unavailable`;
  locked = false;
  peakIndex = -1;
  lowIndex = -1;
  speed = 1;
  reverse = false;
  loop: [number, number] | null = null;
  mark: number | null = null;
  span: ReturnType<typeof replayRange> = null;
  coverage = 0;
  index = 0;
  start = 0;
  window: FeeSample[] = [];
  peak = 1;
  delta: number | null = null;

  ngAfterViewInit(): void {
    if (typeof ResizeObserver === 'undefined') { return; }
    this.observer = new ResizeObserver(([entry]) => {
      if (!entry?.contentRect.width) { return; }
      const next = Math.max(4, Math.min(17, Math.floor((entry.contentRect.width - 28) / 39)));
      if (next === this.columns) { return; }
      this.columns = next;
      this.render();
      this.change.markForCheck();
    });
    this.observer.observe(this.host.nativeElement);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.timeline) {
      this.seconds = intervalReadings(this.timeline);
      this.longest = 0;
      for (const n of this.seconds.values()) { this.longest = Math.max(this.longest, n); }
    }
    if (!this.feesAvailable) { this.intervals = true; }
    if (!(changes.rows || changes.end)) {
      this.render();
      return;
    }
    const old: FeeSample[] = changes.rows?.previousValue;
    const here = old?.[this.index]?.avgHeight;
    const anchor = this.mark !== null ? old?.[this.mark]?.avgHeight : undefined;
    this.stop();
    this.loop = null;
    this.findExtremes();
    const keep = !changes.end && here !== undefined ? this.rows.findIndex(r => r.avgHeight === here) : -1;
    const pinned = keep >= 0 && anchor !== undefined ? this.rows.findIndex(r => r.avgHeight === anchor) : -1;
    this.mark = pinned >= 0 ? pinned : null;
    this.seek(keep >= 0 ? keep : this.rows.findIndex(row => row.avgHeight === this.end));
  }

  get playing(): boolean { return this.clock !== null; }
  get zone(): string | undefined { return this.local ? undefined : 'UTC'; }

  @HostListener('document:visibilitychange')
  onVisibility(): void {
    if (document.hidden) { this.stop(); }
  }

  stop(): void {
    if (this.clock !== null) {
      clearInterval(this.clock);
      this.clock = null;
    }
  }
  ngOnDestroy(): void {
    this.stop();
    this.observer?.disconnect();
  }

  retime(speed: number): void {
    if (this.speed === speed) { return; }
    this.speed = speed;
    if (this.playing) { this.stop(); this.run(); }
  }

  toggle(): void {
    if (this.playing) { this.stop(); return; }
    if (this.rows.length < 2) { return; }
    if (!this.loop && this.index === (this.reverse ? 0 : this.rows.length - 1)) {
      this.seek(this.reverse ? this.rows.length - 1 : 0);
    }
    this.run();
  }

  private run(): void {
    this.clock = setInterval(() => {
      const [lo, hi] = this.loop ?? [0, this.rows.length - 1];
      this.seek(replayNext(this.index, lo, hi, this.reverse));
      if (!this.loop && this.index === (this.reverse ? lo : hi)) { this.stop(); }
      this.change.markForCheck();
    }, 700 / this.speed);
  }

  select(index: number): void {
    this.stop();
    if (this.loop && (index < this.loop[0] || index > this.loop[1])) { this.loop = null; }
    this.seek(index);
  }

  private seek(index: number): void {
    this.index = Math.max(0, Math.min(this.rows.length - 1, index));
    const prev = this.rows[this.index - 1];
    const item = this.rows[this.index];
    this.delta = feeKnown(prev) && feeKnown(item) && item.avgHeight === prev.avgHeight + 1 ? item.avgFees - prev.avgFees : null;
    if (!this.loop) { this.updateRange(); }
    this.render();
  }

  value(row: FeeSample): number | null {
    if (this.intervals) { return this.seconds.get(row.avgHeight) ?? null; }
    return feeKnown(row) ? row.avgFees : null;
  }

  get unit(): string { return this.intervals ? 's' : 'sat'; }
  get absent(): string { return this.intervals ? this.unavailable : this.unknown; }
  setMetric(intervals: boolean): void {
    this.intervals = intervals;
    this.findExtremes();
    this.render();
  }

  private findExtremes(): void {
    [this.lowIndex, this.peakIndex] = replayExtremes(this.rows, this.intervals ? this.seconds : null);
  }

  private render(): void {
    this.start = replayStart(this.rows.length, this.index, this.columns);
    this.window = this.rows.slice(this.start, this.start + this.columns);
    this.peak = this.locked ? (this.intervals ? this.longest : this.fullPeak) : Math.max(0, ...this.window.map(r => this.value(r) ?? 0));
  }

  scale(): void {
    this.locked = !this.locked;
    this.render();
  }

  pin(): void {
    this.stop();
    this.loop = null;
    this.mark = this.mark === null ? this.index : null;
    this.updateRange();
  }

  toggleLoop(): void {
    if (!this.span || this.span.count < 2) { return; }
    this.stop();
    if (this.loop) {
      this.loop = null;
      this.updateRange();
    } else {
      this.loop = [Math.min(this.index, this.mark), Math.max(this.index, this.mark)];
      this.seek(this.loop[this.reverse ? 1 : 0]);
      this.run();
    }
  }

  private updateRange(): void {
    this.span = this.mark === null ? null : replayRange(this.rows, this.mark, this.index);
    this.coverage = this.span ? this.rows.slice(Math.min(this.mark, this.index), Math.max(this.mark, this.index) + 1)
      .filter(feeKnown).length : 0;
  }

  walk(event: KeyboardEvent, area: HTMLElement): void {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) { return; }
    const moves = { ArrowLeft: -1, ArrowRight: 1, PageUp: -this.columns, PageDown: this.columns,
      Home: -this.index, End: this.rows.length };
    if (!Object.prototype.hasOwnProperty.call(moves, event.key)) { return; }
    event.preventDefault();
    this.select(this.index + moves[event.key as keyof typeof moves]);
    this.change.detectChanges();
    area.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
  }

  size(row: FeeSample): number {
    const value = this.value(row);
    if (value === null) { return 14; }
    if (value === 0) { return 5; }
    return 12 + Math.round(90 * Math.min(1, value / (this.peak || 1)));
  }

  exportSpan(): void {
    if (!this.span) { return; }
    this.stop();
    const test = this.state.isAnyTestnet();
    const [lo, hi] = this.loop ?? [this.mark, this.index];
    const csv = replayCsv(this.rows, lo, hi, test);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = ['opcat', test ? 'testnet' : 'mainnet', 'blocks', this.span.start, this.span.end].join('-') + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}
