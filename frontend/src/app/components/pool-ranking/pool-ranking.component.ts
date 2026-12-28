import { rankedPools, poolMatches } from './ranking-data';
import { displayHashrate } from '@app/shared/hashrate-share';
import type { ECharts } from 'echarts';
import { MiningChart } from '@components/graphs/mining-chart';
import { ChangeDetectionStrategy, Component, Input, NgZone, OnInit, HostBinding } from '@angular/core';
import { Router } from '@angular/router';
import { EChartsOption, PieSeriesOption } from '@app/graphs/echarts';
import { SeoService } from '@app/services/seo.service';
import { MiningService, MiningStats } from '@app/services/mining.service';
import { StateService } from '@app/services/state.service';
import { chartColors, poolsColor } from '@app/app.constants';
import { RelativeUrlPipe } from '@app/shared/pipes/relative-url/relative-url.pipe';
import { download } from '@app/shared/graphs.utils';
import { isMobile } from '@app/shared/common.utils';

@Component({
  selector: 'app-pool-ranking',
  templateUrl: './pool-ranking.component.html',
  styleUrls: ['./pool-ranking.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PoolRankingComponent implements OnInit {
  @Input() height: number = 300;
  @Input() widget = false;

  readonly range = new MiningChart('24h');
  get timespan(): string { return this.range.period; }
  get isLoading(): boolean { return this.range.loading; }

  get miningWindowPreference(): string { return this.timespan; }
  stats: MiningStats;
  missing = 0;
  query = '';
  readonly matches = poolMatches;
  readonly missingLabel = $localize`:@@polish15.mining.unlisted:Unlisted blocks`;

  rate(row: MiningStats | MiningStats['pools'][number]): { value: number; unit: string } | null {
    const estimate = this.timespan === '24h' ? row.lastEstimatedHashrate
      : this.timespan === '3d' ? row.lastEstimatedHashrate3d : row.lastEstimatedHashrate1w;
    if (!Number.isFinite(estimate)) { return null; }
    return displayHashrate(estimate * (this.stats.miningUnits.hashrateDivider / 1e18)) ??
      { value: 0, unit: this.stats.miningUnits.hashrateUnit };
  }

  auditAvailable = false;
  indexingAvailable = false;
  chartOptions: EChartsOption = {};
  chartInitOptions = {
    renderer: 'svg',
  };
  chartInstance?: ECharts;

  @HostBinding('attr.dir') dir = 'ltr';

  constructor(
    public stateService: StateService,
    private miningService: MiningService,
    private seoService: SeoService,
    private router: Router,
    private zone: NgZone,
  ) {
  }

  ngOnInit(): void {
    if (!this.widget) {
      this.seoService.setTitle($localize`:@@mining.mining-pools:Mining Pools`);
      this.seoService.setDescription($localize`:@@polish15.mining.description:Compare OP_CAT Layer mining pools by blocks mined and block share.`);
    }
    this.indexingAvailable = this.stateService.env.BASE_MODULE === 'mempool' && this.stateService.env.MINING_DASHBOARD;
    this.auditAvailable = this.indexingAvailable && this.stateService.env.AUDIT;

    this.range.bind(
      period => this.miningService.getMiningStats(period),
      stats => {
        let ranking: ReturnType<typeof rankedPools>;
        try {
          ranking = rankedPools(stats);
        } catch (error) {
          // A malformed 200 response passed the shared service's basic checks.
          // Evict only this response so Retry can make a real request.
          const cache = this.miningService.cache;
          if (cache[this.timespan]?.data === stats) { delete cache[this.timespan]; }
          throw error;
        }
        this.missing = ranking.missing;
        this.stats = ranking.stats;
        this.prepareChartOptions(this.stats);
      },
      { fixed: this.widget ? '1w' : undefined, tip: this.stateService.chainTip$ },
    );
  }

  generatePoolsChartSerieData(miningStats: MiningStats): PieSeriesOption['data'] {
    const mobile = isMobile();
    const compact = mobile || this.widget;
    const threshold = mobile ? 2 : this.widget ? 1 : 0.5;
    const data: PieSeriesOption['data'] = [];
    if (!miningStats.blockCount) { return data; }

    const period = this.miningWindowPreference;
    const estimate = period === '24h' ? miningStats.lastEstimatedHashrate
      : period === '3d' ? miningStats.lastEstimatedHashrate3d
      : period === '1w' ? miningStats.lastEstimatedHashrate1w : null;
    const addSlice = (count: number, pool?: MiningStats['pools'][number], unlisted = false): void => {
      const fraction = count / miningStats.blockCount;
      const share = fraction * 100;
      const percentage = share < 0.005 ? '<0.01%' : Number(share.toFixed(2)) + '%';
      const group = unlisted ? $localize`:@@polish15.mining.unlistedShort:Unlisted` : $localize`:@@polish15.mining.other:Other`;
      const tooltipName = (pool?.name ?? (unlisted ? this.missingLabel : group)) + ' (' + percentage + ')';
      const name = compact ? pool?.name ?? group + '\n' + percentage : tooltipName;
      const safeName = tooltipName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const scaled = displayHashrate(estimate * fraction * (miningStats.miningUnits.hashrateDivider / 1e18));
      const hashrate = scaled ? scaled.value.toFixed(2) + ' ' + scaled.unit + '<br>' : '';
      const i = count.toString();
      const item = {
        itemStyle: { color: unlisted ? '#465b7b' : pool ? poolsColor[pool.name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()] : '#6b6b6b' },
        value: count,
        name,
        label: {
          color: 'var(--tooltip-grey)',
          alignTo: 'edge' as const,
          fontSize: compact ? 12 : 14,
          edgeDistance: compact ? 2 : '12%',
        },
        tooltip: {
          show: !mobile || !this.widget,
          backgroundColor: 'rgba(17, 19, 31, 1)',
          borderRadius: 4,
          shadowColor: 'rgba(0, 0, 0, 0.5)',
          textStyle: { color: 'var(--tooltip-grey)' },
          borderColor: '#000',
          formatter: (): string => `<b style="color: white">${safeName}</b><br>` +
            hashrate + $localize`${ i }:INTERPOLATION: blocks`,
        },
        slug: pool?.slug,
        cursor: pool ? 'pointer' : 'default',
      };
      data.push(item);
    };

    // Add counts before rounding. Tiny pools can otherwise disappear or add
    // up to the wrong percentage, especially for long time ranges.
    let other = 0;
    for (const pool of miningStats.pools) {
      if (pool.blockCount === 0) { continue; }
      if (100 * pool.blockCount / miningStats.blockCount < threshold) {
        other += pool.blockCount;
      } else {
        addSlice(pool.blockCount, pool);
      }
    }
    if (other > 0) { addSlice(other); }
    if (this.missing) { addSlice(this.missing, undefined, true); }
    return data;
  }

  prepareChartOptions(miningStats: MiningStats): void {
    const slices = this.generatePoolsChartSerieData(miningStats);
    let pieSize = ['43%', '80%']; // Desktop
    if (isMobile() && !this.widget) {
      pieSize = ['39%', '64%'];
    }

    this.chartOptions = {
      animation: false,
      color: chartColors.filter(color => color !== '#FDD835'),
      title: slices.length ? {
        text: miningStats.blockCount.toLocaleString(),
        subtext: this.timespan.toUpperCase(),
        left: 'center', top: 'center', itemGap: 2,
        textStyle: { color: '#eaf2ff', fontSize: isMobile() || this.widget ? (miningStats.blockCount >= 1000000 ? 11 : 14) : 19 },
        subtextStyle: { color: '#aec0dc', fontSize: 11 },
      } : {
        text: $localize`:@@7989855514418840406:Not enough data yet`,
        left: 'center',
        top: 'center',
        textStyle: { fontSize: 14, color: '#a8bad7' },
      },
      tooltip: {
        trigger: 'item',
        confine: true,
        textStyle: {
          align: 'left',
        }
      },
      series: [
        {
          zlevel: 0,
          minShowLabelAngle: 1.8,
          name: 'Mining pool',
          type: 'pie',
          radius: pieSize,
          showEmptyCircle: false,
          data: slices,
          labelLine: {
            length: isMobile() ? 7 : 15,
            length2: isMobile() ? 6 : 15,
            lineStyle: {
              width: 2,
            },
          },
          label: {
            fontSize: 14,
            formatter: (serie): string => `${serie.name === 'Binance Pool' ? 'Binance\nPool' : serie.name}`,
          },
          itemStyle: {
            borderRadius: 1,
            borderWidth: 1,
            borderColor: '#000',
          },
          emphasis: {
            itemStyle: {
              shadowBlur: 40,
              shadowColor: 'rgba(0, 0, 0, 0.75)',
            },
            labelLine: {
              lineStyle: {
                width: 3,
              }
            }
          }
        }
      ],
    };
  }

  onChartInit(ec: ECharts): void {
    if (this.chartInstance === ec) {
      return;
    }

    this.chartInstance = ec;
    this.chartInstance.on('click', (e) => {
      const slug = (e.data as { slug?: string })?.slug;
      if (!slug) {
        return;
      }
      this.zone.run(() => {
        const url = new RelativeUrlPipe(this.stateService).transform(`/mining/pool/${slug}`);
        this.router.navigate([url]);
      });
    });
  }

  /**
   * Default mining stats if something goes wrong
   */
  getEmptyMiningStat(): MiningStats {
    return {
      lastEstimatedHashrate: 0,
      lastEstimatedHashrate3d: 0,
      lastEstimatedHashrate1w: 0,
      blockCount: 0,
      totalEmptyBlock: 0,
      totalEmptyBlockRatio: '',
      pools: [],
      totalBlockCount: 0,
      miningUnits: {
        hashrateDivider: 1,
        hashrateUnit: '',
      },
    };
  }

  onSaveChart(): void {
    if (this.isLoading || !this.chartInstance || this.chartInstance.isDisposed()) { return; }
    const now = new Date();
    download(this.chartInstance.getDataURL({
      backgroundColor: '#101b2f',
      pixelRatio: 2,
      excludeComponents: ['dataZoom'],
    }), `pools-ranking-${this.timespan}-${Math.round(now.getTime() / 1000)}.svg`);
  }

  isEllipsisActive(e: HTMLElement): boolean {
    return (e.offsetWidth < e.scrollWidth);
  }
}

