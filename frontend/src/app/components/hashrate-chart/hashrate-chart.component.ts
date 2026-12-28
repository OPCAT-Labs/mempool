import { MiningChart } from '@components/graphs/mining-chart';
import { ChangeDetectionStrategy, Component, Inject, Input, LOCALE_ID, OnInit, HostBinding } from '@angular/core';
import { echarts, EChartsOption } from '@app/graphs/echarts';
import { ApiService } from '@app/services/api.service';
import { SeoService } from '@app/services/seo.service';
import { formatNumber } from '@angular/common';
import { selectPowerOfTen } from '@app/bitcoin.utils';
import { StorageService } from '@app/services/storage.service';
import { download } from '@app/shared/graphs.utils';
import { hashrateSeries } from '@app/shared/hashrate-series';
import { movingAverage } from '@app/shared/mempool-series';
import { StateService } from '@app/services/state.service';
import { seoDescriptionNetwork } from '@app/shared/common.utils';

@Component({
  selector: 'app-hashrate-chart',
  templateUrl: './hashrate-chart.component.html',
  styleUrls: ['./hashrate-chart.component.scss'],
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
export class HashrateChartComponent implements OnInit {
  @Input() tableOnly = false;
  @Input() widget = false;
  @Input() height: number = 300;
  @Input() right: number | string = 45;
  @Input() left: number | string = 75;

  readonly range = new MiningChart('3d');
  get timespan(): string { return this.range.period; }
  get isLoading(): boolean { return this.range.loading; }

  chartOptions: EChartsOption = {};
  chartInitOptions = {
    renderer: 'svg',
  };

  @HostBinding('attr.dir') dir = 'ltr';

  formatNumber = formatNumber;
  chartInstance: any = undefined;
  get network(): string { return this.stateService.network; }
  stats: { currentDifficulty: number; currentHashrate: number };

  constructor(
    @Inject(LOCALE_ID) public locale: string,
    private seoService: SeoService,
    private apiService: ApiService,
    private storageService: StorageService,
    public stateService: StateService
  ) {
  }

  ngOnInit(): void {
    if (!this.widget) {
      this.seoService.setTitle($localize`:@@3510fc6daa1d975f331e3a717bdf1a34efa06dff:Hashrate & Difficulty`);
      this.seoService.setDescription($localize`:@@meta.description.bitcoin.graphs.hashrate:See hashrate and difficulty for the Bitcoin${seoDescriptionNetwork(this.network)} network visualized over time.`);
    }
    this.range.bind(
      period => this.apiService.getHistoricalHashrate$(period),
      response => {
        // Record the current difficulty at the server's observation time.
        const observedAt = Date.parse(response.headers.get('date')) || Date.now();
        const { hashrates, difficulty } = hashrateSeries(response.body, observedAt);
        this.prepareChartOptions({ hashrates, difficulty, hashrateMa: movingAverage(hashrates, 15) });
        this.stats = response.body;
      },
      { fixed: this.widget ? '1y' : undefined, tip: this.stateService.chainTip$ },
    );
  }

  private selectedSeries(names: string[]): Record<string, boolean> {
    const selected: Record<string, boolean> = {};
    try {
      const saved = JSON.parse(this.storageService.getValue('hashrate_difficulty_legend') || '{}');
      for (const name of names) {
        if (typeof saved?.[name] === 'boolean') { selected[name] = saved[name]; }
      }
    } catch {
      // An obsolete local preference should not block rendering the chart.
    }
    return selected;
  }

  private formatMetric(value: number, isRate: boolean): string {
    const power = selectPowerOfTen(value);
    const amount = formatNumber(value / power.divider, this.locale, '1.0-4');
    return (amount + ' ' + power.unit + (isRate ? 'H/s' : '')).trim();
  }

  prepareChartOptions(data: ReturnType<typeof hashrateSeries> & { hashrateMa: number[][] }): void {
    const rateName = $localize`:@@79a9dc5b1caca3cbeb1733a19515edacc5fc7920:Hashrate`;
    const difficultyName = $localize`:@@25148835d92465353fc5fe8897c27d5369978e5a:Difficulty`;
    const averageName = $localize`Hashrate (MA)`;
    const compact = this.isMobile() && !this.widget;
    const visibleNames = [rateName];
    if (data.difficulty.length) { visibleNames.push(difficultyName); }
    if (data.hashrateMa.length) { visibleNames.push(averageName); }
    let title: object;
    if (data.hashrates.length === 0) {
      title = {
        textStyle: {
          color: 'grey',
          fontSize: 15
        },
        text: $localize`:@@23555386d8af1ff73f297e89dd4af3f4689fb9dd:Indexing blocks`,
        left: 'center',
        top: 'center'
      };
    }

    this.chartOptions = {
      title: title,
      animation: false,
      color: ['#63d7f7', '#f26595', '#ffc578'],
      grid: {
        height: (this.widget && this.height) ? this.height - 30 : undefined,
        top: this.widget ? 20 : compact ? 55 : 40,
        bottom: this.widget ? 30 : 70,
        containLabel: !this.widget,
        right: this.widget ? this.right : compact ? 6 : 18,
        left: this.widget ? this.left : compact ? 6 : 18,
      },
      tooltip: {
        show: !this.isMobile() || !this.widget,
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
          color: '#dce7f9',
          fontSize: compact ? 11 : 13,
          align: 'left',
        },
        borderColor: '#000',
        formatter: ticks => {
          if (!Array.isArray(ticks) || !ticks.length) { return ''; }
          const date = new Date(ticks[0].data[0]).toLocaleString(this.locale, {
            year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
          });
          const values = ticks.map(tick => {
            const value = this.formatMetric(tick.data[1], tick.seriesName !== difficultyName);
            return tick.marker + ' ' + tick.seriesName + ' · ' + value;
          });
          return '<b>' + date + '</b><br>' + values.join('<br>');
        }
      },
      xAxis: data.hashrates.length === 0 ? undefined : {
        type: 'time',
        splitNumber: (this.isMobile() || this.widget) ? 3 : 8,
        axisLabel: {
          hideOverlap: true,
          padding: [0, 5],
          fontSize: compact ? 10 : 12,
          color: '#a8bad7',
        }
      },
      legend: (this.widget || data.hashrates.length === 0) ? undefined : {
        data: visibleNames.map(name => ({
          name,
          icon: 'roundRect',
          itemStyle: { color: name === difficultyName ? '#f26595' : name === rateName ? '#63d7f7' : '#ffc578' },
        })),
        itemWidth: compact ? 12 : 22,
        itemHeight: compact ? 9 : 12,
        textStyle: { color: '#fff', fontSize: compact ? 11 : 12 },
        selected: this.selectedSeries(visibleNames),
      },
      // The two series have independent units. Scale from the observations
      // in view, without assuming Bitcoin's block interval on this network.
      yAxis: data.hashrates.length === 0 ? undefined : [
        {
          type: 'value',
          scale: true,
          axisLabel: {
            color: '#a8bad7',
            fontSize: compact ? 10 : 12,
            formatter: (value: number): string => this.formatMetric(value, true),
            hideOverlap: true,
          },
          splitLine: {
            lineStyle: {
              type: 'dotted',
              color: 'var(--transparent-fg)',
              opacity: 0.25,
            }
          },
        },
        {
          type: 'value',
          position: 'right',
          scale: true,
          show: data.difficulty.length > 0,
          axisLabel: {
            color: '#a8bad7',
            fontSize: compact ? 10 : 12,
            formatter: (value: number): string => this.formatMetric(value, false),
            hideOverlap: true,
          },
          splitLine: { show: false },
        }
      ],
      series: data.hashrates.length === 0 ? [] : [
        {
          zlevel: 0,
          yAxisIndex: 0,
          name: rateName,
          showSymbol: data.hashrates.length <= 7,
          symbol: 'circle',
          data: data.hashrates,
          type: 'line',
          lineStyle: {
            width: 1.8,
          },
        },
        {
          zlevel: 1,
          yAxisIndex: 1,
          name: difficultyName,
          showSymbol: data.difficulty.length === 1,
          symbol: 'circle',
          data: data.difficulty,
          type: 'line',
          step: 'end',
          lineStyle: {
            width: 3,
          }
        },
        {
          zlevel: 2,
          name: averageName,
          showSymbol: false,
          symbol: 'none',
          data: data.hashrateMa,
          type: 'line',
          smooth: false,
          lineStyle: {
            width: 3,
          }
        }
      ],
      dataZoom: this.widget ? null : [{
        type: 'inside',
        realtime: true,
        zoomLock: true,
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

    this.chartInstance.on('legendselectchanged', (e) => {
      this.storageService.setValue('hashrate_difficulty_legend', JSON.stringify(e.selected));
    });
  }

  isMobile(): boolean {
    return (window.innerWidth <= 767.98);
  }

  onSaveChart(): void {
    if (this.isLoading || !this.chartInstance || !this.chartOptions.series) { return; }
    download(this.chartInstance.getDataURL({
      backgroundColor: '#101b2f',
      pixelRatio: 2,
      excludeComponents: ['dataZoom'],
    }), `hashrate-difficulty-${this.timespan}-${Math.round(Date.now() / 1000)}.svg`);
  }
}
