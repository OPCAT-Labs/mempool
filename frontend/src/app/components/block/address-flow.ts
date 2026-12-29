import type { Transaction, Vout } from '../../interfaces/electrs.interface';

export type FlowFilter = 'all' | 'vin' | 'vout' | 'both';

export interface Reference {
  txid: string;
  record: number;
  kind: 'vin' | 'vout';
  index: number;
  amount: number | null;
}

export interface AddressFlow {
  address: string;
  contract: boolean;
  records: Set<number>;
  both: Set<number>;
  refs: Reference[];
  vin: number | null;
  vout: number | null;
  difference: number | null;
}

export function pageAddresses(rows: readonly Transaction[], positions: ReadonlyMap<string, number>): { entries: AddressFlow[]; missing: number } {
  const addresses = new Map<string, AddressFlow>();
  let missing = 0;
  for (const row of rows) {
    const record = positions.get(row.txid);
    if (!Number.isSafeInteger(record) || record < 1) { continue; }
    const spent = new Set<string>();
    const add = (kind: 'vin' | 'vout', index: number, out: Vout): void => {
      const raw = out?.scriptpubkey_address;
      if (typeof raw !== 'string' || !/^[A-Za-z0-9]{1,128}$/.test(raw)) {
        if (!out || (out.scriptpubkey_type !== 'op_return' && !out.data)) { missing++; }
        return;
      }
      const contract = out.scriptpubkey_type === 'contract';
      if (contract && !/^[0-9a-f]{64}$/i.test(raw)) { missing++; return; }
      const address = contract ? raw.toLowerCase() : raw;
      const key = (contract ? 'c:' : 'a:') + address;
      let entry = addresses.get(key);
      if (!entry) {
        entry = { address, contract, records: new Set(), both: new Set(), refs: [], vin: 0, vout: 0, difference: 0 };
        addresses.set(key, entry);
      }
      const amount = Number.isSafeInteger(out.value) && out.value >= 0 ? out.value : null;
      entry.records.add(record);
      if (kind === 'vin') { spent.add(key); }
      if (kind === 'vout' && spent.has(key)) { entry.both.add(record); }
      entry.refs.push({ txid: row.txid, record, kind, index, amount });
      const previous = entry[kind];
      entry[kind] = previous === null || amount === null || !Number.isSafeInteger(previous + amount) ? null : previous + amount;
      entry.difference = entry.vin === null || entry.vout === null ? null : entry.vout - entry.vin;
    };
    row.vin.forEach((vin, index) => add('vin', index, vin.prevout));
    row.vout.forEach((vout, index) => add('vout', index, vout));
  }
  return {
    entries: [...addresses.values()].sort((a, b) => b.records.size - a.records.size || b.refs.length - a.refs.length),
    missing,
  };
}

export function findAddresses(entries: AddressFlow[], query: string): AddressFlow[] {
  const text = query.trim();
  if (!text) { return entries; }
  const hex = text.toLowerCase();
  const match = (entry: AddressFlow): string => entry.contract ? hex : text;
  const exact = entries.filter(entry => entry.address === match(entry));
  return exact.length ? exact : entries.filter(entry => entry.address.includes(match(entry)));
}

export function selectReferences(entry: AddressFlow, filter: FlowFilter): Reference[] {
  if (filter === 'all') { return entry.refs; }
  return entry.refs.filter(ref => filter === 'both' ? entry.both.has(ref.record) : ref.kind === filter);
}
