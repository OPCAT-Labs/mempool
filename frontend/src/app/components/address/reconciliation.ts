import { saveCsv } from '../block/save-csv';
import type { LedgerRow } from './address-ledger';

type Side = 'credit' | 'debit' | 'paired';
type Endpoint = { pending?: boolean; txid: string; index: number; height?: number };

export interface Outpoint {
  remote?: Endpoint;
  checkedAt?: number;
  lookup?: 'unspent' | 'spent' | 'unknown';
  key: string;
  origin: Endpoint;
  amount: number;
  spend?: Endpoint;
  outsideOrigin?: boolean;
  side: Side;
}

// Reconcile the selection, not the entire address. A missing match says
// nothing about whether this output is still unspent on the network.
export class Reconciliation {
  readonly groups: Record<Side, Outpoint[]> = { credit: [], debit: [], paired: [] };
  readonly sums = { credit: BigInt(0), debit: BigInt(0), paired: BigInt(0) };
  side: Side = 'credit';
  readonly size = 6;
  offset = 0;
  get current(): Outpoint[] {
    return this.groups[this.side];
  }
  get end(): number {
    return Math.min(this.current.length, this.offset + this.size);
  }

  show(side: Side): void {
    this.side = side;
    this.offset = 0;
  }

  export(address: string, selected: number, loaded: number): void {
    if (!this.valid) {
      return;
    }
    const points = [...this.groups.credit, ...this.groups.debit, ...this.groups.paired];
    saveCsv(address.slice(0, 12) + '-reconciliation.csv', [
      [
        'address',
        'selected_tx',
        'loaded_tx',
        'scope',
        'origin_txid',
        'vout',
        'created_height',
        'spending_txid',
        'vin',
        'spent_height',
        'value_sat',
        'effect_sat',
        'creation_scope',
        'creation_status',
        'spend_source',
        'spend_status',
        'checked_utc',
      ],
      ...points.map((point) => {
        const spend = point.spend || point.remote;
        const creation = point.side !== 'debit' ? 'selected' : point.outsideOrigin ? 'outside' : 'unloaded';
        const source =
          point.side !== 'credit' ? 'selected' : point.spend ? 'outside' : point.lookup ? 'lookup' : 'unknown';
        const status = (port?: Endpoint): string =>
          port?.pending ? 'pending' : Number.isSafeInteger(port?.height) ? 'confirmed' : 'unknown';
        return [
          address,
          selected,
          loaded,
          point.side,
          point.origin.txid,
          point.origin.index,
          point.origin.height,
          spend?.txid,
          spend?.index,
          spend?.height,
          point.amount,
          point.side === 'paired' ? 0 : point.side === 'credit' ? point.amount : -point.amount,
          creation,
          status(point.origin),
          source,
          point.lookup === 'unspent' ? 'unspent' : status(spend),
          point.checkedAt ? new Date(point.checkedAt).toISOString() : '',
        ];
      }),
    ]);
  }

  pending = 0;
  valid = true;

  get net(): string {
    return (this.sums.credit - this.sums.debit).toLocaleString();
  }

  constructor(rows: LedgerRow[], loaded: LedgerRow[]) {
    const points = new Map<string, Outpoint>();
    for (const row of rows) {
      if (row.pending) {
        this.pending++;
      }
      for (const ref of row.references) {
        if (
          !Number.isSafeInteger(ref.amount) ||
          ref.amount < 0 ||
          !Number.isSafeInteger(ref.index) ||
          ref.index < 0 ||
          !/^[a-f0-9]{64}$/i.test(ref.txid) ||
          !/^[a-f0-9]{64}$/i.test(row.txid)
        ) {
          this.valid = false;
          return;
        }
        const key = ref.txid.toLowerCase() + ':' + ref.index;
        const point = points.get(key);
        const side = ref.received ? 'credit' : 'debit';
        if (point && (point.side === 'paired' || point.side === side || point.amount !== ref.amount)) {
          this.valid = false;
          return;
        }
        const entry: Outpoint = point || {
          key,
          origin: { txid: ref.txid, index: ref.index },
          amount: ref.amount,
          side,
        };
        if (ref.received) {
          entry.origin.height = row.height;
          entry.origin.pending = row.pending;
        } else {
          entry.spend = {
            txid: row.txid,
            index: +ref.endpoint.slice(4),
            pending: row.pending,
            height: row.height,
          };
        }
        if (point) {
          entry.side = 'paired';
        }
        points.set(key, entry);
      }
    }
    if (rows.length < loaded.length) {
      const inside = new Set(rows);
      for (const row of loaded) {
        if (inside.has(row)) {
          continue;
        }
        for (const ref of row.references) {
          const point = points.get(ref.txid.toLowerCase() + ':' + ref.index);
          if (!point) {
            continue;
          }
          if (
            point.amount !== ref.amount ||
            (ref.received ? point.side !== 'debit' || point.outsideOrigin : !!point.spend)
          ) {
            this.valid = false;
            return;
          }
          if (ref.received && point.side === 'debit') {
            point.outsideOrigin = true;
            point.origin.height = row.height;
            point.origin.pending = row.pending;
          }
          if (!ref.received && point.side === 'credit') {
            point.spend = {
              txid: row.txid,
              index: +ref.endpoint.slice(4),
              pending: row.pending,
              height: row.height,
            };
          }
        }
      }
    }
    for (const point of points.values()) {
      this.groups[point.side].push(point);
      this.sums[point.side] += BigInt(point.amount);
    }
  }
}
