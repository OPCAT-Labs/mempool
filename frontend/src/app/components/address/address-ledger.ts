import { ageBounds, journalFilter, JournalFilter } from './address-filters';
import { Reconciliation } from './reconciliation';
import { saveCsv } from '../block/save-csv';
import { Transaction, Vout } from '@interfaces/electrs.interface';

interface OutputLifetime {
  origin: LedgerRow;
  spender: LedgerRow;
  index: number;
  input: string;
  value: number;
  age: number;
}

export interface LedgerRow {
  references: {endpoint: string; txid: string; index: number; amount: number; received: boolean}[];
  txid: string;
  height?: number;
  pending: boolean;
  timestamp?: number;
  received: number | null;
  spent: number | null;
  net: number | null;
}

// The explorer may return a partial history. Amounts in this view only cover
// matching inputs and outputs on the requested address or contract script.
export class AddressLedger {
  entries: LedgerRow[] = [];
  lifetimes: OutputLifetime[] = [];
  bins: {start: number; end: number; count: number; value: bigint; share: number; amount: string}[] = [];
  largestBin = 1;
  byAmount = false;
  ageTotal = '';
  p50: number;
  p90: number;

  private buildBins(): void {
    this.bins = [];
    let peak = BigInt(1);
    this.largestBin = 1;
    for (const row of this.lifetimes) {
      const index = row.age === 0 ? 0 : Math.floor(Math.log10(row.age)) + 1;
      while (this.bins.length <= index) {
        const i = this.bins.length;
        this.bins.push({start: i ? 10 ** (i - 1) : 0, end: 10 ** i - 1, count: 0, value: BigInt(0), share: 0, amount: ''});
      }
      this.bins[index].value += BigInt(row.value);
      if (this.bins[index].value > peak) { peak = this.bins[index].value; }
      this.bins[index].count++;
      this.largestBin = Math.max(this.largestBin, this.bins[index].count);
    }
    for (const bin of this.bins) {
      bin.share = Number(bin.value * BigInt(10000) / peak) / 100;
      bin.amount = bin.value.toLocaleString();
    }
  }
  maxAge = 1;
  ageRange = 'all';
  ageRows: OutputLifetime[] = [];

  chosenBin = -1;
  minAge = '';
  limitAge = '';
  ageError = false;

  narrow(min: string, max: string): void {
    if (!min.trim() && !max.trim()) { this.filterAge('all'); return; }
    const bounds = ageBounds(min, max, this.lifetimes[0]?.age ?? 0);
    if (!bounds) { this.ageError = true; return; }
    [this.minAge, this.limitAge] = bounds;
    this.filterAge('manual');
  }
  applyBin(index: number): void {
    if (index === this.chosenBin) { this.filterAge('all'); return; }
    this.chosenBin = index;
    this.filterAge('bin');
  }

  ageOrder = 'old';
  orderAges(order: string): void {
    this.ageOrder = order;
    this.filterAge(this.ageRange);
  }

  filterAge(range: string): void {
    this.ageError = false;
    if (range !== 'manual') { this.minAge = this.limitAge = ''; }
    if (range !== 'bin') { this.chosenBin = -1; }
    const bin = this.bins[this.chosenBin];
    if (!bin && range === 'bin') { range = 'all'; this.chosenBin = -1; }
    this.ageRange = range;
    this.ageRows = range === 'all' ? this.lifetimes
      : range === 'manual' ? this.lifetimes.filter(life => life.age >= +this.minAge && life.age <= +this.limitAge)
      : this.lifetimes.filter(life => bin ? life.age >= bin.start && life.age <= bin.end
        : range === 'same' ? life.age === 0 : life.age > 0);
    this.maxAge = Math.max(1, this.ageRows[0]?.age || 0);
    const size = this.ageRows.length;
    this.p50 = this.ageRows[size - Math.ceil(size * .5)]?.age;
    this.p90 = this.ageRows[size - Math.ceil(size * .9)]?.age;
    if (this.ageOrder === 'value') { this.ageRows = [...this.ageRows].sort((a, b) => b.value - a.value); }
    if (this.ageOrder === 'young') { this.ageRows = [...this.ageRows].reverse(); }
    this.ageTotal = this.ageRows.reduce((sum, row) => sum + BigInt(row.value), BigInt(0)).toLocaleString();
  }

