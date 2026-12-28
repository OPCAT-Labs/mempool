import { BlockSamples } from '../graphs/block-samples';
import { measurement } from '../graphs/graph-series';
import { MiningChart } from '@components/graphs/mining-chart';
import { ChangeDetectionStrategy, Component, Inject, Input, LOCALE_ID, OnInit } from '@angular/core';
import { echarts, EChartsOption } from '@app/graphs/echarts';
import { ApiService } from '@app/services/api.service';
import { SeoService } from '@app/services/seo.service';
import { download, formatterXAxis } from '@app/shared/graphs.utils';
import { FiatCurrencyPipe } from '@app/shared/pipes/fiat-currency.pipe';
import { StateService } from '@app/services/state.service';

@Component({
  selector: 'app-block-fees-graph',
  templateUrl: './block-fees-graph.component.html',
  styleUrls: ['./block-fees-graph.component.scss'],
  styles: [`
    .loadingGraphs {
      position: absolute;
      top: 50%;
      left: calc(50% - 15px);
      z-index: 99;
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockFeesGraphComponent implements OnInit {
  @Input() right: number | string = 22;
  @Input() left: number | string = 12;

  readonly range = new MiningChart('24h');
  get timespan(): string { return this.range.period; }
  get isLoading(): boolean { return this.range.loading; }

  chartOptions: EChartsOption = {};
  chartInitOptions = {
    renderer: 'svg',
  };

  chartInstance: echarts.ECharts = undefined;

  currency: string;
  samples: BlockSamples;
  latest = '';

  constructor(
    @Inject(LOCALE_ID) public locale: string,
    private seoService: SeoService,
    private apiService: ApiService,
    public stateService: StateService,
    private fiatCurrencyPipe: FiatCurrencyPipe,
  ) {
    this.currency = 'USD';
  }

  ngOnInit(): void {
    this.seoService.setTitle($localize`:@@6c453b11fd7bd159ae30bc381f367bc736d86909:Block Fees`);
    this.seoService.setDescription($localize`:@@meta.description.bitcoin.graphs.block-fees:See how the average fee per block changes over time, in satoshis.`);
    this.range.bind(
      period => this.apiService.getHistoricalBlockFees$(period),
      response => {
        // The API already returns satoshis. Keep fractional bucket averages intact.
        this.samples = new BlockSamples('fees', response.body);
        this.latest = this.samples.point ? new Intl.NumberFormat(this.locale, { maximumSignificantDigits: 9 })
          .format(this.samples.point.value) + ' sat' : '';
        this.prepareChartOptions({
          blockFees: this.samples.rows.map(row => [row.time * 1000, row.value, row.height]),
          blockFeesFiat: this.samples.rows.map(row => [row.time * 1000, row.extra, row.height]),
        });
      },
    );
  }

  prepareChartOptions(data): void {
    if (!data.blockFees.length) {
      this.chartOptions = {};
      return;
    }

    const hasFiat = data.blockFeesFiat.some(row => row[1] !== null);
    const average = $localize`:@@1d9f405ab98a5f79d98b439de29fc8baca46b97c:Avg Block Fees`;
    const satSeries = average + ' (sat)';
    const fiatSeries = this.currency;
    const sat = new Intl.NumberFormat(this.locale, { maximumSignificantDigits: 9 });
    const fiatAxis = new Intl.NumberFormat(this.locale, {
      style: 'currency', currency: this.currency, currencyDisplay: 'narrowSymbol', maximumSignificantDigits: 4,
    });

    this.chartOptions = {
      // SVG export reads the rendered background, not getDataURL's canvas option.
      backgroundColor: '#101b2f',
      color: [
        new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: '#FDD835' },
          { offset: 1, color: '#FB8C00' },
        ]),
        new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: '#C0CA33' },
          { offset: 1, color: '#1B5E20' },
        ]),
      ],
      animation: false,
      grid: {
        top: 30,
        bottom: 64,
        containLabel: true,
        right: this.right,
        left: this.left,
      },
      tooltip: {
        show: true,
        trigger: 'axis',
        triggerOn: 'mousemove|click',
        confine: true,
        transitionDuration: 0,
        axisPointer: {
          type: 'line'
        },
        backgroundColor: 'rgba(17, 19, 31, 1)',
        borderRadius: 4,
        shadowColor: 'rgba(0, 0, 0, 0.5)',
        textStyle: {
          color: 'var(--tooltip-grey)',
          align: 'left',
        },
        borderColor: '#000',
        formatter: (data): string => {
          if (data.length <= 0) {
            return '';
          }
          let tooltip = `<b style="color: white; margin-left: 2px">
            ${this.samples.utc ? new Date(data[0].data[0]).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : formatterXAxis(this.locale, this.timespan, parseInt(data[0].axisValue, 10))}</b><br>`;

          for (const tick of data) {
            if (!measurement(tick.data[1])) { continue; }
            if (tick.seriesIndex === 0) {
              tooltip += `${tick.marker} ${average}: ${sat.format(tick.data[1])} sat<br>`;
            } else if (tick.seriesIndex === 1) {
              tooltip += `${tick.marker} ${this.currency}: ${this.fiatCurrencyPipe.transform(tick.data[1], '1.2-8', this.currency)}<br>`;
            }
          }

          const height = data[0].data[2];
          if (Number.isFinite(height)) {
            tooltip += '<small>' + $localize`Around block: ${Math.round(height)}` + '</small>';
          }
          return tooltip;
        }
      },
      xAxis: {
        type: 'time',
        splitNumber: this.isMobile() ? 5 : 10,
        axisLabel: {
          hideOverlap: true,
          color: '#a8bad7',
          showMaxLabel: this.isMobile() && !hasFiat ? false : undefined,
        }
      },
      legend: {
        selectedMode: hasFiat,
        itemWidth: 14,
        itemHeight: 10,
        data: (hasFiat ? [satSeries, fiatSeries] : [satSeries]).map(name => ({
          name,
          inactiveColor: 'rgb(110, 112, 121)',
          textStyle: { color: 'white' },
          icon: 'roundRect',
        })),
      },
      yAxis: [
        {
          type: 'value',
          axisLabel: {
            color: '#9daec6',
            formatter: (val): string => sat.format(val) + ' sat',
          },
          splitLine: {
            lineStyle: {
              type: 'dotted',
              color: '#a8bad7',
              opacity: 0.25,
            }
          },
        },
        ...(hasFiat ? [{
          type: 'value' as const,
          position: 'right' as const,
          axisLabel: {
            color: '#9daec6',
            formatter: (val: number): string => fiatAxis.format(val),
          },
          splitLine: {
            show: false,
          },
        }] : []),
      ],
      series: [
        {
          legendHoverLink: false,
          zlevel: 0,
          yAxisIndex: 0,
          name: satSeries,
          data: data.blockFees,
          type: 'line',
          smooth: false,
          showSymbol: data.blockFees.length === 1,
          symbol: 'circle',
          lineStyle: {
            width: 1,
            opacity: 1,
          }
        },
        ...(hasFiat ? [{
          legendHoverLink: false,
          zlevel: 1,
          yAxisIndex: 1,
          name: fiatSeries,
          data: data.blockFeesFiat,
          type: 'line' as const,
          smooth: false,
          showSymbol: data.blockFeesFiat.filter(row => row[1] !== null).length === 1,
          symbol: 'circle',
          lineStyle: {
            width: 2,
            opacity: 1,
          }
        }] : []),
      ],
      dataZoom: [{
        type: 'inside',
        realtime: true,
        zoomLock: true,
        zoomOnMouseWheel: false,
        maxSpan: 100,
        minSpan: 5,
        moveOnMouseMove: false,
      }, {
        showDetail: false,
        show: true,
        type: 'slider',
        brushSelect: false,
        realtime: true,
        left: 20,
        right: 15,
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
    };
  }

  onChartInit(ec: echarts.ECharts): void {
    this.chartInstance = ec;
  }

  isMobile(): boolean {
    return (window.innerWidth <= 767.98);
  }

  onSaveChart(): void {
    if (!this.chartInstance || this.isLoading || this.range.failed || !this.chartOptions.series) {
      return;
    }
    download(this.chartInstance.getDataURL({
      excludeComponents: ['dataZoom'],
    }), `block-fees-${this.timespan}-${Math.round(Date.now() / 1000)}.svg`);
  }
}
