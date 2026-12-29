import { SampleGuide } from '../graphs/sample-guide';
import { SimpleChanges, ViewChild, ElementRef, Component, Input, Inject, LOCALE_ID, ChangeDetectionStrategy, OnChanges } from '@angular/core';
import { echarts, EChartsOption, LineSeriesOption } from '@app/graphs/echarts';
import { StorageService } from '@app/services/storage.service';
import { download, formatterXAxis } from '@app/shared/graphs.utils';
import { formatNumber } from '@angular/common';
import { StateService } from '@app/services/state.service';
import { movingAverage } from '@app/shared/mempool-series';

import { averageWidth, preservePageWheel, rangeCaption } from '../graphs/graph-series';

@Component({
  selector: 'app-incoming-transactions-graph',
  templateUrl: './incoming-transactions-graph.component.html',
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
export class IncomingTransactionsGraphComponent implements OnChanges {
  private readonly guide = new SampleGuide();
  @ViewChild('marker', { static: true }) marker: ElementRef<HTMLElement>;
  @Input() utc = false;
  @Input() set markerAt(value: number | null) { this.guide.time = value; }
  @Input() data: { series: number[][][] };
  @Input() theme: string;
  @Input() height: number | string = '200';
  @Input() right: number | string = '10';
  @Input() top: number | string = '20';
  @Input() left: number | string = '0';
  @Input() template: ('widget' | 'advanced') = 'widget';
  @Input() windowPreferenceOverride: string;
  @Input() ceiling: number | null = null;
  @Input() isLoading: boolean;

  mempoolStatsChartOption: EChartsOption = {};
  mempoolStatsChartInitOption = {
    renderer: 'svg'
  };
  windowPreference: string;
  chartInstance: echarts.ECharts;
  MA: number[][] = [];

  constructor(
    @Inject(LOCALE_ID) private locale: string,
    private storageService: StorageService,
    public stateService: StateService,
  ) { }

  ngOnChanges(changes: SimpleChanges): void {
    // A cursor update must not reset the zoom or discard the current touch tooltip.
    if (changes.markerAt && Object.keys(changes).length === 1) { return; }
    if (!this.data) {
      return;
    }
    this.windowPreference = (this.windowPreferenceOverride ? this.windowPreferenceOverride : this.storageService.getValue('graphWindowPreference')) || '2h';
    const windowSize = averageWidth(this.data.series[0].length);
    this.MA = movingAverage(this.data.series[0], windowSize);
    this.mountChart();
  }

  mountChart(): void {
    const points = this.data.series[0];
    const displayRate = (value: number): string => formatNumber(value, this.locale, value < 0.01 ? '1.0-8' : '1.0-2');
    const seriesGraph: LineSeriesOption[] = [];
    seriesGraph.push({
      zlevel: 0,
      name: 'data',
      data: this.data.series[0],
      type: 'line',
      smooth: false,
      showSymbol: points.length === 1,
      symbol: 'circle',
      lineStyle: { width: 2, color: '#60dfc4' },
      itemStyle: { color: '#60dfc4' },
    });
    if (this.template !== 'widget' && this.MA.length) {
      seriesGraph.push({
        zlevel: 0,
        name: 'MA',
        data: this.MA,
        type: 'line',
        smooth: false,
        showSymbol: this.MA.length === 1,
        symbol: 'circle',
        lineStyle: {
          width: 2,
          color: '#ffcb8d',
        }
      });
    }

    this.mempoolStatsChartOption = {
      // SVG export reads the rendered background, not getDataURL's canvas option.
      backgroundColor: this.template === 'advanced' ? '#101b2f' : undefined,
      grid: {
        height: this.height,
        right: this.right,
        top: this.top,
        left: this.left,
      },
      animation: false,
      useUTC: this.utc,
      dataZoom: (this.template === 'widget' && this.isMobile()) ? null : [{
        type: 'inside',
        realtime: true,
        zoomLock: (this.template === 'widget') ? true : false,
        zoomOnMouseWheel: this.template === 'advanced' ? 'shift' : false,
        moveOnMouseMove: (this.template === 'widget') ? true : false,
        maxSpan: 100,
        minSpan: 10,
      }, {
        showDetail: false,
        show: (this.template === 'advanced') ? true : false,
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
        },
      }],
      tooltip: {
        show: this.template === 'advanced' || !this.isMobile(),
        trigger: 'axis',
        confine: true,
        backgroundColor: '#0b172b',
        borderColor: '#31496c',
        textStyle: { color: '#ebf4ff', fontSize: 12 },
        axisPointer: { type: 'line' },
        formatter: (params): string => {
          if (!Array.isArray(params) || !params.length) { return ''; }
          const time = this.utc ? new Date(Number(params[0].value[0])).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
            : formatterXAxis(this.locale, this.windowPreference, Number(params[0].value[0]));
          // Before the first complete window there is no moving average.
          const items = params.filter(item => item.value[0] === params[0].value[0]).map(item => {
            const label = item.seriesName === 'MA' ? $localize`:@@charts.movingAverage:Moving average` + ' ' : '';
            return item.marker + ' ' + label + displayRate(item.value[1]) + ' B/s';
          });
          return time + '<br>' + items.join('<br>');
        }
      },
      xAxis: [
        {
          name: this.template === 'widget' ? '' : rangeCaption(this.locale, points[0]?.[0], points[points.length - 1]?.[0], this.utc),
          nameLocation: 'middle',
          nameTextStyle: {
            color: '#9bb1d2',
            padding: [20, 0, 0, 0],
          },
          type: 'time',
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
      yAxis: {
        // OP_CAT throughput is measured in B/s. Size the scale from these samples.
        max: this.ceiling ?? undefined,
        type: 'value',
        axisLabel: {
          fontSize: 11,
          color: '#a8bad7',
          formatter: (value): string => displayRate(value),
        },
        splitLine: {
          lineStyle: {
            type: 'dotted',
            color: '#a8bad7',
            opacity: 0.25,
          }
        }
      },
      series: seriesGraph,
    };
  }

  onChartInit(ec: echarts.ECharts): void {
    this.chartInstance = ec;
    if (this.template === 'advanced') {
      this.guide.attach(ec, this.marker.nativeElement);
      ec.getDom().addEventListener('wheel', preservePageWheel, { capture: true, passive: true });
    }
  }

  isMobile(): boolean {
    return window.innerWidth <= 767.98;
  }

  onSaveChart(timespan: string): void {
    download(this.chartInstance.getDataURL({
      excludeComponents: ['dataZoom'],
    }), `incoming-vbytes-${timespan}-${Math.round(Date.now() / 1000)}.svg`);
  }
}
