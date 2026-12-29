import { SampleReader } from '../graphs/sample-reader';
import { saveCsv } from '../block/save-csv';
import type { echarts } from '@app/graphs/echarts';
import { averageWidth, durationLabels, flowWindow } from '../graphs/graph-series';
import { Component, DestroyRef, HostListener, LOCALE_ID, OnInit, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Observable, Subject, catchError, distinctUntilChanged, map, merge, of, switchMap, timeout } from 'rxjs';
import { OptimizedMempoolStats } from '@interfaces/node-api.interface';
import { WebsocketService } from '@app/services/websocket.service';
import { ApiService } from '@app/services/api.service';
import { StateService } from '@app/services/state.service';
import { SeoService } from '@app/services/seo.service';
import { StorageService } from '@app/services/storage.service';
import { appendLiveSample, normalizeSnapshots } from '@app/shared/mempool-series';
import { feeLevels } from '@app/app.constants';
import { MempoolGraphComponent } from '@components/mempool-graph/mempool-graph.component';
import { IncomingTransactionsGraphComponent } from '@components/incoming-transactions-graph/incoming-transactions-graph.component';

@Component({
  selector: 'app-statistics',
  templateUrl: './statistics.component.html',
  styleUrls: ['./statistics.component.scss']
})
export class StatisticsComponent implements OnInit {
  @ViewChild('mempoolgraph') mempoolGraph: MempoolGraphComponent;
  @ViewChild('incominggraph') incomingGraph: IncomingTransactionsGraphComponent;
  private readonly destroyRef = inject(DestroyRef);
  private readonly loaders: Record<string, () => Observable<OptimizedMempoolStats[]>> = {
    '2h': () => this.apiService.list2HStatistics$(),
    '24h': () => this.apiService.list24HStatistics$(),
    '1w': () => this.apiService.list1WStatistics$(),
    '1m': () => this.apiService.list1MStatistics$(),
    '3m': () => this.apiService.list3MStatistics$(),
    '6m': () => this.apiService.list6MStatistics$(),
    '1y': () => this.apiService.list1YStatistics$(),
    '2y': () => this.apiService.list2YStatistics$(),
    '3y': () => this.apiService.list3YStatistics$(),
    '4y': () => this.apiService.list4YStatistics$(),
    all: () => this.apiService.listAllTimeStatistics$(),
  };
  readonly periods = Object.keys(this.loaders);
  readonly duration = durationLabels(inject(LOCALE_ID), this.periods);
  readonly connection$ = this.stateService.connectionState$;
  private pending: OptimizedMempoolStats[] = [];
  sampleFormat = 'short';
  windowWidth = 10;
  cap: number | null = null;
  readonly retry = new Subject<void>();
  private threshold = 0;
  reader = new SampleReader();
  utc = false;
  readerOpen = false;
  clipped = 0;
  partial = false;
  discarded = 0;
  get feeIndex(): number { return this.threshold; }
  set feeIndex(value: number) {
    this.threshold = value;
    if (this.mempoolStats.length) { this.reader.update(this.mempoolStats, value, this.windowWidth); }
  }

  readPoint(event: MouseEvent, chart: echarts.ECharts): void {
    if (!chart || chart.isDisposed()) { return; }
    const bounds = chart.getDom().getBoundingClientRect();
    const point = [event.clientX - bounds.left, event.clientY - bounds.top];
    if (!chart.containPixel({ gridIndex: 0 }, point)) { return; }
    const mark = chart.convertFromPixel({ gridIndex: 0 }, point);
    if (mark) {
      this.reader.nearest(mark[0] / 1000);
      this.readerOpen = true;
    }
  }

  exportData(): void {
    const network = this.stateService.isAnyTestnet() ? 'testnet' : 'mainnet';
    const threshold = this.feeIndex ? feeLevels[this.feeIndex] / (this.stateService.isLiquid() ? 10 : 1) : 0;
    const table = this.reader.exportRows(threshold);
    saveCsv('opcat-' + network + '-mempool-' + this.timespan + '-' + table[1][1] + '-' +
      table[table.length - 1][1] + '.csv', table);
  }
  maxFeeIndex = 0;
  timespan = '2h';
  isLoading = true;
  loadFailed = false;
  showCount = false;
  inverted = false;
  outlierCappingEnabled = false;
  chartHeight = 328;
  get latestSize(): number {
    return this.mempoolStats[0]?.vsizes.slice(this.feeIndex).reduce((sum, value) => sum + value, 0) ?? 0;
  }
  mempoolStats: OptimizedMempoolStats[] = [];
  mempoolTransactionsWeightPerSecondData: { labels: number[]; series: number[][][] };

  constructor(
    private route: ActivatedRoute,
    private websocketService: WebsocketService,
    private apiService: ApiService,
    private stateService: StateService,
    private seoService: SeoService,
    private storageService: StorageService,
  ) { }

  @HostListener('window:resize')
  fitChart(): void {
    this.chartHeight = this.stateService.isBrowser && window.innerWidth < 641 ? 223 : 328;
  }

  @HostListener('window:online')
  reconnect(): void {
    if (this.loadFailed && !this.isLoading) { this.retry.next(); }
  }

