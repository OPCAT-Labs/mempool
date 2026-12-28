import { catchError, map, switchMap, throwError, timeout, TimeoutError, timer } from 'rxjs';
import type { Observable } from 'rxjs';

// Both networks return HTTP 200 with {code: 0, data: null} for an unindexed
// asset. A broken response or a missing HTTP route is not evidence of absence.
export class AssetNotIndexed extends Error {}

export function readAsset<T>(source: Observable<T>): Observable<T> {
  return source.pipe(
    // One shared deadline. A fast gateway failure leaves more time for
    // the next read, while a hung first attempt still gets cut off early.
    timeout({ first: 9500 }),
    catchError(error => {
      if (error instanceof TimeoutError || error?.status === 0 || error?.status === 408 || error?.status >= 500) {
        return timer(500).pipe(switchMap(() => source));
      }
      return throwError(() => error);
    }),
    timeout({ first: 19500 }),
    map(value => {
      if (value === null) { throw new AssetNotIndexed(); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error('Invalid asset response'); }
      return value;
    })
  );
}
