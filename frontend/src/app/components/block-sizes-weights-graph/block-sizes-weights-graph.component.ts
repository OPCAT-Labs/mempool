import { MiningChart } from '@components/graphs/mining-chart';
import {
  ChangeDetectionStrategy,
  Component,
  Inject,
  Input,
  LOCALE_ID,
  OnInit,
  HostBinding,
} from '@angular/core';
import { echarts, EChartsOption } from '@app/graphs/echarts';
import { ApiService } from '@app/services/api.service';
import { SeoService } from '@app/services/seo.service';
import { formatNumber } from '@angular/common';
import { BlockSamples, sizeSamples } from '../graphs/block-samples';
import { download, formatterXAxis } from '@app/shared/graphs.utils';
import { StateService } from '@app/services/state.service';

@Component({
  selector: 'app-block-sizes-weights-graph',
  templateUrl: './block-sizes-weights-graph.component.html',
  styleUrls: ['./block-sizes-weights-graph.component.scss'],
  styles: [
    `
      .loadingGraphs {
        position: absolute;
        top: 50%;
        left: calc(50% - 15px);
        z-index: 99;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockSizesWeightsGraphComponent implements OnInit {
  @Input() right: number | string = 20;
  @Input() left: number | string = 10;

  readonly range = new MiningChart('24h');
  get timespan(): string { return this.range.period; }
  get isLoading(): boolean { return this.range.loading; }

  chartOptions: EChartsOption = {};
  chartInitOptions = {
    renderer: 'svg',
  };

  @HostBinding('attr.dir') dir = 'ltr';

  samples: BlockSamples;
  latest = '';
  chartInstance: echarts.ECharts = undefined;

  constructor(
    @Inject(LOCALE_ID) public locale: string,
    private seoService: SeoService,
    private apiService: ApiService,
    public stateService: StateService,
  ) {}

  ngOnInit(): void {
    this.seoService.setTitle(
      $localize`:@@charts.blockSizeTitle:Block Sizes`
    );
    this.seoService.setDescription(
      $localize`:@@charts.sizeDescription:Explore block sizes in MB over time.`
    );
    this.range.bind(
      period => this.apiService.getHistoricalBlockSizesAndWeights$(period),
      response => {
        const { sizes, weights } = response.body;
        this.samples = sizeSamples(sizes, weights);
        const data = this.samples.rows.map(row => [row.time * 1000, row.value / 1e6, row.height, row.extra]);
        this.latest = data.length ? this.size(data[data.length - 1][1]) : '';
        this.chartOptions = data.length ? this.options(data) : {};
      },
    );
  }

  private size(mb: number): string {
    if (mb < 0.001) { return formatNumber(mb * 1e6, this.locale, '1.0-2') + ' B'; }
    if (mb < 1) { return formatNumber(mb * 1e3, this.locale, '1.0-3') + ' kB'; }
    return formatNumber(mb, this.locale, '1.0-6') + ' MB';
  }

  private options(sizes: number[][]): EChartsOption {
    const name = $localize`:@@7faaaa08f56427999f3be41df1093ce4089bbd75:Size`;
    return {
      // SVG export reads the rendered background, not getDataURL's canvas option.
      backgroundColor: '#101b2f',
      animation: false,
      color: ['#FDD835'],
      grid: { top: 42, containLabel: true, bottom: 70, right: this.right, left: this.left },
      tooltip: {
        show: true,
        confine: true,
        trigger: 'axis',
        axisPointer: { type: 'line' },
        backgroundColor: '#0b172b',
        textStyle: { color: '#ebf4ff', fontSize: 12 },
        borderColor: '#31496c',
        formatter: (ticks): string => {
          if (!Array.isArray(ticks) || !ticks.length) { return ''; }
          const tick = ticks[0];
          const [time, mb, height, weight] = tick.data as number[];
          let tooltip = '<b>' + (this.samples.utc ? new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : formatterXAxis(this.locale, this.timespan, time)) + '</b><br>';
          tooltip += tick.marker + ' ' + name + ': ' + this.size(mb) + '<br>';
          if (weight > 0) {
            const label = $localize`:@@919f2fd60a898850c24b1584362bbf18a4628bcb:Weight`;
            tooltip += label + ': ' + formatNumber(weight, this.locale, '1.0-2') + ' WU<br>';
            tooltip += formatNumber(mb * 1e6 / weight, this.locale, '1.0-4') + ' B/WU<br>';
          }
          if (height !== null) {
            const location = $localize`Around block: ${height}`;
            tooltip += '<small>' + location + '</small>';
          }
          return tooltip;
        },
      },
      xAxis: {
        type: 'time',
        splitNumber: this.isMobile() ? 3 : 9,
        axisLabel: { hideOverlap: true, padding: [0, 4], color: '#a8bad7' },
      },
      // There is no second series to compare. A toggle would leave the entire plot blank.
      legend: {
        selectedMode: false,
        padding: 10,
        data: [{ name, textStyle: { color: 'white' }, icon: 'roundRect' }],
      },
      yAxis: {
        type: 'value',
        position: 'left',
        min: 0,
        axisLabel: { color: '#a8bad7', fontSize: 11, formatter: value => this.size(value) },
        splitLine: { lineStyle: { type: 'dotted', color: '#a8bad7', opacity: 0.25 } },
      },
      series: [{
        name,
        showSymbol: sizes.length === 1,
        symbol: 'circle',
        data: sizes,
        type: 'line',
        lineStyle: { width: 2 },
      }],
      dataZoom: [
        { type: 'inside', zoomLock: true, zoomOnMouseWheel: false, maxSpan: 100, minSpan: 5, moveOnMouseMove: false },
        { type: 'slider', brushSelect: false, showDetail: false, left: 20, right: 15 },
      ],
    };
  }

  onChartInit(ec: echarts.ECharts): void {
    this.chartInstance = ec;
  }

  isMobile(): boolean {
    return window.innerWidth <= 767.98;
  }

  onSaveChart(): void {
    if (this.isLoading || this.range.failed || !this.chartInstance || !this.chartOptions.series) { return; }
    download(this.chartInstance.getDataURL({
      excludeComponents: ['dataZoom'],
    }), `block-sizes-weights-${this.timespan}-${Math.round(Date.now() / 1000)}.svg`);
  }
}
