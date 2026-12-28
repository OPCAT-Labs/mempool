import type { Transaction } from '@interfaces/electrs.interface';

export interface OwnerRow {
  key: string;
  incoming: bigint;
  outgoing: bigint;
  delta: bigint;
  inputs: number[];
  outputs: number[];
}

// Keys represent decoded owner data, never an inferred wallet. Keep Base58 case-sensitive.
export function ownerLedger(tx: Transaction, id: string): {
  decimals: number; missing: number; invalid: boolean; rows: OwnerRow[]; total: bigint | null;
} {
  const map = new Map<string, OwnerRow>();
  const sources = new Set<string>();
  let decimals: number;
  let total = BigInt(0);
  let missing = 0;
  let invalid = false;
  for (const [side, ports] of [tx.vin.map(v => v.prevout), tx.vout].entries()) {
    ports.forEach((out, index) => {
      const cat = out?.catInfo;
      const info = cat?.tokenInfo?.info;
      if (cat?.type !== 'cat20' || typeof info?.tokenId !== 'string' || info.tokenId.toLowerCase() !== id) { return; }
      if (!side) {
        const vin = tx.vin[index];
        const key = vin.txid?.toLowerCase() + ':' + vin.vout;
        if (sources.has(key)) { invalid = true; return; }
        sources.add(key);
      }
      const state = cat.tokenInfo.cat20State;
      const n = state?.amount;
      if ((!Number.isSafeInteger(n) && typeof n !== 'string') || !/^\d+$/.test(String(n)) ||
          !Number.isInteger(info.decimals) || info.decimals < 0 || info.decimals > 255 ||
          (decimals !== undefined && decimals !== info.decimals)) {
        invalid = true;
        return;
      }
      decimals = info.decimals;
      const owner = state?.address;
      if (typeof owner !== 'string' || !owner.trim() || owner !== owner.trim()) {
        missing++;
        return;
      }
      const key = /^(?:[\da-f]{2}){20,}$/i.test(owner) ? owner.toLowerCase() : owner;
      const row: OwnerRow = map.get(key) ?? { key, incoming: BigInt(0), outgoing: BigInt(0), delta: BigInt(0), inputs: [], outputs: [] };
      if (side) { row.outgoing += BigInt(n); row.outputs.push(index); }
      else { row.incoming += BigInt(n); row.inputs.push(index); }
      row.delta = row.outgoing - row.incoming;
      total += side ? BigInt(n) : -BigInt(n);
      map.set(key, row);
    });
  }
  // An unattributed leg could belong to any owner. Withhold every net in that case.
  return { decimals, missing, invalid, rows: invalid || missing ? [] : Array.from(map.values()), total: invalid || missing ? null : total };
}

export interface Payload { index: number; hex: string; }
export interface DataRow extends Payload { copies: number; offset: number; }
export type DataMode = 'hex' | 'text' | 'index';

export function indexPayloads(rows: Payload[]): DataRow[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = row.hex.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return rows.map(row => ({ ...row, copies: counts.get(row.hex.toLowerCase()), offset: -1 }));
}

export function inspectPayloads(source: DataRow[], mode: DataMode, query: string, repeats: boolean, largest: boolean): {
  rows: DataRow[]; bytes: number; matchSize: number;
} | null {
  let needle = '';
  let index: number | null = null;
  if (mode === 'index' && query.trim()) {
    const m = /^(?:vout\s*[:=]|#)?\s*(\d{1,9})$/i.exec(query.trim().normalize('NFKC'));
    if (!m) { return null; }
    index = Number(m[1]);
  } else if (mode === 'hex') {
    needle = query.normalize('NFKC').trim().replace(/^0x/i, '').replace(/\s+/g, '').toLowerCase();
    if (query.trim() && !/^(?:[\da-f]{2})+$/.test(needle)) { return null; }
  } else if (mode === 'text') {
    needle = Array.from(new TextEncoder().encode(query), b => b.toString(16).padStart(2, '0')).join('');
  }
  const rows: DataRow[] = [];
  let bytes = 0;
  for (const row of source) {
    if ((repeats && row.copies < 2) || (index !== null && index !== row.index)) { continue; }
    let offset = -1;
    if (needle) {
      const hay = row.hex.toLowerCase();
      let pos = hay.indexOf(needle);
      while (pos >= 0 && pos % 2) { pos = hay.indexOf(needle, pos + 1); }
      if (pos < 0) { continue; }
      offset = pos / 2;
    }
    rows.push({ ...row, offset });
    bytes += row.hex.length / 2;
  }
  if (largest) { rows.sort((a, b) => b.hex.length - a.hex.length || a.index - b.index); }
  return { rows, bytes, matchSize: needle.length / 2 };
}

export function payloadWindow(row: DataRow, matchSize: number): {
  start: number; end: number; before: string; match: string; after: string;
} {
  const start = Math.max(0, row.offset - 8);
  const end = Math.min(row.hex.length / 2, start + Math.max(32, matchSize + 16));
  return { start, end, before: row.hex.slice(start * 2, row.offset < 0 ? end * 2 : row.offset * 2),
    match: row.offset < 0 ? '' : row.hex.slice(row.offset * 2, (row.offset + matchSize) * 2),
    after: row.offset < 0 ? '' : row.hex.slice((row.offset + matchSize) * 2, end * 2) };
}
