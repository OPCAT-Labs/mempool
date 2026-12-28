import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Input, NgZone, OnChanges, OnDestroy, ViewChild,
} from '@angular/core';
import type { echarts } from '@app/graphs/echarts';
import { download } from '@app/shared/graphs.utils';
import { preservePageWheel } from './graph-series';
import { BlockSamples } from './block-samples';

@Component({
  selector: 'app-block-probe',
  templateUrl: './block-probe.component.html',
  styleUrls: ['./block-probe.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockProbeComponent implements OnChanges, OnDestroy {
  @Input({required: true}) series: BlockSamples;
  @Input() chart: echarts.ECharts;
  @Input() period: string;
  @Input() network: string;
  @ViewChild('guide', {static: true}) guide: ElementRef<HTMLElement>;
  expanded = false;
  height = '';
  missing = false;
  private bound?: echarts.ECharts;
  private frame = 0;

  constructor(private zone: NgZone, private cd: ChangeDetectorRef, private host: ElementRef<HTMLElement>) {}

  ngOnChanges(): void {
    if (this.bound === this.chart) { return; }
    this.detach();
    if (!this.chart || this.chart.isDisposed()) { return; }
    this.bound = this.chart;
    this.zone.runOutsideAngular(() => {
      this.chart.getDom().addEventListener('wheel', preservePageWheel, {capture: true, passive: true});
      this.chart.getZr().on('click', this.pick);
      this.chart.on('finished', this.draw);
    });
  }

  private detach(): void {
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }
    if (this.bound && !this.bound.isDisposed()) {
      this.bound.getDom().removeEventListener('wheel', preservePageWheel, true);
      this.bound.getZr().off('click', this.pick);
      this.bound.off('finished', this.draw);
    }
    this.bound = undefined;
  }
  ngOnDestroy(): void { this.detach(); }

  private readonly pick = (event: {offsetX: number; offsetY: number}): void => {
    const xy = [event.offsetX, event.offsetY];
    if (!this.chart.containPixel({gridIndex: 0}, xy)) { return; }
    const t = this.chart.convertFromPixel({xAxisIndex: 0}, xy[0]);
    if (typeof t !== 'number' || !Number.isFinite(t)) { return; }
    this.zone.run(() => {
      this.expanded = true;
      this.go(this.series.nearest(t / 1000), true);
      this.cd.markForCheck();
    });
  };

  // Keep the selection out of the SVG download and reposition after resize
  // and zoom. A sample outside the visible zoom must not mark another point.
  private readonly draw = (): void => {
    if (this.frame || !this.expanded || !this.chart) { return; }
    this.zone.runOutsideAngular(() => {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        const line = this.guide.nativeElement;
        line.hidden = true;
        if (!this.expanded || !this.series.point || this.chart?.isDisposed()) { return; }
        const x = this.chart.convertToPixel({xAxisIndex: 0}, this.series.point.time * 1000);
        if (typeof x !== 'number' || !Number.isFinite(x) ||
            !this.chart.containPixel({gridIndex: 0}, [x, this.chart.getHeight() / 2])) { return; }
        const svg = this.chart.getDom().querySelector('svg')?.getBoundingClientRect();
        if (!svg) { return; }
        const host = this.host.nativeElement.getBoundingClientRect();
        line.style.left = svg.left - host.left + x + 'px';
        line.style.top = svg.top - host.top + 42 + 'px';
        line.style.height = Math.max(0, svg.height - 132) + 'px';
        line.hidden = false;
      });
    });
  };

  private clearHover(): void {
    if (this.chart && !this.chart.isDisposed()) {
      this.chart.dispatchAction({type: 'updateAxisPointer', currTrigger: 'leave'});
      this.chart.dispatchAction({type: 'hideTip'});
    }
  }

  toggle(): void {
    this.clearHover();
    this.expanded = !this.expanded;
    if (this.expanded) { this.draw(); }
    else { this.guide.nativeElement.hidden = true; }
  }

  go(index: number, tapped = false): void {
    if (!Number.isInteger(index) || index < 0 || index > this.series.last) { return; }
    if (!tapped) { this.clearHover(); }
    this.height = '';
    this.missing = false;
    this.series.index = index;
    this.draw();
  }

  find(): void {
    const index = this.series.byHeight(this.height);
    if (index < 0) { this.missing = true; return; }
    this.go(index);
  }

  clock(): void {
    this.series.utc = !this.series.utc;
    if (this.chart && !this.chart.isDisposed()) {
      this.clearHover();
      this.chart.setOption({useUTC: this.series.utc});
    }
  }

  save(): void {
    const csv = this.series.csv();
    const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
    const span = this.series.rows[this.series.start].time + '-' + this.series.rows[this.series.end].time;
    download(url, ['block', this.series.kind, this.network || 'mainnet', this.period, span].join('-') + '.csv');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