  get feeLabel(): string {
    if (!this.feeIndex) { return $localize`:@@dfc3c34e182ea73c5d784ff7c8135f087992dac1:All`; }
    const value = feeLevels[this.feeIndex];
    return (this.stateService.isLiquid() ? (value / 10).toFixed(1) : value) + ' sat/B';
  }

  ngOnInit(): void {
    this.fitChart();
    this.inverted = this.storageService.getValue('inverted-graph') === 'true';
    this.outlierCappingEnabled = this.storageService.getValue('cap-outliers') === 'true';
    this.seoService.setTitle($localize`:@@5d4f792f048fcaa6df5948575d7cb325c9393383:Graphs`);
    this.seoService.setDescription($localize`:@@meta.description.bitcoin.graphs.mempool:See mempool size (in MB) and transactions per second (in B/s) visualized over time.`);

    // The URL drives both the selection and the request, including browser Back.
    const period$ = this.route.fragment.pipe(
      map(value => this.periods.includes(value) ? value : '2h'),
      distinctUntilChanged(),
    );
    merge(period$, this.retry.pipe(map(() => this.timespan))).pipe(
      switchMap(period => {
        const fallback = this.partial && period === this.timespan ? this.mempoolStats : [];
        this.timespan = period;
        this.storageService.setValue('graphWindowPreference', period);
        this.isLoading = true;
        this.loadFailed = false;
        this.pending = fallback;
        this.partial = false;
        this.discarded = 0;
        this.reader = new SampleReader();
        this.mempoolStats = [];
        this.mempoolTransactionsWeightPerSecondData = null;
        this.maxFeeIndex = 0;
        this.websocketService.want(period === '2h' ? ['blocks', 'live-2h-chart'] : ['blocks']);
        return this.loaders[period]().pipe(
          timeout({ first: 20000 }),
          map(raw => {
            const normalized = normalizeSnapshots(raw);
            this.discarded = Array.isArray(raw) ? raw.length - normalized.length : 0;
            return normalized;
          }),
          catchError(() => of([])),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((rows: OptimizedMempoolStats[]) => {
      // A slow history request must not discard newer socket samples.
      // For matching timestamps the live correction wins.
      if (!rows.length && this.pending.length) {
        this.partial = true;
        rows = this.pending;
      } else if (this.pending.length) {
        const newest = Math.max(rows[0].added, this.pending[0].added);
        rows = normalizeSnapshots([...this.pending, ...rows]).filter(row => row.added >= newest - 7200);
      }
      this.pending = [];
      this.isLoading = false;
      this.loadFailed = !rows?.length;
      if (this.loadFailed) {
        this.mempoolStats = [];
        this.maxFeeIndex = this.feeIndex = 0;
        this.mempoolTransactionsWeightPerSecondData = null;
      } else {
        this.updateCharts(rows);
      }
    });

    this.stateService.live2Chart$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(row => {
      if (this.timespan !== '2h') { return; }
      if (this.isLoading) {
        this.pending = appendLiveSample(this.pending, row);
        return;
      }
      const next = appendLiveSample(this.mempoolStats, row);
      if (next !== this.mempoolStats) {
        if (this.loadFailed) { this.partial = true; this.loadFailed = false; }
        this.updateCharts(next);
      }
    });
  }

  private updateCharts(rows: OptimizedMempoolStats[]): void {
    this.mempoolStats = rows;
    const currentDay = new Date(rows[0].added * 1000).toDateString() === new Date().toDateString();
    this.sampleFormat = this.timespan === '2h' && currentDay ? 'HH:mm:ss' : 'short';
    this.windowWidth = averageWidth(rows.length);
    this.updateCap();
    const ordered = rows.slice().reverse();
    // The chart folds smaller high-fee samples into the last visible band.
    let max = feeLevels.length - 1;
    while (max > 0 && !rows.some(row => row.vsizes[max] >= 100000)) { max--; }
    this.maxFeeIndex = max;
    this.feeIndex = Math.min(this.feeIndex, max);
    this.mempoolTransactionsWeightPerSecondData = {
      labels: ordered.map(row => row.added),
      series: [ordered.map(row => [row.added * 1000, row.vbytes_per_second])],
    };
  }

  private updateCap(): void {
    this.cap = this.outlierCappingEnabled ? flowWindow(this.mempoolStats.map(row => row.vbytes_per_second)) : null;
    this.clipped = this.cap ? this.mempoolStats.filter(row => row.vbytes_per_second > this.cap).length : 0;
  }

  invertGraph(): void {
    this.inverted = !this.inverted;
    this.storageService.setValue('inverted-graph', this.inverted);
  }

  onOutlierToggleChange(event: Event): void {
    this.outlierCappingEnabled = (event.target as HTMLInputElement).checked;
    this.updateCap();
    this.storageService.setValue('cap-outliers', this.outlierCappingEnabled);
  }

  onSaveChart(name: 'mempool' | 'incoming'): void {
    const graph = name === 'mempool' ? this.mempoolGraph : this.incomingGraph;
    if (graph?.chartInstance && !this.isLoading) { graph.onSaveChart(this.timespan); }
  }
}
