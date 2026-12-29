import type { ApiService } from '@app/services/api.service';
import { Observable, catchError, map, of, startWith, switchMap, timeout } from 'rxjs';
import { blockHistory, rangeFees } from './explorer-stats';

// The testnet does not index historical fiat prices or per-block fee samples.
// Use the independent block timeline first, then verify the exact fee range.
export function testnetDay(api: ApiService): Observable<ReturnType<typeof blockHistory>> {
  return api.getHistoricalBlockSizesAndWeights$('24h').pipe(
    map(({ body }) => blockHistory((body?.sizes ?? []).map(({ avgHeight, timestamp }) =>
      ({ avgHeight, timestamp, avgFees: null })))),
    switchMap(history => {
      if (!history || history.approximate) { return of(history); }
      return api.getRewardStats$(history.blocks.length).pipe(
        timeout(8000),
        map(stats => ({ ...history, fees: rangeFees(history.blocks, stats) })),
        catchError(() => of(history)),
        startWith(history)
      );
    })
  );
}
