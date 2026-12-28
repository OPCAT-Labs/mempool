import { ChangeDetectionStrategy, Component, inject, LOCALE_ID } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { catchError, combineLatest, distinctUntilChanged, EMPTY, filter, finalize, fromEvent, map, of, shareReplay, startWith, Subject, switchMap, tap } from 'rxjs';
import { ApiService } from '@app/services/api.service';
import { MiningService } from '@app/services/mining.service';
import { SeoService } from '@app/services/seo.service';
import { StateService } from '@app/services/state.service';
import { WebsocketService } from '@app/services/websocket.service';
import { userTxCount } from '@app/shared/block-count';
import { displayHashrate } from '@app/shared/hashrate-share';
import { parentHeight } from '@app/shared/parent-height';
import { parentCoinbase } from '@app/shared/parent-coinbase';
import { BlockExtended } from '@interfaces/node-api.interface';
import { poolChart } from './pool-chart';
import { Activity, loadedBlocks, PoolAction, poolAmount, poolInfo, poolPage, poolReads, poolSlug } from './pool-data';
import { PoolBlockRow, PoolOrder, poolCsv, poolDelta, poolReview } from './pool-review';

type PoolView = ReturnType<typeof loadedBlocks<PoolBlockRow>> & ReturnType<typeof poolReview> & { missing: boolean };

