import { EMPTY, Subject, defer, exhaustMap, fromEvent, map, merge, of, shareReplay, switchMap, takeUntil, tap, timer } from 'rxjs';
import type { Observable } from 'rxjs';

const INTERVAL = 5 * 60 * 1000;

// A hidden tab may miss its first tick or several later ones. Check the
// deadline when it returns instead of restarting the entire five-minute wait.
export function visibleSnapshot<T>(
  browser: boolean,
  read: () => Observable<T>,
  refresh$: Observable<unknown> = EMPTY,
  usable: (value: T) => boolean = value => value !== null && value !== undefined,
  recheck?: () => Observable<T>
): Observable<T> {
  return defer(() => {
    if (!browser) { return read(); }

    let due = 0;
    let retryAfter = 0;
    let pending = false;
    const reschedule = new Subject<void>();
    const offline$ = fromEvent(window, 'offline');
    return merge(
      of('initial'),
      reschedule.pipe(map(() => 'recheck')),
      fromEvent(document, 'visibilitychange').pipe(map(() => 'visibility')),
      fromEvent(window, 'online').pipe(map(() => 'online')),
      offline$.pipe(map(() => 'offline')),
      refresh$.pipe(map(() => 'manual'))
    ).pipe(
      switchMap(reason => {
        if (reason === 'offline' || document.hidden || navigator.onLine === false) { return EMPTY; }
        // Manual retries bypass freshness. A restored connection retries failed
        // reads immediately, but returning to the tab respects a brief cooldown.
        const deadline = reason === 'visibility' || reason === 'recheck' ? Math.max(due, retryAfter) : due;
        const delay = reason === 'manual' ? 0 : Math.max(0, Math.min(INTERVAL, deadline - Date.now()));
        return timer(delay, INTERVAL);
      }),
      // Changing tabs reschedules the timer without restarting in-flight work.
      exhaustMap(() => {
        const expires = Date.now() + INTERVAL;
        const checking = pending && !!recheck;
        return (checking ? recheck() : read()).pipe(
          takeUntil(offline$),
          tap(value => {
            // A failed follow-up exhausts this cycle. Rapid focus changes
            // must not create a new series of requests during an outage.
            due = checking || usable(value) ? expires : 0;
            retryAfter = due ? 0 : Date.now() + 15000;
            pending = !due && !!recheck;
            if (pending) { reschedule.next(); }
          })
        );
      })
    );
  }).pipe(shareReplay({ bufferSize: 1, refCount: true }));
}
