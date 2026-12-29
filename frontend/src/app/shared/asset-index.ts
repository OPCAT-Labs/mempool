import type { Transaction } from '@interfaces/electrs.interface';
import {
  Observable, catchError, defaultIfEmpty, exhaustMap, of, retry, startWith, takeWhile,
  throwError, timeout, timer,
} from 'rxjs';
import type { CollectionTxs, NftHolder, NftHolderData, TokenHolder, TokenHoldersData, TokenTxsData, TransactionData } from '@app/services/tracker.service';

export function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}

// Contract hashes work on either network. Regular addresses retain their casing.
export function isAssetOwner(value: unknown, testnet: boolean): value is string {
  if (typeof value !== 'string') { return false; }
  if (isHash(value)) { return true; }
  return (testnet ? /^[mn2]/ : /^[13]/).test(value) && /^[1-9A-HJ-NP-Za-km-z]{26,35}$/.test(value);
}

export function nftAmount(value: unknown): string | null {
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) ? value : null;
}

// Local IDs become numeric URL parameters in TrackerService. Never round one.
export function nftSerial(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) { return String(value); }
  const digits = nftAmount(value);
  return digits !== null && digits.length <= 16 && Number.isSafeInteger(+digits) ? digits : null;
}

export function isIndexedHeight(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value < 2147483647;
}

export const collectionPreviewSize = 5;

function completeSlice(rows: unknown[], total: number): boolean {
  return Number.isSafeInteger(total) && total >= 0 && Array.isArray(rows) &&
    rows.length === Math.min(total, collectionPreviewSize);
}

export function collectionHistory(data: CollectionTxs): string[] | null {
  if (!completeSlice(data?.txs, data?.total) || !data.txs.every(isHash)) { return null; }
  const ids = data.txs.map(tx => tx.toLowerCase());
  return new Set(ids).size === ids.length ? ids : null;
}

export function collectionLeaders(data: NftHolderData, testnet: boolean): NftHolder[] | null {
  if (!completeSlice(data?.holders, data?.total)) { return null; }
  const owners = new Set<string>();
  for (const row of data.holders) {
    if (!isAssetOwner(row?.address, testnet) || !nftAmount(row.balance) || row.balance === '0') { return null; }
    const id = isHash(row.address) ? row.address.toLowerCase() : row.address;
    if (owners.has(id)) { return null; }
    owners.add(id);
  }
  return data.holders.map(row => ({
    ...row,
    percentage: Number.isFinite(row.percentage) && row.percentage >= 0 && row.percentage <= 100 ? row.percentage : null,
  }));
}

export function retryTransient<T>(request: Observable<T>, retryInvalid?: (error: unknown) => boolean): Observable<T> {
  return request.pipe(retry({
    count: 1,
    delay: error => retryInvalid?.(error) || error?.status === 0 || error?.status === 408 || error?.status >= 500
      ? timer(500) : throwError(() => error),
  }));
}

// A field starts pending (undefined), can fail (null), and completes once valid.
// Only a failed field consumes another retry event. Ignore events during a read.
export function indexField<T>(request: Observable<T>, retryOn: Observable<unknown>, deadline = 12000): Observable<T | undefined | null> {
  return retryOn.pipe(
    startWith(undefined),
    exhaustMap(() => retryTransient(request).pipe(
      timeout(deadline), defaultIfEmpty(null), catchError(() => of(null)), startWith(undefined),
    )),
    takeWhile(value => value === undefined || value === null, true),
  );
}

export function tokenUnits(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) { return String(value); }
  return typeof value === 'string' && /^\d+$/.test(value) ? value : null;
}

export function mintedUnits(data: { amount?: unknown; totalMintedAmount?: unknown }): string | null {
  if (!data) { return null; }
  const raw = tokenUnits(data.totalMintedAmount ?? data.amount);
  if (data.totalMintedAmount !== undefined && data.amount !== undefined && tokenUnits(data.amount) !== raw) {
    return null;
  }
  return raw;
}

export const tokenHolderLimit = 25;
export const tokenTxLimit = 6;