@Component({
  selector: 'app-pool',
  templateUrl: './pool.component.html',
  styleUrls: ['./pool.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PoolComponent {
  private readonly api = inject(ApiService);
  private readonly seo = inject(SeoService);
  private readonly locale = inject(LOCALE_ID);
  private readonly socket = inject(WebsocketService);
  private readonly mining = inject(MiningService);
  private readonly state = inject(StateService);
  readonly testnet = this.state.isAnyTestnet();
  readonly auditAvailable = this.state.env.AUDIT;
  readonly Math = Math;
  readonly chartInitOptions = { renderer: 'svg' };
  readonly integers = new Intl.NumberFormat(this.locale);
  activity: Activity = 'all';
  query = '';
  private slug = '';
  order: PoolOrder = 'height';
  asc = false;
  review = false;
  baseline?: PoolBlockRow;
  other?: PoolBlockRow;
  readonly delta = poolDelta;
  readonly signed = new Intl.NumberFormat(this.locale, { signDisplay: 'exceptZero' });

  format(n: bigint | null): string {
    return n === null ? '—' : this.signed.format(n);
  }

  sort(key: PoolOrder): void {
    this.asc = this.order === key && !this.asc;
    this.order = key;
  }

  direction(key: PoolOrder): string {
    return this.order !== key ? 'none' : this.asc ? 'ascending' : 'descending';
  }

  toggle(rows: PoolBlockRow[]): void {
    this.review = !this.review;
    this.baseline = this.review ? rows[0] : undefined;
    this.other = this.review ? rows[1] : undefined;
  }

  swap(): void {
    if (this.other) { [this.baseline, this.other] = [this.other, this.baseline]; }
  }

  step(rows: PoolBlockRow[], move: number): void {
    if (rows.length < 3) { return; }
    let index = rows.indexOf(this.other);
    do {
      index = (index + move + rows.length) % rows.length;
    } while (rows[index] === this.baseline);
    this.other = rows[index];
  }


  resetFilter(): void {
    this.activity = 'all';
    this.query = '';
    this.order = 'height';
    this.asc = false;
  }

  exportRows(rows: PoolBlockRow[], csv = false): void {
    if (!rows.length) { return; }
    const file = document.createElement('a');
    const network = this.state.network || 'mainnet';
    const data = csv ? poolCsv(rows, network, this.slug) : JSON.stringify({
      network, pool: this.slug, scope: 'filtered-loaded-blocks', activity: this.activity,
      blocks: rows.map(row => ({
        id: row.id, height: row.height, timestampMs: row.time, userTransactions: row.transactions,
        feesSat: row.feeSat, bytes: row.bytes, btcCandidateHeight: row.candidate,
      })),
    }, null, 2);
    file.href = URL.createObjectURL(new Blob([data], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' }));
    file.download = [network, this.slug, rows[0].height, rows[rows.length - 1].height].join('-') + (csv ? '.csv' : '.json');
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 1000);
  }

  private readonly unknown = $localize`:@@e5d8bb389c702588877f039d72178f219453a72d:Unknown`;
  private readonly online$ = this.state.isBrowser ? fromEvent(window, 'online') : EMPTY;
  private readonly slugs$ = inject(ActivatedRoute).paramMap.pipe(
    map(params => params.get('slug') ?? ''),
    distinctUntilChanged(),
    tap(slug => {
      this.slug = slug;
      this.resetFilter();
      this.review = false;
      this.baseline = this.other = undefined;
      this.previousView = undefined;
      this.seo.setTitle($localize`:@@pool.detail:Mining pool`);
      this.seo.setDescription($localize`:@@pool.description:Explore pool hashrate, block share and fees earned on OP_CAT Layer.`);
    }),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  readonly summaryActions = new Subject<PoolAction>();
  readonly chartActions = new Subject<PoolAction>();
  readonly blockActions = new Subject<PoolAction>();

  readonly summary$ = poolReads(this.slugs$, this.summaryActions, this.online$, slug =>
    this.api.getPoolStats$(poolSlug(slug)).pipe(map(stats => {
      const info = poolInfo(stats, slug);
      const name = info.unknown ? this.unknown : info.name;
      this.seo.setTitle(name);
      return {
        ...info, stats, name,
        logo: this.state.networkPrefix + '/resources/mining-pools/' + slug + '.svg',
        total: info.total === null ? null : this.integers.format(info.total),
        rate: Number.isFinite(stats.estimatedHashrate) ? displayHashrate(stats.estimatedHashrate / 1e18) : null,
      };
    })),
  );

  readonly history$ = poolReads(this.slugs$, this.chartActions, this.online$, slug =>
    this.api.getPoolHashrate$(poolSlug(slug)).pipe(map(rows =>
      poolChart(rows, this.locale, this.state.isBrowser && window.innerWidth <= 767))),
  );

  private blockRow(block: BlockExtended): PoolBlockRow {
    const fees = poolAmount(block.extras?.totalFees);
    const validTime = Number.isSafeInteger(block.timestamp) && block.timestamp > 0 && block.timestamp <= 0xffffffff;
    const health = block.extras?.matchRate;
    return {
      id: block.id, height: block.height,
      time: validTime ? block.timestamp * 1000 : null,
      candidate: this.testnet ? null : parentHeight(parentCoinbase(block)),
      transactions: userTxCount(block),
      feeSat: fees?.toString() ?? null,
      fees: fees === null ? null : this.integers.format(fees),
      bytes: Number.isSafeInteger(block.size) && block.size > 0 ? block.size : null,
      health: Number.isFinite(health) && health >= 0 && health <= 100 ? health : null,
    };
  }

  private previousView?: {
    rows: PoolBlockRow[]; query: string; activity: Activity; order: PoolOrder; asc: boolean; view: PoolView;
  };

  filtered(rows: PoolBlockRow[], activity: Activity, query: string): PoolView {
    // Pages are appended immutably. Reuse the precise totals until the page
    // or filter changes, including during pagination and retry.
    const previous = this.previousView;
    if (previous?.rows === rows && previous.activity === activity && previous.query === query &&
        previous.order === this.order && previous.asc === this.asc) {
      return previous.view;
    }
    const matches = loadedBlocks(rows, activity, query);
    const view: PoolView = {
      ...matches, ...poolReview(matches.rows, this.order, this.asc),
      missing: rows.some(row => row.transactions === null || row.feeSat === null),
    };
    // A new page is appended immutably. Preserve a compared pair by row
    // identity, never by rank. A filtered-out block must not affect a delta.
    if (this.review) {
      if (!view.sorted.includes(this.baseline)) { this.baseline = view.sorted[0]; }
      if (!view.sorted.includes(this.other) || this.other === this.baseline) {
        this.other = view.sorted.find(row => row !== this.baseline);
      }
    }
    this.previousView = { rows, activity, query, order: this.order, asc: this.asc, view };
    return view;
  }

  readonly blocks$ = poolReads<{ rows: PoolBlockRow[]; more: boolean }>(
    this.slugs$, this.blockActions, this.online$, (slug, previous) => {
      const rows = previous?.rows ?? [];
      const cursor = rows[rows.length - 1]?.height;
      return this.api.getPoolBlocks$(poolSlug(slug), cursor).pipe(map(data => {
        const page = poolPage(data, cursor, rows);
        return {
          rows: rows.concat(page.map(block => this.blockRow(block))),
          more: page.length > 0 && page[page.length - 1].height > 0,
        };
      }));
    }, previous => previous.more,
  );

  // Optional services are not enabled on OP_CAT. Keep these consumers isolated
  // so their failures cannot prevent a successful pool read from rendering.
  readonly oobFees$ = this.state.env.PUBLIC_ACCELERATIONS && !this.state.network
    ? this.slugs$.pipe(switchMap(slug => combineLatest([
        this.api.getAccelerationTotals$(slug, '1w'),
        this.api.getAccelerationTotals$(slug, '1m'),
        this.api.getAccelerationTotals$(slug),
      ]).pipe(filter(totals => totals[2]?.count > 0), catchError(() => of(null)), startWith(null))))
    : EMPTY;

  readonly job$ = this.state.env.STRATUM_ENABLED ? this.summary$.pipe(
    switchMap(section => {
      const id = section.data?.stats.pool.unique_id;
      if (id === undefined || id === null) { return of(null); }
      this.socket.startTrackStratum(id);
      return this.state.stratumJobs$.pipe(
        map(jobs => jobs[id] ?? null),
        finalize(() => this.socket.stopTrackStratum()),
      );
    }),
  ) : EMPTY;

  readonly expectedBlockTime$ = this.state.env.STRATUM_ENABLED ? combineLatest([
    this.mining.getMiningStats('1w'), this.summary$, this.state.difficultyAdjustment$,
  ]).pipe(
    map(([network, section, da]) => {
      const rate = section.data?.stats.estimatedHashrate;
      const share = rate / (network.lastEstimatedHashrate * network.miningUnits.hashrateDivider);
      return Number.isFinite(share) && share > 0 ? da.timeAvg / share + Date.now() + da.timeOffset : null;
    }),
    catchError(() => of(null)),
  ) : EMPTY;

  reverseHash(hash: string): string {
    return hash.match(/../g).reverse().join('');
  }
}
