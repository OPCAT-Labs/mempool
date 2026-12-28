import { SampleGuide } from '../graphs/sample-guide';
import { preservePageWheel, rangeCaption } from '../graphs/graph-series';
import { SimpleChanges, ViewChild, ElementRef, Component, OnInit, Input, Inject, LOCALE_ID, ChangeDetectionStrategy, OnChanges } from '@angular/core';
import { VbytesPipe } from '@app/shared/pipes/bytes-pipe/vbytes.pipe';
import { feeBands } from '@app/shared/mempool-series';
import { AmountShortenerPipe } from '@app/shared/pipes/amount-shortener.pipe';
import { formatNumber } from '@angular/common';
import { OptimizedMempoolStats } from '@interfaces/node-api.interface';
import { StateService } from '@app/services/state.service';
import { StorageService } from '@app/services/storage.service';
import { echarts, EChartsOption, LineSeriesOption } from '@app/graphs/echarts';
import { feeLevels, chartColors } from '@app/app.constants';
import { download, formatterXAxis } from '@app/shared/graphs.utils';

@Component({
  selector: 'app-mempool-graph',
  templateUrl: './mempool-graph.component.html',
  styles: [`
    .loadingGraphs {
      position: absolute;
      top: 50%;
      left: calc(50% - 16px);
      z-index: 99;
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MempoolGraphComponent implements OnInit, OnChanges {
  private readonly guide = new SampleGuide();
  @ViewChild('marker', { static: true }) marker: ElementRef<HTMLElement>;
  @Input() utc = false;
  @Input() set markerAt(value: number | null) { this.guide.time = value; }
  @Input() data: OptimizedMempoolStats[];
  @Input() feeLimitIndex = 0;
  @Input() maxFeeIndex = 0;
  @Input() hideCount: boolean = true;
  @Input() height: number | string = 200;
  @Input() top: number | string = 20;
  @Input() right: number | string = 10;
  @Input() left: number | string = 75;
  @Input() template: ('widget' | 'advanced') = 'widget';
  @Input() showZoom = true;
  @Input() windowPreferenceOverride: string;
  @Input() isLoading: boolean;

  mempoolVsizeFeesOptions: EChartsOption;
  mempoolVsizeFeesInitOptions = {
    renderer: 'svg',
  };
  windowPreference: string;
  @Input() inverted: boolean;
  chartInstance: echarts.ECharts;
  isWidget: boolean = false;
  showCount: boolean = false;

  constructor(
    private vbytesPipe: VbytesPipe,
    private amountShortenerPipe: AmountShortenerPipe,
    public stateService: StateService,
    private storageService: StorageService,
    @Inject(LOCALE_ID) private locale: string,
  ) { }

  ngOnInit(): void {
    this.inverted ??= this.storageService.getValue('inverted-graph') === 'true';
    this.isWidget = this.template === 'widget';
    this.showCount = !this.isWidget && !this.hideCount;
  }

  ngOnChanges(changes: SimpleChanges): void {
    // A cursor update must not reset the zoom or discard the current touch tooltip.
    if (changes.markerAt && Object.keys(changes).length === 1) { return; }
    if (!this.data) {
      return;
    }
    this.isWidget = this.template === 'widget';
    this.showCount = !this.isWidget && !this.hideCount;
    this.windowPreference = (this.windowPreferenceOverride ? this.windowPreferenceOverride : this.storageService.getValue('graphWindowPreference')) || '2h';
    this.mountFeeChart();
  }

  onChartReady(chart: echarts.ECharts): void {
    this.chartInstance = chart;
    if (this.template === 'advanced') {
      this.guide.attach(chart, this.marker.nativeElement);
      chart.getDom().addEventListener('wheel', preservePageWheel, { capture: true, passive: true });
    }
  }

  private bandName(index: number): string {
    if (this.maxFeeIndex === 0) { return $localize`:@@charts.poolSize:Mempool size`; }
    const divisor = this.stateService.isLiquid() ? 10 : 1;
    if (index === 0) { return '< ' + feeLevels[1] / divisor; }
    const low = feeLevels[index] / divisor;
    return index === this.maxFeeIndex ? low + '+' : low + '–' + feeLevels[index + 1] / divisor;
  }

  private size(value: number): string {
    return this.vbytesPipe.transform(value, 2, 'B', undefined, true);
  }

  private mountFeeChart(): void {
    const rows = this.data.slice().reverse();
    const bands = feeBands(rows, this.maxFeeIndex);
    const seriesGraph: LineSeriesOption[] = [];
    const single = this.maxFeeIndex === 0;
    for (let index = this.feeLimitIndex; index <= this.maxFeeIndex; index++) {
      const color = single ? '#64d6ff' : chartColors[index];
      seriesGraph.push({
        name: this.bandName(index),
        type: 'line',
        stack: 'fees',
        showSymbol: rows.length === 1,
        symbol: 'circle',
        itemStyle: { color },
        lineStyle: { width: single ? 1.7 : 0, color },
        areaStyle: {
          color: single ? new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(94,210,255,.65)' },
            { offset: 1, color: 'rgba(63,122,241,.12)' },
          ]) : color,
          opacity: 1,
        },
        data: bands[index],
      });
    }
    if (this.inverted) { seriesGraph.reverse(); }
    if (this.showCount) {
      seriesGraph.push({
        name: 'count',
        type: 'line',
        yAxisIndex: 1,
        lineStyle: { width: 1.6, color: '#fff' },
        itemStyle: { color: '#fff' },
        showSymbol: rows.length === 1,
        symbol: 'circle',
        // Keep zero samples, otherwise the line bridges empty periods.
        data: rows.map(row => [row.added * 1000, row.count]),
      });
    }

    this.mempoolVsizeFeesOptions = {
      // SVG export reads the rendered background, not getDataURL's canvas option.
      backgroundColor: !this.isWidget ? '#101b2f' : undefined,
      series: seriesGraph,
      tooltip: {
        show: !this.isWidget || !this.isMobile(),
        trigger: 'axis',
        confine: true,
        backgroundColor: '#0b172b',
        borderColor: '#31496c',
        textStyle: { color: '#ebf4ff', fontSize: 12 },
        axisPointer: { type: 'line' },
        formatter: (params): string => {
          if (!Array.isArray(params) || !params.length) { return ''; }
          const sample = rows[params[0].dataIndex];
          if (!sample) { return ''; }
          const time = this.utc ? new Date(sample.added * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
            : formatterXAxis(this.locale, this.windowPreference, sample.added * 1000);
          const total = sample.vsizes.slice(this.feeLimitIndex).reduce((sum, size) => sum + size, 0);
          let text = time + '<br><b>' + this.size(total) + '</b>';
          if (this.showCount) {
            const countLabel = this.feeLimitIndex ? $localize`:@@polish.charts.allCount:All transactions` : $localize`:@@charts.count:Transaction count`;
            const average = Number.isInteger(sample.count) ? '' : ' · ' + $localize`:@@polish16.chart.avg:Interval average`;
            text += '<br>' + countLabel + average + ' &nbsp; ' + formatNumber(sample.count, this.locale, '1.0-2');
          }
          if (!single && total > 0) {
            text += '<br>' + $localize`:@@charts.feeTiers:Fee rate` + ' · sat/B';
            const fees = params.filter(item => item.seriesName !== 'count' && item.value[1] > 0);
            const lines = [];
            for (const item of this.inverted ? fees : fees.reverse()) {
              const bytes = item.value[1];
              lines.push('<br>' + item.marker + ' ' + item.seriesName + ' &nbsp; ' + this.size(bytes) +
                ' · ' + formatNumber(100 * bytes / total, this.locale, '1.0-2') + '%');
            }
            text += lines.join('');
          }
          return text;
        }
      },
      dataZoom: (this.isWidget && this.isMobile()) ? null : [{
        type: 'inside',
        realtime: true,
        zoomLock: (this.isWidget) ? true : false,
        zoomOnMouseWheel: this.template === 'advanced' ? 'shift' : false,
        moveOnMouseMove: (this.isWidget) ? true : false,
        maxSpan: 100,
        minSpan: 10,
      }, {
        showDetail: false,
        show: (this.template === 'advanced' && this.showZoom) ? true : false,
        type: 'slider',
        brushSelect: false,
        realtime: true,
        bottom: 0,
        selectedDataBackground: {
          lineStyle: {
            color: '#fff',
            opacity: 0.45,
          },
          areaStyle: {
            opacity: 0,
          }
        }
      }],
      animation: false,
      useUTC: this.utc,
      grid: {
        height: this.height,
        right: this.right,
        top: this.top,
        left: this.left,
      },
      xAxis: [
        {
          name: this.isWidget ? '' : rangeCaption(this.locale, rows[0]?.added * 1000, rows[rows.length - 1]?.added * 1000, this.utc),
          nameLocation: 'middle',
          nameTextStyle: { color: '#9bb1d2', padding: [20, 0, 0, 0] },
          type: 'time',
          axisLine: { onZero: true },
          axisLabel: {
            color: '#a8bad7',
            margin: 16,
            align: 'center',
            fontSize: 11,
            lineHeight: 12,
            hideOverlap: true,
            padding: [0, 5],
          },
        }
      ],
      yAxis: [{
        type: 'value',
        axisLine: { onZero: false },
        axisLabel: {
          fontSize: 11,
          color: '#a8bad7',
          formatter: (value: number): string => this.size(value),
        },
        splitLine: {
          lineStyle: {
            type: 'dotted',
            color: '#a8bad7',
            opacity: 0.25,
          }
        }
      }, this.showCount ? {
        type: 'value',
        position: 'right',
        minInterval: this.windowPreference === '2h' || this.windowPreference === '24h' ? 1 : undefined,
        axisLine: { onZero: false },
        axisLabel: {
          color: '#eaf3ff',
          fontSize: 11,
          formatter: (value: number): string => value < 1000
            ? formatNumber(value, this.locale, '1.0-2')
            : String(this.amountShortenerPipe.transform(value, 2)),
        },
        splitLine: {
          show: false,
        }
      } : null],
    };
  }

  isMobile(): boolean {
    return window.innerWidth <= 767.98;
  }

  onSaveChart(timespan: string): void {
    download(this.chartInstance.getDataURL({
      excludeComponents: ['dataZoom'],
    }), `mempool-graph-${timespan}-${Math.round(Date.now() / 1000)}.svg`);
  }
}