export function tokenHolderRows(data: TokenHoldersData, previous: TokenHolder[], testnet: boolean): TokenHolder[] {
  const offset = previous.length;
  if (!Number.isSafeInteger(data?.total) || data.total < offset || !Array.isArray(data.holders) ||
      data.holders.length !== Math.min(tokenHolderLimit, data.total - offset)) {
    throw new Error('Incomplete holder index');
  }
  const key = (address: string): string => isHash(address) ? address.toLowerCase() : address;
  const seen = new Set(previous.map(item => key(item.address)));
  return data.holders.map((holder, i) => {
    const balance = tokenUnits(holder?.balance);
    if (!isAssetOwner(holder?.address, testnet) || !balance || seen.has(key(holder.address)) ||
        (holder.rank !== undefined && holder.rank !== offset + i + 1)) {
      throw new Error('Invalid holder index');
    }
    seen.add(key(holder.address));
    const share = holder.percentage;
    return { ...holder, balance, rank: offset + i + 1,
      percentage: Number.isFinite(share) && share >= 0 && share <= 100 ? share : null };
  });
}

export interface TokenHistoryPage {
  ids: string[];
  offset: number;
  total: number;
  more: boolean;
  duplicates: boolean;
}

// The index can repeat a transaction for several token outputs. The offset counts
// raw index rows. Only distinct transaction IDs belong in the bulk lookup or UI.
export function tokenHistoryPage(data: TokenTxsData, offset: number, displayed: string[]): TokenHistoryPage {
  if (!Number.isSafeInteger(data?.total) || data.total < 0 || !Array.isArray(data.txs) ||
      data.txs.length > tokenTxLimit || !data.txs.every(isHash)) {
    throw new Error('Invalid transaction index');
  }
  const seen = new Set(displayed.map(id => id.toLowerCase()));
  const ids: string[] = [];
  for (const tx of data.txs) {
    const id = tx.toLowerCase();
    if (!seen.has(id)) {
      ids.push(id);
      seen.add(id);
    }
  }
  const next = offset + data.txs.length;
  const duplicates = next > seen.size;
  const full = data.txs.length === tokenTxLimit;
  if (seen.size > data.total || (!duplicates && !full && seen.size < data.total)) {
    throw new Error('Incomplete transaction index');
  }
  return { ids, offset: next, total: data.total, more: full && seen.size < data.total, duplicates };
}

// Address history may be capped below the requested size. A short page alone
// is not an end marker. A repeated page must never advance the visible count.
export const ownerHistoryLimit = 25;

export function ownerHistoryPage(data: TransactionData, offset: number, displayed: string[]): {
  ids: string[]; total: number; offset: number; blocked: boolean;
} {
  if (!Number.isSafeInteger(data?.total) || data.total < displayed.length ||
      !Array.isArray(data.list) || data.list.length > ownerHistoryLimit || !data.list.every(isHash)) {
    throw new Error('Invalid address transaction index');
  }
  const known = new Set(displayed.map(id => id.toLowerCase()));
  const ids: string[] = [];
  for (const row of data.list) {
    const id = row.toLowerCase();
    if (!known.has(id)) {
      ids.push(id);
      known.add(id);
    }
  }
  if (known.size > data.total || (!known.size && data.total)) {
    throw new Error('Incomplete address transaction index');
  }
  const blocked = !ids.length && known.size < data.total;
  return { ids, total: data.total, blocked, offset: blocked ? offset : offset + data.list.length };
}

// Bulk responses may arrive in a different order. Match by identity before
// advancing either the address or the token cursor.
export function matchTransactionBatch(ids: string[], txs: Transaction[]): Transaction[] {
  if (!Array.isArray(txs) || txs.length !== ids.length ||
      txs.some(tx => !isHash(tx?.txid) || !Array.isArray(tx.vin) || !Array.isArray(tx.vout) ||
        typeof tx.status?.confirmed !== 'boolean')) {
    throw new Error('Incomplete transaction batch');
  }
  const byId = new Map(txs.map(tx => [tx.txid.toLowerCase(), tx]));
  if (byId.size !== ids.length || !ids.every(id => byId.has(id))) {
    throw new Error('Mismatched transaction batch');
  }
  return ids.map(id => byId.get(id));
}
