import { Component, ChangeDetectionStrategy, Input, Output, EventEmitter, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BlockReplayComponent } from './block-replay.component';
import { StateService } from '@app/services/state.service';
import { splitDay, Cell, periodFee, extremePeriod, heightPosition, dayCsv } from './day-grid';
import type { FeeSample } from './explorer-stats';

@Component({
  selector: 'app-day-grid',
  standalone: true,
  imports: [CommonModule, BlockReplayComponent],
  templateUrl: './day-grid.component.html',
  styleUrls: ['./day-grid.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DayGridComponent {
  @Output() visit = new EventEmitter<number>();
  hasFees = false;
  showFees = false;
  feePeak = 1;
  peakReading = 0;
  detail = false;
  replay = false;
  periodOnly = false;
  dayPeak = 0;
  timeline: FeeSample[] = [];
  cursor = 0;
  private readonly state = inject(StateService);
  exact(value: number): boolean { return Number.isSafeInteger(value) && value >= 0; }
  get canInspect(): boolean { return this.cells[this.active]?.samples.some(row => this.exact(row.avgHeight)); }
  local = false;
  expanded = false;
  query = '';
  missing = false;
  incomplete = false;
  periods = 0;
  covered = 0;
  readonly samplesLabel = $localize`:@@polish27.day.samples:samples`;
  get zone(): string | undefined { return this.local ? undefined : 'UTC'; }
  get unit(): string { return this.incomplete ? this.samplesLabel : this.countLabel; }

  locate(): void {
    const found = heightPosition(this.cells, this.query);
    this.missing = !found;
    if (!found) { return; }
    this.choose(found[0]);
    this.cursor = found[1];
    this.detail = true;
    this.replay = false;
  }

  download(full: boolean): void {
    const test = this.state.isAnyTestnet();
    const group = full ? this.cells : [this.cells[this.active]];
    if (!group.some(cell => cell.samples.length)) { return; }
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(new Blob([dayCsv(group, test)], { type: 'text/csv;charset=utf-8' }));
    anchor.download = ['opcat', test ? 'testnet' : 'mainnet', full ? '24h' : '15min', group[group.length - 1].end].join('-') + '.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }

  adjacent(direction: number): number {
    for (let i = this.active + direction; i >= 0 && i < this.cells.length; i += direction) {
      if (this.cells[i].samples.length) { return i; }
    }
    return -1;
  }

  choose(index: number): void {
    if (!this.cells[index]) { return; }
    this.missing = false;
    this.active = index;
    this.cursor = 0;
  }
  scale(cell: Cell): number {
    return Math.max(1, ...cell.samples.map((s) => s.avgFees ?? 0));
  }
  active = 95;
  base: Cell | null = null;
  changeInFees(cell: Cell): number | null {
    const from = this.base ? this.total(this.base) : null;
    const to = this.total(cell);
    return from === null || to === null ? null : to - from;
  }
  readonly countLabel = $localize`:@@wave.sky.blocks:blocks`;
  move(event: KeyboardEvent, area: HTMLElement, current: number): void {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) { return; }
    const rows = getComputedStyle(area).gridTemplateRows.split(' ').length;
    const offsets = {
      ArrowLeft: -rows,
      ArrowRight: rows,
      ArrowUp: -1,
      ArrowDown: 1,
      PageUp: Math.max(0, current - 4) - current,
      PageDown: Math.min(95, current + 4) - current,
      Home: -current,
      End: 95 - current,
    };
    if (!Object.prototype.hasOwnProperty.call(offsets, event.key)) {
      return;
    }
    event.preventDefault();
    this.choose(Math.min(95, Math.max(0, current + offsets[event.key as keyof typeof offsets])));
    area.querySelectorAll('button')[this.active].focus();
  }
  findPeak(low = false): void {
    this.choose(extremePeriod(this.cells, this.showFees, low));
  }
  total(cell: Cell): number | null {
    return this.sums.get(cell) ?? null;
  }
  private sums = new Map<Cell, number | null>();
  private previous: FeeSample[] | null = null;
  cells: Cell[] = [];
  max = 1;
  @Input() set samples(rows: FeeSample[]) {
    if (this.previous === rows) { return; }
    this.previous = rows;
    const pin = this.base?.end;
    const focused = this.cells[this.active]?.samples[this.cursor]?.avgHeight;
    const follow = this.active === 95 && !this.detail && !this.replay && !this.base;
    const readings = rows.map(row => periodFee([row]) === null ? { ...row, avgFees: null } : row);
    this.cells = splitDay(readings);
    this.sums = new Map(this.cells.map(c => [c, periodFee(c.samples)]));
    this.timeline = this.cells.flatMap((cell) => cell.samples).sort((a, b) => a.avgHeight - b.avgHeight);
    this.incomplete = this.timeline.some((r, i) => !this.exact(r.avgHeight) || r.avgHeight !== this.timeline[0].avgHeight + i);
    this.periods = this.cells.filter(c => c.samples.length).length;
    this.covered = this.timeline.filter(r => r.avgFees !== null).length;
    this.hasFees = this.covered > 0;
    if (!this.hasFees) { this.showFees = false; }
    if (this.incomplete) { this.replay = false; }
    this.base = this.cells.find(c => c.end === pin && c.samples.length > 0) ?? null;
    const match = !follow && this.exact(focused) ? heightPosition(this.cells, String(focused)) : null;
    this.active = match?.[0] ?? 95;
    this.cursor = match?.[1] ?? 0;
    this.missing = false;
    this.dayPeak = this.timeline.reduce((peak, row) => Math.max(peak, row.avgFees || 0), 0);
    this.peakReading = Math.max(0, ...this.cells.map((c) => this.total(c) ?? 0));
    this.feePeak = Math.max(1, this.peakReading);
    this.max = Math.max(1, ...this.cells.map((c) => c.samples.length));
  }
}
