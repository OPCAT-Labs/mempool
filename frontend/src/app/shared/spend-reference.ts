import type { Outspend, Status, Transaction, Vout } from '@app/interfaces/electrs.interface';
import { Observable, catchError, defaultIfEmpty, defer, distinctUntilChanged, from, map, merge, mergeMap, of, scan, startWith, switchMap, timeout } from 'rxjs';

// A negative answer with a spending transaction or input is contradictory.
export function hasSpendReference(row: Outspend | undefined): boolean {
  return (row?.txid !== undefined && row.txid !== null) || (row?.vin !== undefined && row.vin !== null);
}

export type OutputSpend = { spent: false; txid?: never; vin?: never; status?: never } | { spent: true; txid: string; vin: number; status?: Status };
export type OutputStates = (OutputSpend | undefined)[];
export interface OutputSnapshot { rows: OutputStates; loading: boolean; }
type ReadBatch = (ids: string[]) => Observable<Outspend[][]>;

export function spendable(output: Vout): boolean {
  return !!output && output.scriptpubkey_type !== 'op_return' && output.scriptpubkey_type !== 'fee';
}

function reference(tx: Transaction, index: number, row: Outspend, push = false): OutputSpend | undefined {
  if (!spendable(tx.vout[index]) || !row || Array.isArray(row)) { return; }
  if (!push && row.spent === false && !hasSpendReference(row)) { return { spent: false }; }
  if ((row.spent !== true && !(push && row.spent === undefined)) ||
      typeof row.txid !== 'string' || !/^[0-9a-f]{64}$/i.test(row.txid) || row.txid.toLowerCase() === tx.txid.toLowerCase() ||
      !Number.isSafeInteger(row.vin) || row.vin < 0 || row.vin >= 1e9) { return; }

  // A notification can identify an input without asserting a block height.
  const status = row.status;
  if (status !== undefined && status !== null && typeof status.confirmed !== 'boolean') { return; }
  if (status?.confirmed && (tx.status?.confirmed === false || !Number.isSafeInteger(status.block_height) ||
      status.block_height < (tx.status?.block_height ?? 0))) { return; }
  return { spent: true, txid: row.txid.toLowerCase(), vin: row.vin, status };
}

// Both response dimensions are positional. Never let a short batch shift the
// following one, or attach a short output array to the wrong output indexes.
export function readOutputBatches(transactions: Transaction[], read: ReadBatch): Observable<Map<string, OutputStates>> {
  const batches: Transaction[][] = [];
  for (let i = 0; i < transactions.length; i += 50) { batches.push(transactions.slice(i, i + 50)); }
  return from(batches).pipe(
    mergeMap(batch => defer(() => read(batch.map(tx => tx.txid))).pipe(
      timeout(10000),
      defaultIfEmpty(null),
      catchError(() => of(null)),
      map(groups => {
        const result = new Map<string, OutputStates>();
        if (Array.isArray(groups) && groups.length === batch.length) {
          batch.forEach((tx, i) => {
            const rows = groups[i];
            if (Array.isArray(rows) && rows.length === tx.vout.length) {
              result.set(tx.txid, rows.map((row, index) => reference(tx, index, row)));
            }
          });
        }
        return result;
      })
    ), 3)
  );
}

// One route owns the live output state. Preserve newer socket notifications
// that arrive while an older HTTP snapshot is still in flight.
export function followOutputs(tx: Transaction, read: ReadBatch, refresh: Observable<unknown>,
  pushes: Observable<object>): Observable<OutputSnapshot> {
  return refresh.pipe(
    startWith(null),
    switchMap(() => {
      const initial: OutputSnapshot = { rows: [], loading: true };
      return merge(
        readOutputBatches([tx], read).pipe(map(result => ({ snapshot: result.get(tx.txid) || [] }))),
        pushes.pipe(map(changes => ({ changes })))
      ).pipe(
        scan((state: OutputSnapshot, event): OutputSnapshot => {
          if ('snapshot' in event) {
            const rows = event.snapshot.slice();
            state.rows.forEach((value, index) => { if (value) { rows[index] = value; } });
            return { rows, loading: false };
          }
          if (!event.changes || typeof event.changes !== 'object' || Array.isArray(event.changes)) { return state; }
          let rows: OutputStates;
          for (const [key, value] of Object.entries(event.changes)) {
            if (!/^(0|[1-9]\d{0,8})$/.test(key)) { continue; }
            const index = Number(key);
            const spend = reference(tx, index, value, true);
            if (spend) {
              rows ??= state.rows.slice();
              rows[index] = spend;
            }
          }
          return rows ? { rows, loading: state.loading } : state;
        }, initial),
        startWith(initial),
        distinctUntilChanged()
      );
    })
  );
}
