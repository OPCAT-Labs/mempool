import { blockNumber, chronological, legendVisibility, measurement, rangeCaption } from '../graphs/graph-series';
import { Observable, catchError, map, of, take, switchMap } from 'rxjs';
import { MiningChart } from '@components/graphs/mining-chart';
import { ChangeDetectionStrategy, Component, Inject, Input, LOCALE_ID, NgZone, OnInit } from '@angular/core';
import { echarts, EChartsOption } from '@app/graphs/echarts';
import { ApiService } from '@app/services/api.service';
import { SeoService } from '@app/services/seo.service';
import { formatNumber } from '@angular/common';
import { download, formatterXAxis, formatterXAxisTimeCategory } from '@app/shared/graphs.utils';
import { StorageService } from '@app/services/storage.service';
import { RelativeUrlPipe } from '@app/shared/pipes/relative-url/relative-url.pipe';
import { StateService } from '@app/services/state.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-block-fee-rates-graph',
  templateUrl: './block-fee-rates-graph.component.html',
  styleUrls: ['./block-fee-rates-graph.component.scss'],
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
export class BlockFeeRatesGraphComponent implements OnInit {
  @Input() widget = false;
  @Input() right: number | string = 45;
  @Input() left: number | string = 75;

  readonly range = new MiningChart('24h');
  get timespan(): string { return this.range.period; }
  get isLoading(): boolean { return this.range.loading; }

  chartOptions: EChartsOption = {};
  chartInitOptions = {
    renderer: 'svg',
  };

  hasRates = false;
  hrStatsObservable$: Observable<{ avgMedianRate: number }>;
  stats: { avgMedianRate: number };
  formatNumber = formatNumber;
  chartInstance: echarts.ECharts = undefined;

  constructor(
    @Inject(LOCALE_ID) public locale: string,
    private seoService: SeoService,
    private apiService: ApiService,
    private storageService: StorageService,
    public stateService: StateService,
    private router: Router,
    private zone: NgZone,
  ) {
  }

  ngOnInit(): void {
    if (!this.widget) {
      this.seoService.setTitle($localize`:@@ed8e33059967f554ff06b4f5b6049c465b92d9b3:Block Fee Rates`);
      this.seoService.setDescription($localize`:@@meta.description.bitcoin.graphs.block-fee-rates:See Bitcoin feerates visualized over time, including minimum and maximum feerates per block along with feerates at various percentiles.`);
    }
    if (this.widget) {
      this.hrStatsObservable$ = this.apiService.getHistoricalBlockFeeRates$('24h').pipe(
        map(response => this.medianSummary(response.body)),
        catchError(() => of({ avgMedianRate: null })),
      );
    }
    this.range.bind(
      period => this.stateService.rateUnits$.pipe(
        take(1),
        switchMap(rateUnits => this.apiService.getHistoricalBlockFeeRates$(period).pipe(
          map(response => ({ response, rateUnits })),
        )),
      ),
      ({ response, rateUnits }) => {
        // A synthetic genesis row with zero percentiles is not a measured block.
        const rows = chronological<{ timestamp: number; avgHeight: number; avgFee_50: number }>(response.body)
          .filter(row => row.avgHeight !== 0);
        this.stats = this.medianSummary(rows);
        const ranks = { Min: 0, '10th': 10, '25th': 25, Median: 50, '75th': 75, '90th': 90, Max: 100 };
        const seriesData: Record<string, number[][]> = {};
        for (const name of this.widget ? ['Median'] : Object.keys(ranks)) {
          const key = 'avgFee_' + ranks[name];
          seriesData[name] = rows.map(row => [
            row.timestamp * 1000, measurement(row[key]) ? row[key] : null, blockNumber(row.avgHeight),
          ]);
        }

        // The index can return timestamps with no measured percentiles.
        this.hasRates = Object.values(seriesData).some(rows => rows.some(row => Number.isFinite(row[1])));
        if (!this.widget && !this.hasRates) {
          this.chartOptions = {};
          return;
        }

        // Prepare chart
        const series = [];
        const legends = [];
        for (const percentile in seriesData) {
          series.push({
            zlevel: 0,
            // Percentiles are independent measurements, never cumulative fees.
            name: percentile,
            data: seriesData[percentile],
            type: 'line',
            showSymbol: seriesData[percentile].filter(row => row[1] !== null).length === 1,
            lineStyle: { width: percentile === 'Median' ? 2.5 : 1.2 },
          });

          legends.push({
            name: percentile,
            inactiveColor: 'rgb(110, 112, 121)',
            textStyle: {
              color: 'white',
            },
            icon: 'roundRect',
            enabled: false,
            selected: false,
          });
        }

        if (this.widget) {
          const maResolution = 30;
          const medianMa = [];
          for (let i = maResolution - 1; i < seriesData['Median'].length; ++i) {
            let avg = 0;
            for (let y = maResolution - 1; y >= 0; --y) {
              const value = seriesData['Median'][i - y][1];
              if (value === null) { avg = null; break; }
              avg += value;
            }
            medianMa.push([seriesData['Median'][i][0], avg === null ? null : avg / maResolution, seriesData['Median'][i][2]]);
          }
          series.push({
            zlevel: 1,
            name: 'Moving average',
            data: medianMa,
            type: 'line',
            showSymbol: false,
            symbol: 'none',
            lineStyle: {
              width: 3,
            }
          });
        }

        this.prepareChartOptions({
          legends: legends,
          series: series
        }, rateUnits === 'wu');
      },
      { fixed: this.widget ? '1m' : undefined },
    );
  }

