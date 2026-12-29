import { hashrateScale } from '@app/shared/hashrate-share';
import type { HttpResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { filter, map, tap } from 'rxjs/operators';
import { PoolsStats, SinglePoolStats } from '@interfaces/node-api.interface';
import { ApiService } from '@app/services/api.service';
import { StateService } from '@app/services/state.service';
import { StorageService } from '@app/services/storage.service';

export interface MiningUnits {
  hashrateDivider: number;
  hashrateUnit: string;
}

export interface MiningStats {
  lastEstimatedHashrate: number;
  lastEstimatedHashrate3d: number;
  lastEstimatedHashrate1w: number;
  blockCount: number;
  totalEmptyBlock: number;
  totalEmptyBlockRatio: string;
  pools: SinglePoolStats[];
  miningUnits: MiningUnits;
  totalBlockCount: number;
}

@Injectable({
  providedIn: 'root'
})
export class MiningService {
  cache: {
    [interval: string]: {
      height: number;
      lastUpdated: number;
      data: MiningStats;
    }
  } = {};
  poolsData: SinglePoolStats[] = [];

  constructor(
    private stateService: StateService,
    private apiService: ApiService,
    private storageService: StorageService,
  ) {
    this.stateService.networkChanged$.subscribe(() => this.clearCache());
  }

  /**
   * Generate pool ranking stats
   */
  public getMiningStats(interval: string): Observable<MiningStats> {
    // A network change replaces the whole cache. A late response from an
    // earlier visit must not populate this network, even after a round trip.
    const cache = this.cache;
    const height = this.stateService.latestBlockHeight;
    const entry = cache[interval];
    if (entry && entry.height === height && entry.lastUpdated > Date.now() - 300000) {
      return of(entry.data);
    }
    return this.apiService.listPools$(interval).pipe(
      filter(() => cache === this.cache),
      map(response => this.generateMiningStats(response)),
      tap(stats => {
        if (height === this.stateService.latestBlockHeight) {
          cache[interval] = { height, lastUpdated: Date.now(), data: stats };
        }
      })
    );
  }

  /**
   * Get names and slugs of all pools
   */
  public getPools(): Observable<any[]> {
    const cache = this.cache;
    return this.poolsData.length ? of(this.poolsData) : this.apiService.listPools$(undefined).pipe(
      filter(() => cache === this.cache),
      map(response => response.body),
      tap(pools => { this.poolsData = pools; }),
    );
  }

  /**
   * Get the default selection timespan, cap with `min`
   */
  public getDefaultTimespan(min: string): string {
    const timespans = [
      '24h', '3d', '1w', '1m', '3m', '6m', '1y', '2y', '3y', 'all'
    ];
    const preference = this.storageService.getValue('miningWindowPreference') ?? '1w';
    if (timespans.indexOf(preference) < timespans.indexOf(min)) {
      return min;
    }
    return preference;
  }

  private generateMiningStats(response: HttpResponse<PoolsStats>): MiningStats {
    const stats = response.body;
    const validCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
    if (!validCount(stats?.blockCount) || !Array.isArray(stats.pools) ||
        stats.pools.some(pool => !validCount(pool?.blockCount) || pool.blockCount > stats.blockCount ||
          typeof pool.name !== 'string' || typeof pool.slug !== 'string')) {
      throw new Error('Invalid mining statistics');
    }
    const estimates = [stats.lastEstimatedHashrate, stats.lastEstimatedHashrate3d, stats.lastEstimatedHashrate1w];
    const validRate = (rate: number): boolean => Number.isFinite(rate) && rate >= 0;
    const miningUnits = hashrateScale(estimates.find(value => validRate(value) && value > 0) ?? 0);
    const rate = (value: number, share = 1): number =>
      validRate(value) ? value / miningUnits.hashrateDivider * share : null;
    const ratio = (empty: number, count: number): string =>
      validCount(empty) && count > 0 ? (empty / count * 100).toFixed(2) : '—';
    const pools = stats.pools.map(pool => {
      const share = stats.blockCount ? pool.blockCount / stats.blockCount : 0;
      const emptyBlocks = validCount(pool.emptyBlocks) && pool.emptyBlocks <= pool.blockCount ? pool.emptyBlocks : null;
      return {
        ...pool,
        emptyBlocks,
        share: Number((share * 100).toFixed(2)),
        lastEstimatedHashrate: rate(stats.lastEstimatedHashrate, share),
        lastEstimatedHashrate3d: rate(stats.lastEstimatedHashrate3d, share),
        lastEstimatedHashrate1w: rate(stats.lastEstimatedHashrate1w, share),
        emptyBlockRatio: ratio(emptyBlocks, pool.blockCount),
        logo: '/resources/mining-pools/' + pool.slug + '.svg',
      };
    });
    const totalEmptyBlock = pools.every(pool => pool.emptyBlocks !== null)
      ? pools.reduce((sum, pool) => sum + pool.emptyBlocks, 0) : null;
    const total = Number(response.headers.get('x-total-count'));
    return {
      lastEstimatedHashrate: rate(stats.lastEstimatedHashrate),
      lastEstimatedHashrate3d: rate(stats.lastEstimatedHashrate3d),
      lastEstimatedHashrate1w: rate(stats.lastEstimatedHashrate1w),
      blockCount: stats.blockCount,
      totalEmptyBlock,
      totalEmptyBlockRatio: ratio(totalEmptyBlock, stats.blockCount),
      pools,
      miningUnits,
      totalBlockCount: validCount(total) && total > 0 ? total : Math.max(stats.blockCount, this.stateService.latestBlockHeight),
    };
  }

  private clearCache(): void {
    this.cache = {};
    this.poolsData = [];
  }
}
