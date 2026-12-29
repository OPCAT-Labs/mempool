import { visibleSnapshot } from '@app/shared/visible-snapshot';
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Subject, catchError, combineLatest, map, of, retry, startWith, timeout } from 'rxjs';
import { ApiService } from './api.service';
import { StateService } from './state.service';
import { compareHashrates } from '@app/shared/hashrate-share';
import type { PoolsStats } from '@interfaces/node-api.interface';

@Injectable({ providedIn: 'root' })
export class HashrateReferenceService {
  private readonly api = inject(ApiService);
  private readonly http = inject(HttpClient);
  private readonly state = inject(StateService);
  readonly refresh = new Subject<void>();

  // Keep each pair in one refresh cycle. A slow or unavailable BTC endpoint
  // must never block the local rate or substitute the previous cycle's BTC rate.
  // The BTC rate comes from mempool.space through server-simple.js (cached there).
  readonly day$ = visibleSnapshot(
    this.state.isBrowser,
    () => {
      const local = this.api.listPools$('24h').pipe(
        map(response => response.body as PoolsStats),
        timeout(20000), retry({ count: 1, delay: 500 }), catchError(() => of(null))
      );
      const btc = this.state.isBrowser && !this.state.network
        ? this.http.get<Pick<PoolsStats, 'lastEstimatedHashrate'>>('/api/v1/btc-reference/pools/24h').pipe(
            timeout(8500), retry({ count: 1, delay: 500 }), catchError(() => of(null)), startWith(undefined)
          )
        : of(null);
      return combineLatest([local, btc]).pipe(
        map(([pools, reference]) => ({
          pools,
          pending: reference === undefined,
          ...compareHashrates(pools?.lastEstimatedHashrate, reference?.lastEstimatedHashrate),
        }))
      );
    },
    this.refresh,
    data => !!data.pools && data.local !== null && (!!this.state.network || data.bitcoin !== null)
  );
}
