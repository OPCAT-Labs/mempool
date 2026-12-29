import type { TokenHolder } from '@app/services/tracker.service';

export interface HolderBaseline {
  height: number;
  rows: TokenHolder[];
}

export interface HolderChange {
  owner: string;
  from: number;
  to: number | null;
  prior: string;
  current: string | null;
  delta: string | null;
  status: 'up' | 'down' | 'same' | 'unseen';
}

// Only compare the original owners. Rank is a position, never an identity.
// Missing rows remain unresolved even after the last page: absence is not zero.
export function compareHolders(base: HolderBaseline, current: TokenHolder[], height: number): {
  rows: HolderChange[]; matched: number; changed: number; moved: number;
  advanced: boolean; conflict: boolean; increase: string; decrease: string; net: string | null;
} {
  const key = (owner: string): string => /^[0-9a-fA-F]{64}$/.test(owner) ? owner.toLowerCase() : owner;
  const balances = new Map(current.map(row => [key(row.address), row]));
  let matched = 0;
  let changed = 0;
  let moved = 0;
  let increase = BigInt(0);
  let decrease = BigInt(0);
  const advanced = Number.isSafeInteger(height) && height > base.height;
  let conflict = false;
  const rows: HolderChange[] = base.rows.map(row => {
    const next = balances.get(key(row.address));
    if (height === base.height && next && (row.balance !== next.balance || row.rank !== next.rank)) {
      conflict = true;
    }
    const value = next && advanced ? BigInt(next.balance) - BigInt(row.balance) : null;
    if (value !== null) {
      matched++;
      if (value !== BigInt(0)) { changed++; }
      if (next.rank !== row.rank) { moved++; }
      if (value > BigInt(0)) { increase += value; } else { decrease -= value; }
    }
    return {
      owner: row.address, from: row.rank, to: next?.rank ?? null,
      prior: row.balance, current: next?.balance ?? null, delta: value?.toString() ?? null,
      status: value === null ? 'unseen' : value > BigInt(0) ? 'up' : value < BigInt(0) ? 'down' : 'same',
    };
  });
  return {
    rows, matched, changed, moved, advanced, conflict,
    increase: increase.toString(), decrease: decrease.toString(),
    net: matched ? (increase - decrease).toString() : null,
  };
}