  private medianSummary(rows: { avgFee_50: number; avgHeight: number }[]): { avgMedianRate: number } {
    const valid = rows.filter(row => row && row.avgHeight !== 0 && measurement(row.avgFee_50));
    return { avgMedianRate: valid.length ? valid.reduce((sum, rate) => sum + rate.avgFee_50, 0) / valid.length : null };
  }

  prepareChartOptions(data, weightMode): void {
    const names = {
      Min: $localize`:@@polish.charts.low:Min`, Median: $localize`:@@polish.charts.median:Median`,
      Max: $localize`:@@polish.charts.high:Max`, 'Moving average': $localize`:@@charts.movingAverage:Moving average`,
      '10th': 'P10', '25th': 'P25', '75th': 'P75', '90th': 'P90',
    };
    const points = data.series[0]?.data;
    const rateLabel = new Intl.NumberFormat(this.locale, { maximumSignificantDigits: 5 });
    this.chartOptions = {
      // SVG export reads the rendered background, not getDataURL's canvas option.
      backgroundColor: !this.widget ? '#101b2f' : undefined,
      color: this.widget ? ['#6b6b6b', new echarts.graphic.LinearGradient(0, 0, 0, 0.65, [
        { offset: 0, color: '#F4511E' },
        { offset: 0.25, color: '#FB8C00' },
        { offset: 0.5, color: '#FFB300' },
        { offset: 0.75, color: '#FDD835' },
        { offset: 1, color: '#7CB342' }
      ])] : ['#D81B60', '#8E24AA', '#1E88E5', '#7CB342', '#FDD835', '#6D4C41', '#546E7A'],
      animation: false,
      grid: {
        containLabel: !this.widget,
        // Centred date labels such as "12月25日 22時" extend past the last tick.
        // Leave room here even when the chart resizes after it was created.
        right: this.widget ? this.right : 46,
        left: this.widget ? this.left : 8,
        bottom: this.widget ? 30 : 80,
        top: this.widget ? 20 : 73,
      },
      tooltip: {
        show: !this.widget || !this.isMobile(),
        confine: true,
        trigger: 'axis',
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
        formatter: function(data): string {
          if (data.length <= 0) {
            return '';
          }
          let tooltip = `<b style="color: white; margin-left: 2px">${formatterXAxis(this.locale, this.timespan, parseInt(data[0].axisValue, 10))}</b><br>`;

          for (const rate of data.slice().reverse()) {
            if (!Number.isFinite(rate.data[1])) { continue; }
            if (weightMode) {
              tooltip += `${rate.marker} ${names[rate.seriesName] || rate.seriesName}: ${rateLabel.format(rate.data[1] / 4)} sat/WU<br>`;
            } else {
              tooltip += `${rate.marker} ${names[rate.seriesName] || rate.seriesName}: ${rateLabel.format(rate.data[1])} sat/B<br>`;
            }
          }

          if (blockNumber(data[0].data[2]) === null) { return tooltip; }
          if (['24h', '3d'].includes(this.timespan)) {
            tooltip += `<small>` + $localize`At block: ${data[0].data[2]}` + `</small>`;
          } else {
            tooltip += `<small>` + $localize`Around block: ${data[0].data[2]}` + `</small>`;
          }

          return tooltip;
        }.bind(this)
      },
      xAxis: data.series.length === 0 ? undefined :
      {
        name: this.widget ? undefined : rangeCaption(this.locale, points?.[0]?.[0], points?.[points.length - 1]?.[0]),
        nameLocation: 'middle',
        nameTextStyle: {
          padding: [10, 0, 0, 0],
        },
        type: 'category',
        boundaryGap: false,
        axisLine: { onZero: true },
        axisLabel: {
          formatter: (val): string => formatterXAxisTimeCategory(this.locale, this.timespan, parseInt(val, 10)),
          align: 'center',
          color: '#a8bad7',
          fontSize: 11,
          lineHeight: 12,
          hideOverlap: true,
          padding: [0, 5],
        },
      },
      legend: (this.widget || data.series.length === 0) ? undefined : {
        padding: [10, 14],
        data: data.legends,
        formatter: (name: string): string => names[name] || name,
        selected: legendVisibility(this.storageService.getValue('fee_rates_legend'), {
          'Min': true,
          '10th': true,
          '25th': true,
          'Median': true,
          '75th': true,
          '90th': true,
          'Max': false,
        }),
        id: 4242,
      },
      yAxis: data.series.length === 0 ? undefined : {
        position: 'left',
        splitNumber: this.widget ? 5 : 3,
        axisLabel: {
          hideOverlap: true,
          fontSize: 11,
          color: '#a8bad7',
          formatter: (val): string => {
            if (weightMode) {
              val /= 4;
            }
            return rateLabel.format(val) + (weightMode ? ' sat/WU' : ' sat/B');
          },
        },
        splitLine: {
          lineStyle: {
            type: 'dotted',
            color: '#a8bad7',
            opacity: 0.25,
          }
        },
        type: 'value',
      },
      series: data.series,
      dataZoom: this.widget ? null : [{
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
    if (this.chartInstance === ec) {
      return;
    }

    this.chartInstance = ec;

    this.chartInstance.on('click', (e) => {
      this.zone.run(() => {
        if (['24h', '3d'].includes(this.timespan) && blockNumber(e.data?.[2]) !== null) {
          const url = new RelativeUrlPipe(this.stateService).transform(`/block/${e.data[2]}`);
          this.router.navigate([url]);
        }
      });
    });

    this.chartInstance.on('legendselectchanged', (e: { selected: Record<string, boolean> }) => {
      this.storageService.setValue('fee_rates_legend', JSON.stringify(e.selected));
    });
  }

  isMobile(): boolean {
    return (window.innerWidth <= 767.98);
  }

  onSaveChart(): void {
    if (this.range.failed || this.isLoading || !this.chartInstance || !this.hasRates) { return; }
    download(this.chartInstance.getDataURL({
      excludeComponents: ['dataZoom'],
    }), `block-fee-rates-${this.timespan}-${Math.round(Date.now() / 1000)}.svg`);
  }
}
