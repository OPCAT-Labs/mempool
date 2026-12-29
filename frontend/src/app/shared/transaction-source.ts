import type { Transaction } from '@interfaces/electrs.interface';
import { Observable, catchError, defer, filter, map, merge, of, share, takeUntil, timeout } from 'rxjs';

export function matchesTransaction(tx: Transaction, id: string): boolean {
  return typeof tx?.txid === 'string' && /^[a-f0-9]{64}$/i.test(tx.txid) &&
    tx.txid.toLowerCase() === id.toLowerCase();
}

// Detail panels read inputs, outputs and confirmation state. A partial
// mempool summary can carry the right ID but is not a complete transaction.
function detail(tx: Transaction, id: string): Transaction | null {
  if (!matchesTransaction(tx, id) || !Array.isArray(tx.vin) || !Array.isArray(tx.vout) ||
      typeof tx.status?.confirmed !== 'boolean') {
    return null;
  }
  return tx.txid === id ? tx : { ...tx, txid: id };
}

export function transactionSource(
  id: string, cached: Transaction | null, read: () => Observable<Transaction>,
  updates: Observable<Transaction>, failed: (error: unknown) => Observable<null>
): Observable<Transaction | null> {
  if (!/^[a-f0-9]{64}$/.test(id)) { return failed(new Error('Invalid transaction ID')); }
  // Address tracking shares this socket. Only a complete record for the
  // current route may supersede the in-flight HTTP lookup.
  const incoming = updates.pipe(
    map(tx => detail(tx, id)),
    filter((tx): tx is Transaction => !!tx),
    share()
  );
  const saved = detail(cached, id);
  const initial = saved && saved.fee !== -1 ? of(saved) : defer(read).pipe(
    timeout(20000),
    map(tx => {
      const record = detail(tx, id);
      if (!record) { throw new Error('Unexpected transaction response'); }
      return record;
    }),
    catchError(failed)
  );
  return merge(incoming, initial.pipe(takeUntil(incoming)));
}

export function cachedTransaction(
  id: string, read: Observable<Transaction>, reset: Observable<void>
): Observable<Transaction | null> {
  if (!/^[a-f0-9]{64}$/.test(id)) { return of(null); }
  // Keep failures local to this lookup so a reused view can retry another ID.
  return read.pipe(
    timeout(8000),
    map(tx => detail(tx, id)),
    catchError(() => of(null)),
    takeUntil(reset)
  );
}