  private matchOutputs(): void {
    this.lifetimes = [];
    const outputs = new Map<string, {row: LedgerRow; amount: number}>();
    const spent = new Set<string>();
    const ambiguous = new Set<string>();
    for (const row of this.entries) {
      if (!Number.isSafeInteger(row.height)) { continue; }
      for (const ref of row.references) {
        const key = ref.txid + ':' + ref.index;
        if (ref.received) { outputs.set(key, {row, amount: ref.amount}); }
        else if (spent.has(key)) {
          // Competing spend records cannot establish an output lifetime.
          ambiguous.add(key);
        } else { spent.add(key); }
      }
    }
    for (const row of this.entries) {
      if (!Number.isSafeInteger(row.height)) { continue; }
      for (const ref of row.references) {
        if (ref.received) { continue; }
        const key = ref.txid + ':' + ref.index;
        const creation = outputs.get(key);
        if (!creation || ambiguous.has(key) || creation.row === row || !Number.isSafeInteger(ref.amount) || ref.amount < 0 || creation.amount !== ref.amount || creation.row.height > row.height) { continue; }
        this.lifetimes.push({
          origin: creation.row, spender: row, input: ref.endpoint,
          index: ref.index, value: ref.amount, age: row.height - creation.row.height,
        });
      }
    }
    this.lifetimes.sort((a, b) => b.age - a.age);
  }
  filtered: LedgerRow[] = [];
  months: string[] = [];
  selectedMonth = '';
  selectedDay = '';
  direction = 'all';
  query = '';
  status = 'all';
  readonly weekdays = Array.from({length: 7}, (_, i) => Date.UTC(2024, 0, i + 1));
  weekStart = 1;

  setStatus(status: string): void {
    this.status = status;
    if (status === 'pending') { this.selectedDay = ''; }
    this.filterRows(this.direction);
  }

  reset(): void {
    this.selectedDay = '';
    this.query = '';
    this.status = 'all';
    this.filterRows('all');
  }


  get auditHeight(): string | null {
    return this.status === 'all' && this.direction === 'all' && !this.selectedDay && /^#(0|[1-9][0-9]{0,9})$/.test(this.query)
      ? this.query.slice(1) : null;
  }

  search(value: string): void {
    this.query = value;
    this.filterRows(this.direction);
  }

  inspectLifetime(life: OutputLifetime): void {
    this.selectedDay = '';
    this.status = this.direction = 'all';
    this.search(life.origin.txid + ':' + life.index);
    this.expanded = life.spender.txid;
  }

  private matchesQuery(row: LedgerRow, term: JournalFilter): boolean {
    if (!term.search) { return true; }
    if (term.low !== undefined) { return row.height >= term.low && row.height <= term.high; }
    if (term.search.includes(':')) {
      return row.references.some(ref => ref.txid + ':' + ref.index === term.search);
    }
    return row.txid.includes(term.search);
  }
  expanded = '';
  wave: LedgerRow[] = [];
  peak = 1;
  cursor = 0;
  inflow = -1;
  outflow = -1;

  reveal(index: number, axis: HTMLElement): void {
    if (index < 0) { return; }
    this.selectPoint(index);
    axis.querySelectorAll('button')[index]?.scrollIntoView({block: 'nearest', inline: 'center'});
  }

