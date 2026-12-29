import type { BlockExtended, PoolStat } from '@interfaces/node-api.interface';
import { catchError, defer, distinctUntilChanged, exhaustMap, filter, map, merge, Observable, of, shareReplay, startWith, switchMap, timeout } from 'rxjs';

export type PoolAction = 'more' | 'retry';

export interface PoolState<T> {
  data: T | null;
  loading: boolean;
  failed: boolean;
}

// Each section has an independent lifetime. Only the failing section retries.
// Keep the last successful page and cursor when a later request is interrupted.
export function poolReads<T>(
  slugs: Observable<string>, actions: Observable<PoolAction>, online: Observable<unknown>,
  read: (slug: string, previous: T | null) => Observable<T>,
  more: (previous: T) => boolean = () => false,
): Observable<PoolState<T>> {
  return slugs.pipe(
    distinctUntilChanged(),
    switchMap(slug => {
      let data: T | null = null;
      let failed = false;
      return merge(actions, online.pipe(map(() => 'retry' as const))).pipe(
        filter(action => action === 'retry' ? failed : !failed && data !== null && more(data)),
        startWith('initial'),
        exhaustMap(() => defer(() => read(slug, data)).pipe(
          timeout({ first: 20000 }),
          map(next => {
            data = next;
            failed = false;
            return { data, loading: false, failed };
          }),
          catchError(() => {
            failed = true;
            return of({ data, loading: false, failed });
          }),
          startWith({ data, loading: true, failed: false }),
        )),
      );
    }),
    shareReplay({ bufferSize: 1, refCount: true }),
  );
}

export function poolSlug(value: string): string {
  // A route segment is a single identifier, never an API path.
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(value)) { throw new Error('Invalid pool identifier'); }
  return value;
}

function list(raw: unknown): string[] {
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(raw)) { return []; }
  return Array.from(new Set(raw.filter((s): s is string => typeof s === 'string' && !!s.trim()).map(s => s.trim())));
}

export function poolAmount(value: unknown): bigint | null {
  if (typeof value === 'string' && /^\d{1,24}$/.test(value)) { return BigInt(value); }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
}

interface PoolInfo {
  name: string;
  unknown: boolean;
  addresses: string[];
  tags: string[];
  total: bigint | null;
  distribution: { period: string; count: number | null; share: number | null }[];
}

export function poolInfo(stats: PoolStat, slug: string): PoolInfo {
  const pool = stats?.pool;
  if (!pool || pool.slug !== slug || typeof pool.name !== 'string' || !pool.name.trim()) {
    throw new Error('Missing or mismatched pool');
  }
  const unknown = slug === 'unknown' || pool.unique_id === 0;
  const distribution = (['24h', '1w', 'all'] as const).map(period => {
    const count = stats.blockCount?.[period];
    const share = stats.blockShare?.[period];
    return {
      period,
      count: Number.isSafeInteger(count) && count >= 0 ? count : null,
      share: Number.isFinite(share) && share >= 0 && share <= 1 ? share : null,
    };
  });
  return {
    name: pool.name.trim(), unknown, addresses: list(pool.addresses), tags: list(pool.regexes),
    total: poolAmount(stats.totalReward), distribution,
  };
}

// /blocks/{height} is exclusive. Ignore a server repeating the boundary,
// reject conflicting block identities, and stop at an empty or stalled page.
export function poolPage(rows: BlockExtended[], cursor?: number, loaded: { id: string; height: number }[] = []): BlockExtended[] {
  if (!Array.isArray(rows)) { throw new Error('Invalid pool blocks'); }
  const heights = new Map<number, BlockExtended>();
  const ids = new Map(loaded.map(block => [block.id.toLowerCase(), block.height]));
  const known = new Map(loaded.map(block => [block.height, block.id.toLowerCase()]));
  for (const block of rows) {
    if (!Number.isSafeInteger(block?.height) || block.height < 0 || typeof block.id !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(block.id)) { throw new Error('Invalid pool block'); }
    const id = block.id.toLowerCase();
    if ((ids.has(id) && ids.get(id) !== block.height) || (known.has(block.height) && known.get(block.height) !== id)) {
      throw new Error('Conflicting pool blocks');
    }
    if (cursor !== undefined && block.height >= cursor) { continue; }
    if (heights.has(block.height) && heights.get(block.height).id.toLowerCase() !== id) {
      throw new Error('Conflicting pool blocks');
    }
    ids.set(id, block.height);
    heights.set(block.height, block);
  }
  return [...heights.values()].sort((a, b) => b.height - a.height);
}


export type Activity = 'all' | 'active' | 'empty' | 'missing';

// Numeric fragments may also occur in a hash. Only explicit heights, grouped
// numbers and ranges opt out of the pre-existing hash substring search.
function heightTest(term: string): ((height: number) => boolean) | null {
  const parse = (part: string): number | null => {
    const trimmed = part.trim().replace(/^#\s*/, '');
    if (!/^(?:\d{1,16}|\d{1,3}(?:,\d{3}){1,5})$/.test(trimmed)) { return null; }
    const n = Number(trimmed.replace(/,/g, ''));
    return Number.isSafeInteger(n) ? n : null;
  };
  const range = term.split(/\s*(?:-|–|—|~|\.\.|至)\s*/);
  if (range.length === 2) {
    const [a, b] = range.map(parse);
    if (a === null || b === null) { return () => false; }
    return h => h >= Math.min(a, b) && h <= Math.max(a, b);
  }
  if (term.startsWith('#') || term.includes(',')) {
    const n = parse(term);
    return h => h === n;
  }
  return null;
}

export function loadedBlocks<T extends {
  id: string; height: number; transactions: number | null; feeSat: string | null;
}>(loaded: T[], activity: Activity, query: string): {
  rows: T[]; fees: bigint | null; transactions: number | null;
} {
  const term = query.normalize('NFKC').toLowerCase().trim();
  const within = heightTest(term);
  const rows = loaded.filter(block => {
    if (activity === 'empty' && block.transactions !== 0) { return false; }
    if (activity === 'active' && !(block.transactions > 0)) { return false; }
    if (activity === 'missing' && block.transactions !== null && block.feeSat !== null) { return false; }
    if (!term) { return true; }
    if (within) { return within(block.height); }
    return String(block.height) === term || block.id.toLowerCase().includes(term);
  });
  const fees = rows.length && rows.every(row => row.feeSat !== null)
    ? rows.reduce((sum, row) => sum + BigInt(row.feeSat), BigInt(0)) : null;
  const total = rows.length && rows.every(row => row.transactions !== null)
    ? rows.reduce((sum, row) => sum + row.transactions, 0) : null;
  return { rows, fees, transactions: Number.isSafeInteger(total) ? total : null };
}
