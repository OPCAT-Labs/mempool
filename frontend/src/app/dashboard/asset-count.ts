import { EMPTY, TimeoutError, catchError, defer, finalize, map, of, retry, scan, startWith, switchMap, throwError, timeout, timer } from 'rxjs';
import type { Observable } from 'rxjs';
import { visibleSnapshot } from '../shared/visible-snapshot';
import { savedCount } from './count-memory';
import { retryAt } from './home-health';

interface Count {
  total: number | null;
  at: number | null;
  stale: boolean;
  failed: boolean;
  until: number;
}

function transient(error: {status?: number}): boolean {
  return error instanceof TimeoutError || error?.status === 0 || error?.status === 408 || error?.status >= 500;
}

// Revalidate immediately even on a cache hit. A failed read never extends
// the timestamp of a good reading, or replaces a valid zero with a dash.
export function assetCount(
  browser: boolean, load: () => Observable<{ total: number }>, key: string,
  refresh$: Observable<unknown> = EMPTY, busy: (value: boolean) => void = () => undefined
): Observable<Count> {
  let storage: Storage | null = null;
  try { if (browser) { storage = window.sessionStorage; } } catch { /* Wallet privacy mode. */ }
  const saved = storage ? savedCount(storage, key, Date.now()) : null;
  const initial: Count = { total: saved?.total ?? null, at: saved?.at ?? null, stale: !!saved, failed: false, until: 0 };
  let notBefore = 0;
  const failed = { total: null as number | null, retryable: false };
  const read = (attempts: number): Observable<{total: number | null; retryable: boolean}> => defer(() => {
    const remaining = notBefore - Date.now();
    if (remaining > 0) {
      return timer(Math.min(remaining, 2147483647)).pipe(
        switchMap(() => browser && document.hidden ? of(failed) : read(0))
      );
    }
    busy(true);
    return defer(load).pipe(
      timeout(10000),
      retry({
        count: attempts,
        delay: error => transient(error) && (!browser || !document.hidden) &&
          !retryAt(error?.headers?.get('Retry-After'), Date.now()) ? timer(600) : throwError(() => error),
      }),
      map(data => {
        const total = Number.isSafeInteger(data?.total) && data.total >= 0 ? data.total : null;
        return { total, retryable: total === null };
      }),
      catchError(error => {
        notBefore = retryAt(error?.headers?.get('Retry-After'), Date.now()) || (error?.status === 429 ? Date.now() + 15000 : 0);
        return of({ total: null, retryable: transient(error) || error?.status === 429 });
      }),
      finalize(() => busy(false))
    );
  });

  return visibleSnapshot(browser, () => read(1), refresh$, reading => !reading.retryable, () => read(0)).pipe(
    scan((previous: Count, {total}): Count => {
      if (total === null) { return { ...previous, stale: previous.total !== null, failed: true, until: notBefore }; }
      const reading = { total, at: Date.now() };
      try { storage?.setItem(key, JSON.stringify(reading)); } catch { /* Storage is optional. */ }
      return { ...reading, stale: false, failed: false, until: 0 };
    }, initial),
    startWith(initial)
  );
}