  movePoint(event: KeyboardEvent, axis: HTMLElement, index: number): void {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) { return; }
    let point: number;
    switch (event.key) {
      case 'ArrowLeft': point = Math.max(0, index - 1); break;
      case 'ArrowRight': point = Math.min(this.wave.length - 1, index + 1); break;
      case 'Home': point = 0; break;
      case 'End': point = this.wave.length - 1; break;
      default: return;
    }
    event.preventDefault();
    this.reveal(point, axis);
    axis.querySelectorAll('button')[point]?.focus({preventScroll: true});
  }

  private peaks(): void {
    this.inflow = this.outflow = -1;
    this.wave.forEach((row, i) => {
      if (row.net === null) { return; }
      if (row.net > (this.wave[this.inflow]?.net ?? 0)) { this.inflow = i; }
      if (row.net < (this.wave[this.outflow]?.net ?? 0)) { this.outflow = i; }
    });
  }

  anchor: number | null = null;
  span: LedgerRow[] = [];
  spanTotal: string | null = null;
  from = -1;
  until = -1;

  anchorPoint(): void {
    this.anchor = this.anchor === null ? this.cursor : null;
    this.selectPoint(this.cursor);
  }

  selectPoint(index: number): void {
    this.cursor = index;
    this.from = this.anchor === null ? -1 : Math.min(this.anchor, index);
    this.until = this.anchor === null ? -1 : Math.max(this.anchor, index);
    this.span = this.anchor === null ? [] : this.wave.slice(this.from, this.until + 1);
    this.spanTotal = this.total(this.span, 'net');
  }

  receivedTotal: string | null = null;
  spentTotal: string | null = null;
  private total(rows: LedgerRow[], field: 'received' | 'spent' | 'net'): string | null {
    if (!rows.length || !rows.every(row => Number.isSafeInteger(row[field]))) { return null; }
    return rows.reduce((sum, row) => sum + BigInt(row[field]), BigInt(0)).toLocaleString();
  }

  audit: Reconciliation | null = null;
  netTotal: string | null = null;
  days: {key: string; day: number; count: number; color: string}[] = [];
  private dayCounts = new Map<string, number>();

  private dayKey(row: LedgerRow): string {
    return !Number.isFinite(row.timestamp) ? '' : new Date(row.timestamp * 1000).toISOString().slice(0, 10);
  }

  selectDay(key: string): void {
    this.selectedDay = key;
    this.filterRows(this.direction);
  }

  filterRows(direction: string): void {
    this.direction = direction;
    this.expanded = '';
    const term = journalFilter(this.query);
    this.dayCounts.clear();
    this.filtered = this.entries.filter(row => {
      if (!this.matchesQuery(row, term)) { return false; }
      if (this.status === 'confirmed' && row.pending) { return false; }
      if (this.status === 'pending' && !row.pending) { return false; }
      if (direction === 'unknown' && row.net !== null) { return false; }
      if (direction === 'in' && !(row.net > 0)) { return false; }
      if (direction === 'out' && !(row.net < 0)) { return false; }
      if (direction === 'even' && row.net !== 0) { return false; }
      const key = this.dayKey(row);
      if (key) { this.dayCounts.set(key, (this.dayCounts.get(key) || 0) + 1); }
      return !this.selectedDay || key === this.selectedDay;
    });
    this.showMonth(this.selectedMonth);
    this.wave = this.filtered.slice().reverse();
    this.anchor = null;
    this.peaks();
    this.peak = this.wave.reduce((biggest, row) => Math.max(biggest, Math.abs(row.net || 0)), 1);
    this.selectPoint(Math.max(0, this.wave.length - 1));
    this.netTotal = this.total(this.filtered, 'net');
    this.audit = this.netTotal === null ? null : new Reconciliation(this.filtered, this.entries);
    if (this.audit && !this.audit.valid) { this.netTotal = null; }
    this.receivedTotal = this.total(this.filtered, 'received');
    this.spentTotal = this.total(this.filtered, 'spent');
  }

  showMonth(month: string): void {
    this.selectedMonth = month;
    this.days = [];
    if (!month) {return;}
    const [year, m] = month.split('-').map(Number);
    const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
    this.weekStart = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7 + 1;
    for (let day = 1; day <= length; day++) {
      const key = month + '-' + String(day).padStart(2, '0');
      const count = this.dayCounts.get(key) || 0;
      const color = count ? 'rgba(45, 184, 173, ' + Math.min(0.52, 0.14 + Math.log2(count) * 0.09) + ')' : '';
      this.days.push({key, day, count, color});
    }
  }

  exportRange(address: string): void {
    if (!this.span.length) { return; }
    let running: bigint | null = BigInt(0);
    saveCsv(address.slice(0, 12) + '-range.csv', [
      ['address', 'txid', 'height', 'received_sat', 'spent_sat', 'net_sat', 'running_net_sat'],
      ...this.span.map(row => {
        running = running === null || row.net === null ? null : running + BigInt(row.net);
        return [address, row.txid, row.height, row.received, row.spent, row.net, running?.toString()];
      }),
    ]);
  }

  exportPairs(address: string): void {
    if (!this.ageRows.length) { return; }
    saveCsv(address.slice(0, 12) + '-paired.csv', [
      ['address', 'creation_txid', 'vout', 'created_height', 'created_unix', 'spending_txid', 'vin',
        'spent_height', 'spent_unix', 'gap_blocks', 'value_sat'],
      ...this.ageRows.map(row => [address, row.origin.txid, row.index, row.origin.height, row.origin.timestamp,
        row.spender.txid, row.input.slice(4), row.spender.height, row.spender.timestamp, row.age, row.value]),
    ]);
  }

  exportStatement(address: string, network = ''): void {
    if (!this.filtered.length) {return;}
    const file = [network || 'mainnet', 'btc', address.slice(0, 12), this.selectedDay || 'loaded', this.direction, this.status].join('-');
    saveCsv(file + '.csv', [
      ['address', 'txid', 'height', 'confirmed_utc', 'received_sat', 'spent_sat', 'net_sat', 'received_vouts', 'spent_outpoints', 'network', 'status'],
      ...this.filtered.map(row => [
        address, row.txid, row.height, Number.isFinite(row.timestamp) ? new Date(row.timestamp * 1000).toISOString() : '',
        row.received, row.spent, row.net,
        row.references.filter(ref => ref.received).map(ref => ref.index).join(' '),
        row.references.filter(ref => !ref.received).map(ref => ref.txid + ':' + ref.index).join(' '),
        network || 'mainnet', row.pending ? 'pending' : 'confirmed',
      ]),
    ]);
  }

  load(txs: Transaction[], target: string, pubkey: boolean): void {
    const expanded = this.expanded;
    const start = this.anchor === null ? undefined : this.wave[this.anchor]?.txid;
    const end = this.wave[this.cursor]?.txid;
    const script = pubkey ? (target.length === 66 ? '21' : '41') + target + 'ac' : null;
    const matches = (out: Vout): boolean => out.scriptpubkey_address === target || (!!script && out.scriptpubkey === script);
    this.entries = txs.map(tx => {
      const references: LedgerRow['references'] = [];
      let received = 0;
      let spent = 0;
      let matched = false;
      let incomplete = false;
      for (const [inputIndex, vin] of tx.vin.entries()) {
        if (vin.is_coinbase) {continue;}
        if (!vin.prevout) { incomplete = true; continue; }
        if (matches(vin.prevout)) {
          spent += Number.isSafeInteger(vin.prevout.value) && vin.prevout.value >= 0 ? vin.prevout.value : NaN;
          references.push({endpoint: 'vin-' + inputIndex, txid: typeof vin.txid === 'string' ? vin.txid.toLowerCase() : '', index: vin.vout, amount: vin.prevout.value, received: false});
          matched = true;
        }
      }
      for (const [index, vout] of tx.vout.entries()) {
        if (matches(vout)) {
          received += Number.isSafeInteger(vout.value) && vout.value >= 0 ? vout.value : NaN;
          references.push({endpoint: 'vout-' + index, txid: tx.txid.toLowerCase(), index, amount: vout.value, received: true});
          matched = true;
        }
      }
      const validIn = !incomplete && matched && Number.isSafeInteger(spent);
      const validOut = matched && Number.isSafeInteger(received);
      return {
        txid: tx.txid.toLowerCase(),
        references,
        pending: tx.status?.confirmed === false,
        height: tx.status?.confirmed && Number.isSafeInteger(tx.status.block_height) && tx.status.block_height >= 0
          && tx.status.block_height < 0x7fffffff ? tx.status.block_height : undefined,
        timestamp: tx.status?.confirmed && Number.isSafeInteger(tx.status.block_time) && tx.status.block_time >= 0
          && tx.status.block_time <= 253402300799 ? tx.status.block_time : undefined,
        received: validOut ? received : null,
        spent: validIn ? spent : null,
        net: validIn && validOut ? received - spent : null,
      };
    });
    this.matchOutputs();
    this.buildBins();
    this.filterAge(this.ageRange);
    let dayExists = false;
    const visibleMonths = new Set<string>();
    for (const row of this.entries) {
      const key = this.dayKey(row);
      if (!key) {continue;}
      visibleMonths.add(key.slice(0, 7));
      if (key === this.selectedDay) { dayExists = true; }
    }
    this.months = Array.from(visibleMonths).sort().reverse();
    this.selectedMonth = visibleMonths.has(this.selectedMonth) ? this.selectedMonth : this.months[0];
    this.selectDay(dayExists ? this.selectedDay : '');
    if (expanded && this.filtered.some(row => row.txid === expanded)) { this.expanded = expanded; }
    if (end) {
      const cursor = this.wave.findIndex(row => row.txid === end);
      const anchor = start ? this.wave.findIndex(row => row.txid === start) : -1;
      if (cursor >= 0) {
        this.anchor = anchor >= 0 ? anchor : null;
        this.selectPoint(cursor);
      }
    }
  }
}
