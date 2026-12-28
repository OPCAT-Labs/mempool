import { EMPTY, Observable, catchError, defer, distinctUntilChanged, exhaustMap, map, merge, of, skip, startWith, switchMap, timeout } from 'rxjs';

const ranges = ['24h', '3d', '1w', '1m', '3m', '6m', '1y', '2y', '3y', 'all'] as const;
export type MiningPeriod = typeof ranges[number];

export function periodsFrom(first: MiningPeriod): string[] {
  return ranges.slice(ranges.indexOf(first));
}

interface ChartRequest {
  fragment: Observable<string | null>;
  ranges: readonly string[];
  initial: string;
  retry: Observable<void>;
  tip?: Observable<number>;
}

/** Route changes supersede an in-flight read. A replayed tip is the starting
 * height, not a new block. Refreshes never race the initial request. */
export function miningReads<T>(request: ChartRequest, read: (period: string) => Observable<T>): Observable<
  { period: string; state: 'loading' | 'error' } | { period: string; state: 'ready'; result: T }
> {
  const blocks = request.tip?.pipe(distinctUntilChanged(), skip(1)) ?? EMPTY;
  return request.fragment.pipe(
    map(value => request.ranges.includes(value) ? value : request.initial),
    distinctUntilChanged(),
    switchMap(period => merge(request.retry, blocks).pipe(
      startWith(null),
      exhaustMap(() => defer(() => read(period)).pipe(
        timeout({ first: 20000 }),
        map(result => ({ period, state: 'ready' as const, result })),
        catchError(() => of({ period, state: 'error' as const })),
        startWith({ period, state: 'loading' as const }),
      )),
    )),
  );
}
