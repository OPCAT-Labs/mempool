import type { TransactionStripped } from '../../interfaces/node-api.interface';

export interface RankedRecord {
  txid: string;
  position: number;
  value: number;
}

export function rankedRecords(rows: readonly TransactionStripped[], by: string, ascending = false): RankedRecord[] {
  // checkedRows has already removed the system record and verified size / fee.
  const ranked = rows.map((tx, index) => ({
    txid: tx.txid,
    position: index + 1,
    value: by === 'fee' ? tx.fee : by === 'rate' ? tx.fee / tx.vsize : tx.vsize,
  }));
  // Original positions remain the tie-breaker regardless of direction.
  if (by === 'position') { return ascending ? ranked : ranked.reverse(); }
  return ranked.sort((a, b) => (ascending ? a.value - b.value : b.value - a.value) || a.position - b.position);
}

interface Results {
  matches: readonly RankedRecord[];
  system?: string;
  invalid?: boolean;
  hash?: string;
  rangeError?: boolean;
  outside?: boolean;
}

export function recordSearch(rows: readonly RankedRecord[], systemId: string, text: string): Results {
  const query = text.trim().replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase();
  if (!query) { return { matches: rows }; }
  const span = /^#([1-9]\d*)\s*[-–—]\s*#?([1-9]\d*)$/.exec(query);
  if (span) {
    const from = Number(span[1]);
    const to = Number(span[2]);
    if (from > to || !Number.isSafeInteger(to)) { return { invalid: true, rangeError: true, matches: [] }; }
    if (to > rows.length) { return { outside: true, matches: [] }; }
    return { matches: rows.filter(r => r.position >= from && r.position <= to) };
  }
  if (/^#(0|[1-9]\d*)$/.test(query)) {
    const position = Number(query.slice(1));
    if (position > rows.length) { return { outside: true, matches: [] }; }
    return position === 0 ? { system: systemId, matches: [] } :
      { matches: rows.filter(row => row.position === position) };
  }
  const hash = query.replace(/^txid\s*:\s*/, '').replace(/^0x/, '');
  if (!/^[\da-f]{1,64}$/.test(hash)) { return { invalid: true, matches: [] }; }
  if (systemId === hash) { return { system: systemId, matches: [] }; }
  return { hash, matches: rows.filter(row => row.txid.includes(hash)) };
}

export function visibleId(id: string, hash?: string): {start: string; match: string; end: string} {
  if (!hash || hash.length === id.length) { return { start: id.slice(0, 6) + '…' + id.slice(-6), match: '', end: '' }; }
  const index = id.indexOf(hash);
  if (hash.length > 12) {
    return { start: index ? '…' : '', match: hash.slice(0, 5) + '…' + hash.slice(-5), end: id.endsWith(hash) ? '' : '…' };
  }
  const left = Math.min(index, Math.floor((12 - hash.length) / 2));
  const offset = Math.max(0, Math.min(index - left, id.length - 12));
  const after = offset + 12;
  return {
    start: (offset ? '…' : '') + id.slice(offset, index),
    match: hash,
    end: id.slice(index + hash.length, after) + (after < id.length ? '…' : ''),
  };
}

export function recordBytes(size: unknown): number | null {
  return typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? size : null;
}

export type RankScope = 'all' | 'free' | 'large';

export function rankSummary(matches: readonly RankedRecord[], rows: readonly TransactionStripped[], scope: RankScope):
  { selected: RankedRecord[]; bytes: number; fees: number; free: number; large: number } {
  const selected: RankedRecord[] = [];
  let bytes = 0;
  let fees = 0;
  let free = 0;
  let large = 0;
  for (const match of matches) {
    const tx = rows[match.position - 1];
    if (tx.fee === 0) { free++; }
    if (tx.vsize >= 1000) { large++; }
    if (scope === 'free' && tx.fee !== 0 || scope === 'large' && tx.vsize < 1000) { continue; }
    selected.push(match);
    // checkedRows ensures both totals over the entire block are safe integers.
    bytes += tx.vsize;
    fees += tx.fee;
  }
  return { selected, bytes, fees, free, large };
}
