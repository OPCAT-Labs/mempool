import { saveCsv } from '../block/save-csv';
import { Subscription } from 'rxjs';
import { Transaction, Utxo } from '@interfaces/electrs.interface';

export class BalanceSources {
  byCount = false;
  bands = ['<100', '100–999', '1,000–9,999', '10,000–99,999', '≥100,000'].map(label => ({
    label, sum: 0, items: [] as Utxo[],
  }));
  request?: Subscription;
  loading = true;
  stale = false;
  readAt?: Date;
  invalid = false;
  rows?: Utxo[];
  offset = 0;
  readonly size = 6;
  selectedBand?: string;
  selectedRows: Utxo[] = [];
  subtotal = 0;

  order = 'amount';
  query = '';

  share(amount: number, count: number): number {
    return this.byCount ? count * 100 / this.rows.length : amount * 100 / (this.confirmed + this.pending || 1);
  }

  private matches(row: Utxo, term: string): boolean {
    if (!term) { return true; }
    if (term.startsWith('#')) { return row.status.confirmed && '#' + row.status.block_height === term; }
    const [tx, index, ...extra] = term.split(':');
    return !extra.length && !!tx && row.txid.toLowerCase().includes(tx) && (index === undefined || index === String(row.vout));
  }

  private rank(row: Utxo): number {
    if (this.order === 'amount') { return 0; }
    if (!row.status.confirmed) { return Infinity; }
    return this.order === 'recent' ? -row.status.block_height : row.status.block_height;
  }

  verified = new Map<Utxo, Transaction>();
  conflicts = new Set<Utxo>();

  check(txs: Transaction[], address: string): void {
    this.verified.clear();
    this.conflicts.clear();
    if (!this.rows || !txs) { return; }
    const local = new Map(txs.map(tx => [tx.txid.toLowerCase(), tx]));
    for (const row of this.rows) {
      const tx = local.get(row.txid.toLowerCase());
      if (!tx) { continue; }
      const item = tx.vout?.[row.vout];
      if (Array.isArray(tx.vout) && row.vout >= tx.vout.length) {
        this.conflicts.add(row);
        continue;
      }
      const status = row.status;
      if (!item?.scriptpubkey_address || !Number.isSafeInteger(item.value) || !tx.status) { continue; }
      if (item.scriptpubkey_address !== address || item.value !== row.value || status.confirmed !== tx.status.confirmed
        || (status.confirmed && (status.block_height !== tx.status.block_height
          || (status.block_hash && tx.status.block_hash && status.block_hash !== tx.status.block_hash)))) {
        this.conflicts.add(row);
      } else {
        this.verified.set(row, tx);
      }
    }
  }

  // Address transaction normalization collapses some standard script names.
  scriptType(script: string): string {
    if (/^76a914[0-9a-f]{40}88ac$/i.test(script)) { return 'p2pkh'; }
    if (/^a914[0-9a-f]{40}87$/i.test(script)) { return 'p2sh'; }
    if (/^0014[0-9a-f]{40}$/i.test(script)) { return 'p2wpkh'; }
    if (/^0020[0-9a-f]{64}$/i.test(script)) { return 'p2wsh'; }
    if (/^5120[0-9a-f]{64}$/i.test(script)) { return 'p2tr'; }
    return '';
  }

  chosen?: Utxo;
  missing?: string;

  pin(target: string): void {
    const needle = target?.toLowerCase();
    this.chosen = this.rows?.find(row => row.txid.toLowerCase() + ':' + row.vout === needle);
    this.missing = !this.chosen && target !== 'all' ? target : undefined;
    if (!this.chosen) { return; }
    if (!this.selectedRows.includes(this.chosen)) {
      this.query = '';
      this.choose();
    }
    this.offset = Math.floor(this.selectedRows.indexOf(this.chosen) / this.size) * this.size;
  }

  choose(label?: string): void {
    const band = this.bands.find(b => b.label === label);
    this.offset = 0;
    this.selectedBand = band?.label;
    const term = this.query.trim().toLowerCase();
    this.selectedRows = (band?.items || this.rows).filter(row => this.matches(row, term)).sort((a, b) =>
      this.rank(a) - this.rank(b) || b.value - a.value || a.txid.localeCompare(b.txid) || a.vout - b.vout);
    this.subtotal = this.selectedRows.reduce((sum, row) => sum + row.value, 0);
  }

  confirmed = 0;
  pending = 0;
  confirmedCount = 0;

  readonly expected?: number;

  constructor(readonly balance: number, readonly change: number) {
    const sum = balance + change;
    if ([balance, change, sum].every(Number.isSafeInteger) && balance >= 0 && sum >= 0) {
      this.expected = sum;
    }
  }

  get delta(): number { return this.confirmed + this.pending - this.expected; }

  save(address: string): void {
    if (!this.selectedRows.length || !this.readAt) { return; }
    const time = this.readAt.toISOString();
    saveCsv('outputs-' + address.slice(0, 12) + '.csv', [
      ['address', 'txid', 'vout', 'sat', 'confirmed', 'height', 'block_hash', 'origin_check',
        'utc', 'snapshot', 'all_returned_sat', 'expected_sat', 'delta_sat'],
      ...this.selectedRows.map(row => [
        address, row.txid, row.vout, row.value, row.status.confirmed ? 1 : 0,
        row.status.confirmed ? row.status.block_height : null, row.status.confirmed ? row.status.block_hash : null,
        this.conflicts.has(row) ? 'conflict' : this.verified.has(row) ? 'matched' : 'unknown',
        time, this.stale ? 'stale' : 'read', this.confirmed + this.pending,
        this.stale ? null : this.expected, this.stale || this.expected === undefined ? null : this.delta,
      ]),
    ]);
  }

  receive(rows: Utxo[]): void {
    this.loading = false;
    if (rows === null || rows === undefined) { return; }
    this.invalid = true;
    if (!Array.isArray(rows)) { return; }
    const seen = new Set<string>();
    for (const point of rows) {
      if (typeof point?.txid !== 'string' || !/^[a-f0-9]{64}$/i.test(point.txid)
        || !Number.isSafeInteger(point.vout) || point.vout < 0 || point.vout >= 0xffffffff
        || (point.status?.block_hash !== undefined && point.status.block_hash !== null && (typeof point.status.block_hash !== 'string' || !/^[0-9a-f]{64}$/i.test(point.status.block_hash)))
        || typeof point.status?.confirmed !== 'boolean'
        || (point.status.confirmed && (!Number.isSafeInteger(point.status.block_height) || point.status.block_height < 0))
        || !Number.isSafeInteger(point.value) || point.value < 0
        || !Number.isSafeInteger(this.confirmed + this.pending + point.value)) { return; }
      const key = point.txid.toLowerCase() + ':' + point.vout;
      if (seen.has(key)) { return; }
      seen.add(key);
      if (point.status?.confirmed) {
        this.confirmed += point.value;
        this.confirmedCount++;
      } else {
        this.pending += point.value;
      }
    }
    for (const point of rows) {
      const band = this.bands[[100, 1000, 10000, 100000, Infinity].findIndex(limit => point.value < limit)];
      band.sum += point.value;
      band.items.push(point);
    }
    this.invalid = false;
    this.readAt = new Date();
    this.rows = rows;
    this.choose();
  }
}
