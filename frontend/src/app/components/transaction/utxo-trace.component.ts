import { payloadLength, validSat, portQuery } from './trace-values';
import { tokenUnits } from '@app/shared/asset-index';
import { isAssetId } from '../native-assets/catalog-page';
import { totalUserFees, userFee } from '@app/shared/transaction-fee';
import { followOutputs, OutputSnapshot, OutputStates, spendable } from '@app/shared/spend-reference';
import { traceLink, validEndpoint } from '@app/shared/trace-link';
import { StateService } from '@app/services/state.service';
import { saveCsv } from '../block/save-csv';
import { formatTokenAmount } from '@app/shared/token-amount';
import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, inject } from '@angular/core';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { EMPTY, Subscription, debounceTime, defaultIfEmpty, filter, fromEvent, map, merge, skip, timeout } from 'rxjs';
import { Transaction, Vout } from '@interfaces/electrs.interface';

type SpendState = 'op_return' | 'spent' | 'linked' | 'pending' | 'unspent' | 'unknown';

interface Port {
  index: number;
  input: boolean;
  output?: Vout;
  coinbase?: boolean;
  bytes: number | null;
}

interface ScriptRow {
  key: string;
  label: string;
  type: string;
  sides: Port[][];
  amounts: (number | null)[];
  net: number | null;
  sizes: (number | null)[];
}

@Component({
  selector: 'app-utxo-trace',
  templateUrl: './utxo-trace.component.html',
  styleUrls: ['./utxo-trace.component.scss'],
})
export class UtxoTraceComponent implements OnChanges, OnDestroy {
  private api = inject(ElectrsApiService);
  private request?: Subscription;
  private state = inject(StateService);
  @Input() origin?: OutputSnapshot;
  @Output() refreshOrigin = new EventEmitter<void>();
  spends: OutputStates = [];
  loading = false;

  readonly validSat = validSat;
  readonly inputLabel = $localize`:@@polish14.tx.input:Input`;
  readonly outputLabel = $localize`:@@polish14.tx.output:Output`;
  readonly systemLabel = $localize`:@@opcat.systemLabel:System record`;
  readonly spendLabels: Record<SpendState, string> = {
    op_return: 'OP_RETURN',
    spent: $localize`:@@wave.block.used:Spent`,
    linked: $localize`:@@wave.block.spentBy:Spent by`,
    pending: $localize`:@@trace600.pending:Spend pending`,
    unspent: $localize`:@@wave.block.unspent:Unspent`,
    unknown: $localize`:@@trace600.unknown:Unknown`,
  };
  spendCounts: { state: SpendState; count: number }[] = [];

  private updateSpends({ rows, loading }: OutputSnapshot): void {
    const index = this.active?.index;
    if (this.following && !this.active?.input &&
        (this.spends[index]?.txid !== rows[index]?.txid || this.spends[index]?.vin !== rows[index]?.vin)) {
      this.hop?.unsubscribe();
      this.following = false;
    }
    this.spends = rows;
    this.loading = loading;
    if (loading && !rows.length) {
      this.spendCounts = [];
      return;
    }
    const counts: Record<SpendState, number> = {spent: 0, pending: 0, linked: 0, unspent: 0, op_return: 0, unknown: 0};
    this.tx.vout.forEach((_, i) => counts[this.spendState(i)]++);
    this.spendCounts = (Object.keys(counts) as SpendState[]).filter(state => counts[state])
      .map(state => ({state, count: counts[state]}));
    if (!loading && this.query && /^[a-f0-9]{64}$/i.test(portQuery(this.query))) {
      this.filterPorts(this.filter);
    } else if (!loading && this.isSpendFilter(this.filter)) {
      this.filterPorts(counts[this.filter] ? this.filter : 'all');
    }
  }

  private isSpendFilter(value: string): value is SpendState {
    return Object.prototype.hasOwnProperty.call(this.spendLabels, value);
  }

  spendState(index: number): SpendState {
    if (this.tx.vout[index]?.scriptpubkey_type === 'op_return') { return 'op_return'; }
    const row = this.spends[index];
    if (!row) { return 'unknown'; }
    if (!row.spent) { return 'unspent'; }
    if (row.status?.confirmed === true) { return 'spent'; }
    return row.status?.confirmed === false ? 'pending' : 'linked';
  }

  private get atOrigin(): boolean {
    return !!this.origin && this.tx.txid === this.source.txid;
  }

  loadSpends(refresh = true): void {
    this.request?.unsubscribe();
    if (this.atOrigin) {
      if (refresh) { this.refreshOrigin.emit(); }
      else { this.updateSpends(this.origin); }
      return;
    }
    // A step away from the page transaction owns a separate lookup. It
    // never writes to the page and cannot receive the page's socket pushes.
    const tx = this.tx;
    if (!tx.vout.some(spendable)) {
      this.updateSpends({ rows: [], loading: false });
      return;
    }
    const reconnect = merge(
      this.state.isBrowser ? fromEvent(window, 'online') : EMPTY,
      this.state.connectionState$.pipe(skip(1), filter(state => state === 2))
    ).pipe(debounceTime(150));
    this.request = followOutputs(
      tx, () => this.api.getOutspends$(tx.txid).pipe(map(rows => [rows])), reconnect, EMPTY
    ).subscribe(snapshot => this.updateSpends(snapshot));
  }

  ngOnDestroy(): void {
    this.hop?.unsubscribe();
    this.request?.unsubscribe();
  }

  @Input() source: Transaction;
  @Input() initial = '';
  tx: Transaction;
  history: {tx: Transaction; port: Port; vin: number}[] = [];

  routeFees: number | null = null;
  distinct = 0;
  lives: {repeat: number; parent: Transaction; child: Transaction; vin: number; out: number;
    gap: number | null; seconds: number | null; x: number; width: number}[] = [];
  lifeIndex = 0;
  low: number;
  high: number;

  hasTime(timestamp?: number): boolean {
    return Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= 8640000000000;
  }

  private chart(): void {
    const heights = [...this.history.map(h => h.tx), this.tx].map(t => t.status?.block_height).filter(Number.isSafeInteger);
    this.low = heights.length ? Math.min(...heights) : 0;
    this.high = heights.length ? Math.max(...heights) : 0;
    const span = this.high - this.low || 1;
    const seen = new Map<string, number>();
    this.lives = this.history.map((entry, i) => {
      const next = this.history[i + 1]?.tx ?? this.tx;
      const [parent, child] = entry.port.input ? [next, entry.tx] : [entry.tx, next];
      const a = parent.status;
      const b = child.status;
      const gap = Number.isSafeInteger(a?.block_height) && Number.isSafeInteger(b?.block_height)
        ? b.block_height - a.block_height : NaN;
      const seconds = this.hasTime(a?.block_time) && this.hasTime(b?.block_time) ? b.block_time - a.block_time : NaN;
      const key = parent.txid + ':' + child.vin[entry.vin].vout;
      const repeat = seen.get(key) ?? 0;
      if (!repeat) { seen.set(key, i + 1); }
      return {repeat, parent, child, vin: entry.vin, out: child.vin[entry.vin].vout,
        gap: Number.isSafeInteger(gap) && gap >= 0 ? gap : null,
        seconds: Number.isSafeInteger(seconds) ? seconds : null,
        x: 100 * (a?.block_height - this.low) / span, width: 100 * gap / span};
    });
    this.distinct = seen.size;
    const nodes = new Map([...this.history.map(h => h.tx), this.tx].map(t => [t.txid, t]));
    this.routeFees = totalUserFees([...nodes.values()]);
  }

  exportRoute(): void {
    saveCsv(this.source.txid.slice(0, 12) + '-steps.csv', [
      ['step', 'direction', 'output_txid', 'vout', 'created_height', 'input_txid', 'vin', 'spent_height',
        'duration_blocks', 'time_delta_seconds', 'repeat_of_step', 'value_sat', 'data_bytes'],
      ...this.lives.map(({parent, child, vin, out, gap, seconds, repeat}, i) => {
        const output = parent.vout[out];
        return [i + 1, this.history[i].port.input ? 'up' : 'down', parent.txid, out,
          parent.status?.block_height, child.txid, vin, child.status?.block_height, gap, seconds,
          repeat || null, validSat(output.value), payloadLength(output.data)];
      }),
    ]);
  }

  future?: {history: UtxoTraceComponent['history']; tx: Transaction; port?: Port};
  restore(): void {
    const {history, tx, port} = this.future;
    this.future = undefined;
    this.history = history;
    this.display(tx);
    if (port) { this.select(this.all[port.input ? 0 : 1][port.index]); }
  }

  rewind(index: number): void {
    this.future ??= {history: this.history, tx: this.tx, port: this.active};
    const entry = this.history[index];
    this.history = this.history.slice(0, index);
    this.display(entry.tx);
    this.select(this.sides[entry.port.input ? 0 : 1][entry.port.index]);
  }

  reset(): void {
    this.future = undefined;
    this.history = [];
    this.display(this.source);
  }

  ownerPath(owner: string): string {
    if (/^[a-f0-9]{64}$/i.test(owner)) { return '/contract'; }
    return /^[13mn2][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(owner) ? '/address' : '';
  }

  private hop?: Subscription;
  following = false;
  unavailable = false;
  conflict = false;

  move(event: KeyboardEvent, port: Port, map: HTMLElement): void {
    if (event.ctrlKey || event.metaKey || event.altKey) { return; }
    let side = port.input ? 0 : 1;
    let i = this.sides[side].indexOf(port);
    switch (event.key) {
      case 'ArrowDown': i++; break;
      case 'ArrowUp': i--; break;
      case 'Home': i = 0; break;
      case 'End': i = this.sides[side].length - 1; break;
      case 'ArrowLeft': side = 0; break;
      case 'ArrowRight': side = 1; break;
      default: return;
    }
    event.preventDefault();
    const target = this.sides[side][Math.min(Math.max(0, i), this.sides[side].length - 1)];
    if (!target) { return; }
    this.select(target);
    const name = target.input ? 'vin' : 'vout';
    map.querySelector<HTMLButtonElement>('.' + name + '[data-index="' + target.index + '"]')?.focus();
  }

  rawUnits = false;

  toggleUnits(): void {
    this.rawUnits = !this.rawUnits;
    this.select(this.active);
  }

  assetJump(p: Port): void {
    if (!this.sides[p.input ? 0 : 1].includes(p)) {
      this.query = '';
      this.filterPorts('all');
    }
    this.select(p);
  }

  amountAt(p: Port): string {
    const info = p.output?.catInfo?.tokenInfo;
    return formatTokenAmount(info?.cat20State?.amount, this.rawUnits ? 0 : info?.info?.decimals);
  }

  assetPorts: Port[][] = [[], []];
  decodedTotal: string[] = [];

  private decodedFor(side: Port[], decimals: number): string {
    let sum = BigInt(0);
    for (const p of side) {
      const raw = tokenUnits(p.output.catInfo.tokenInfo.cat20State?.amount);
      if (raw === null || p.output.catInfo.tokenInfo.info.decimals !== decimals) { return '—'; }
      sum += BigInt(raw);
    }
    return side.length ? formatTokenAmount(sum.toString(), this.rawUnits ? 0 : decimals) : '—';
  }

  states: {tx: Transaction; index: number; bytes: string}[] = [];
  scriptKey(output?: Vout): string {
    const hex = output?.scriptpubkey;
    return hex && /^(?:[a-f0-9]{2})+$/i.test(hex) ? hex.toLowerCase() : '';
  }

  private stateOutputs(port?: Port): void {
    this.states = [];
    const key = this.scriptKey(port?.output);
    if (!this.history.length || !key || port.output.scriptpubkey_type !== 'contract') { return; }
    const seen = new Set<string>();
    for (const node of [...this.history.map(h => h.tx), this.tx]) {
      if (seen.has(node.txid)) { continue; }
      seen.add(node.txid);
      node.vout.forEach((out, index) => {
        if (this.scriptKey(out) === key && out.data && /^(?:[0-9a-f]{2})+$/i.test(out.data)) {
          this.states.push({tx: node, index, bytes: out.data.toLowerCase()});
        }
      });
    }
    this.states.sort((a, b) => (a.tx.status?.block_height ?? Infinity) - (b.tx.status?.block_height ?? Infinity));
  }

  outpoint(port: Port): string {
    if (port.coinbase) { return ''; }
    const source = port.input ? this.tx.vin[port.index] : null;
    const id = port.input ? source.txid : this.tx.txid;
    const index = port.input ? source.vout : port.index;
    return (port.input ? validEndpoint(id, index, this.tx.txid) : Number.isSafeInteger(index) && index >= 0 && index < 1e9)
      ? id.toLowerCase() + ':' + index : '';
  }

  select(port: Port): void {
    this.hop?.unsubscribe();
    this.following = false;
    this.unavailable = false;
    this.conflict = false;
    this.active = port;
    this.stateOutputs(port);
    const info = port?.output?.catInfo;
    const meta = info?.tokenInfo?.info;
    const state = info?.tokenInfo?.cat20State;
    this.token = info?.type === 'cat20' && isAssetId(meta?.tokenId) && state
      ? {id: meta.tokenId.toLowerCase(), label: meta.symbol || meta.name || 'CAT20',
        amount: this.amountAt(port), owner: state.address}
      : undefined;
    if (this.token) {
      this.assetPorts = this.all.map(side => side.filter(p => p.output?.catInfo?.type === 'cat20'
        && isAssetId(p.output.catInfo.tokenInfo?.info?.tokenId)
        && p.output.catInfo.tokenInfo.info.tokenId.toLowerCase() === this.token.id));
      this.decodedTotal = this.assetPorts.map(side => this.decodedFor(side, meta.decimals));
    }
    this.compareOpen = false;
    const script = this.scriptKey(port?.output);
    this.peers = port?.bytes && script
      ? this.all[port.input ? 1 : 0].filter(other => other.bytes && this.scriptKey(other.output) === script)
      : [];
  }

  follow(port: Port): void {
    const previous = this.tx.vin[port.index];
    const next = this.spends[port.index];
    const id = port.input ? previous?.txid : next?.txid;
    const target = port.input ? previous?.vout : next?.vin;
    this.select(port);
    if (!validEndpoint(id, target, this.tx.txid) || port.coinbase) {
      this.unavailable = true;
      return;
    }
    this.following = true;
    this.hop = this.api.getTransaction$(id.toLowerCase()).pipe(
      timeout(10000), defaultIfEmpty(null)
    ).subscribe({
      next: linked => {
        this.following = false;
        const result = traceLink(this.tx, port.input, port.index, id, target, linked);
        if (result === 'unavailable') { this.unavailable = true; return; }
        if (result === 'conflict') { this.conflict = true; return; }
        this.future = undefined;
        this.history = [...this.history.slice(-11), {tx: this.tx, port, vin: port.input ? port.index : target}];
        this.display(result);
        this.select(this.all[port.input ? 1 : 0][target]);
      },
      error: () => { this.following = false; this.unavailable = true; },
    });
  }

  sides: Port[][] = [[], []];
  private all: Port[][] = [[], []];
  filter = 'all';
  totals: (number | null)[] = [];
  private sumSide(side: Port[]): number | null {
    if (!side.length || !side.every(p => Number.isSafeInteger(p.output?.value) && p.output.value >= 0)) { return null; }
    const sum = side.reduce((n, p) => n + p.output.value, 0);
    return Number.isSafeInteger(sum) ? sum : null;
  }
  scriptDelta: number | null = null;
  query = '';

  find(value: string): void {
    this.query = value.trim();
    this.filterPorts('all');
  }

  focusResult(event: KeyboardEvent, container: HTMLElement): void {
    if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !this.active ||
        this.sides[0].length + this.sides[1].length !== 1) { return; }
    event.preventDefault();
    container.querySelector<HTMLButtonElement>('.port[aria-pressed="true"]')?.focus();
  }

  filterPorts(filter: string): void {
    if (filter !== 'all') { this.query = ''; }
    this.filter = filter;
    const script = this.scriptKey(this.active?.output);
    this.scriptDelta = filter === 'matching'
      ? this.groups.find(row => row.key === script)?.net ?? null : null;
    const normalized = portQuery(this.query);
    const needle = normalized.toLowerCase();
    const scriptNeedle = /^script:\s*((?:[a-f0-9]{2})+)$/.exec(needle)?.[1];
    const txid = /^[a-f0-9]{64}$/.test(needle);
    const tokenId = isAssetId(needle);
    const exactOutpoint = /^[a-f0-9]{64}:\d+$/.test(needle);
    this.sides = this.all.map(side => side.filter(port => {
      if (this.query) {
        const label = (port.input ? 'vin:' : 'vout:') + port.index;
        const source = port.input ? this.tx.vin[port.index] : null;
        if (exactOutpoint) { return this.outpoint(port) === needle; }
        if (scriptNeedle) { return this.scriptKey(port.output) === scriptNeedle; }
        if (tokenId) {
          const id = port.output?.catInfo?.tokenInfo?.info?.tokenId;
          return isAssetId(id) && id.toLowerCase() === needle;
        }
        if (txid && !port.input && this.spends[port.index]?.txid?.toLowerCase() === needle) { return true; }
        const address = port.output?.scriptpubkey_address;
        const match = /^[a-f0-9]{64}$/i.test(address)
          ? address.toLowerCase().includes(needle) : address?.includes(normalized);
        return label === needle || !!match || !!source?.txid?.toLowerCase().includes(needle);
      }
      if (this.isSpendFilter(filter)) {
        return !port.input && this.spendState(port.index) === filter;
      }
      if (filter === 'matching') {
        return !!script && this.scriptKey(port.output) === script;
      }
      if (filter === 'contracts') { return port.output?.scriptpubkey_type === 'contract'; }
      if (filter === 'payments') { return !!port.output?.scriptpubkey_address && port.output.scriptpubkey_type !== 'contract'; }
      if (filter === 'data') { return !!port.bytes; }
      return true;
    }));
    this.totals = this.sides.map(side => this.sumSide(side));
    this.scale(this.metric);
    if (!this.sides.some(side => side.includes(this.active))) { this.select(this.sides[0][0] || this.sides[1][0]); }
  }
  active?: Port;
  token?: {id: string; label: string; amount: string; owner: string};
  peers: Port[] = [];
  compareOpen = false;
  cursor = 0;
  decimal(value: string): number | string {
    return /^[a-f0-9]{2}$/i.test(value) ? parseInt(value, 16) : '—';
  }

  before = '';
  after = '';
  bytePairs: {left: string; right: string}[] = [];

  comparingStates = false;
  leftState = 0;
  rightState = 0;
  compareStates(left: number, right: number): void {
    if (left === right || !this.states[left] || !this.states[right]) { return; }
    this.comparingStates = true;
    this.leftState = left;
    this.rightState = right;
    this.before = this.states[left].bytes;
    this.after = this.states[right].bytes;
    this.diffBytes();
  }

  compare(index: number): void {
    this.comparingStates = false;
    const peer = this.peers[index];
    if (!peer) { return; }
    this.before = (this.active.input ? this.active : peer).output.data.toLowerCase();
    this.after = (this.active.input ? peer : this.active).output.data.toLowerCase();
    this.diffBytes();
  }

  exportStates(): void {
    const first = this.states[this.leftState];
    const second = this.states[this.rightState];
    saveCsv(first.tx.txid.slice(0, 12) + '-states.csv', [
      ['first_txid', 'first_vout', 'first_height', 'second_txid', 'second_vout', 'second_height',
        'offset_start', 'offset_end', 'first_hex', 'second_hex'],
      ...this.runs.map(run => [
        first.tx.txid, first.index, first.tx.status?.block_height,
        second.tx.txid, second.index, second.tx.status?.block_height,
        run.first, run.last, first.bytes.slice(run.first * 2, (run.last + 1) * 2),
        second.bytes.slice(run.first * 2, (run.last + 1) * 2),
      ]),
    ]);
  }

  runs: {first: number; last: number}[] = [];
  runPage = 0;
  private diffBytes(): void {
    this.runs = [];
    this.runPage = 0;
    this.byteLength = Math.floor(Math.max(this.before.length, this.after.length) / 2);
    this.deltas = 0;
    const width = Math.ceil(this.byteLength / 64);
    this.segments = [];
    for (let start = 0; start < this.byteLength; start += width) {
      let changes = 0;
      const end = Math.min(start + width, this.byteLength);
      for (let j = start; j < end; j++) {
        if (this.before.slice(j * 2, j * 2 + 2) !== this.after.slice(j * 2, j * 2 + 2)) {
          changes++;
          const tail = this.runs[this.runs.length - 1];
          if (tail && tail.last === j - 1) { tail.last = j; }
          else { this.runs.push({first: j, last: j}); }
        }
      }
      this.deltas += changes;
      this.segments.push({start, end, changes});
    }
    this.onlyChanges = false;
    this.sliceBytes(0);
  }

  onlyChanges = false;
  firstChange = -1;
  toggleChanges(): void {
    this.onlyChanges = !this.onlyChanges;
    if (this.onlyChanges && this.firstChange >= 0 && this.bytePairs[this.cursor]?.left === this.bytePairs[this.cursor]?.right) {
      this.cursor = this.firstChange;
    }
  }
  deltas = 0;
  segments: {start: number; end: number; changes: number}[] = [];

  seek(step: number, view: HTMLElement): void {
    if (!this.deltas) { return; }
    let offset = this.start + this.cursor;
    for (let count = 0; count < this.byteLength; count++) {
      offset = (offset + this.byteLength + step) % this.byteLength;
      const i = offset * 2;
      if (this.before.slice(i, i + 2) !== this.after.slice(i, i + 2)) {
        this.locateByte(offset);
        requestAnimationFrame(() => view.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'}));
        break;
      }
    }
  }

  locateByte(offset: number): void {
    this.sliceBytes(Math.floor(offset / 256) * 256);
    const index = offset % 256;
    if (!this.onlyChanges || this.bytePairs[index]?.left !== this.bytePairs[index]?.right) {
      this.cursor = index;
    }
    const position = this.runs.findIndex(range => range.first <= offset && range.last >= offset);
    if (position >= 0) { this.runPage = Math.floor(position / 12) * 12; }
  }

  byteLength = 0;
  start = 0;

  sliceBytes(start: number): void {
    this.start = start;
    const length = Math.min(256, this.byteLength - start);
    this.bytePairs = Array.from({length}, (_, i) => ({
      left: this.before.slice((start + i) * 2, (start + i) * 2 + 2) || '—',
      right: this.after.slice((start + i) * 2, (start + i) * 2 + 2) || '—',
    }));
    this.firstChange = this.bytePairs.findIndex(pair => pair.left !== pair.right);
    this.cursor = this.onlyChanges && this.firstChange >= 0 ? this.firstChange : 0;
    this.compareOpen = true;
  }
  rowHeight = 54;
  height = 0;
  metric = 'sats';
  peak = 1;

  magnitude(port: Port): number {
    return this.reading(port) ?? 0;
  }

  reading(port: Port): number | null {
    return this.metric === 'data' ? port.bytes : validSat(port.output?.value);
  }

  exportPorts(): void {
    saveCsv(this.tx.txid.slice(0, 12) + '-utxos.csv', [
      ['txid', 'port', 'outpoint', 'value_sat', 'script_address', 'data_bytes',
        'spend_state', 'spending_txid', 'spending_vin', 'spending_height'],
      ...this.sides.flat().map(p => {
        const ref = this.outpoint(p);
        const state = p.input ? null : this.spendState(p.index);
        const spend = !p.input && this.spends[p.index]?.spent ? this.spends[p.index] : null;
        const height = state === 'spent' ? spend.status?.block_height : null;
        return [this.tx.txid, (p.input ? 'vin:' : 'vout:') + p.index, ref, validSat(p.output?.value),
          p.output?.scriptpubkey_address, p.bytes,
          state, spend?.txid, spend?.vin, Number.isSafeInteger(height) && height >= 0 ? height : null];
      }),
    ]);
  }

  ranked = false;
  order(): void {
    this.ranked = !this.ranked;
    this.scale(this.metric);
  }

  scale(metric: string): void {
    this.metric = metric;
    for (const side of this.sides) {
      side.sort((a, b) => (this.ranked ? this.magnitude(b) - this.magnitude(a) : 0) || a.index - b.index);
    }
    this.peak = this.sides.flat().reduce((max, port) => Math.max(max, this.magnitude(port)), 1);
    this.rowHeight = this.peak >= 1000000 ? 70 : 54;
    this.height = Math.max(2, ...this.sides.map(side => side.length)) * this.rowHeight;
  }

  ngOnChanges(changes: SimpleChanges): void {
    const source = changes.source;
    if (!changes.initial && (!source || source.previousValue?.txid === this.source.txid)) {
      if (this.atOrigin && changes.origin) { this.loadSpends(false); }
      return;
    }
    this.reset();
    if (this.initial && this.initial !== 'ledger') {
      const [kind, index] = this.initial.replace(/^ledger-/, '').split('-');
      const port = this.all[kind === 'vin' ? 0 : 1][Number(index)];
      if (port) {
        this.select(port);
        if (this.initial.startsWith('ledger-') && this.scriptKey(port.output)) { this.filterPorts('matching'); }
      }
    }
  }

  groups: ScriptRow[] = [];
  coinbase = false;
  covered = 0;
  reportedFee: number | null = null;
  fullNet: number | null = null;
  byMagnitude = false;
  subsetNet: number | null = null;
  groupScope = 'all';
  visibleGroups: ScriptRow[] = [];
  filterGroups(scope: string): void {
    this.groupScope = scope;
    this.visibleGroups = this.groups.filter(row => {
      const [inputs, outputs] = row.sides;
      if (scope === 'both') { return inputs.length && outputs.length; }
      if (scope === 'inputs') { return !outputs.length; }
      if (scope === 'outputs') { return !inputs.length; }
      if (scope === 'contracts') { return row.type === 'contract'; }
      return true;
    });
    if (this.byMagnitude) {
      const size = (row: ScriptRow): number => row.net === null ? -1 : Math.abs(row.net);
      this.visibleGroups.sort((a, b) => size(b) - size(a));
    }
    const sum = this.visibleGroups.reduce((n, row) => n + (row.net ?? NaN), 0);
    this.subsetNet = Number.isSafeInteger(sum) ? sum : null;
  }

  bothCount = 0;
  groupPeak = 1;
  sizePeak = 1;
  exportGroups(): void {
    saveCsv(this.tx.txid.slice(0, 12) + '-scripts.csv', [
      ['txid', 'script', 'type', 'address', 'inputs', 'outputs', 'input_bytes', 'output_bytes', 'net_sat',
        'input_sat', 'output_sat', 'input_outpoints', 'output_outpoints'],
      ...this.visibleGroups.map(g => [this.tx.txid, g.key, g.type, g.label === g.key ? '' : g.label,
        ...g.sides.map(side => side.map(p => p.index).join(' ')), ...g.sizes, g.net,
        ...g.amounts, ...g.sides.map(side => side.map(p => this.outpoint(p)).join(' '))]),
    ]);
  }

  isolate(row: ScriptRow): void {
    if (this.filter === 'matching' && this.scriptKey(this.active?.output) === row.key) {
      this.filterPorts('all');
      return;
    }
    this.select(row.sides[0][0] ?? row.sides[1][0]);
    this.filterPorts('matching');
  }
  private groupScripts(): void {
    const rows = new Map<string, ScriptRow>();
    this.groupPeak = 1;
    this.sizePeak = 1;
    for (const port of this.all.flat()) {
      const out = port.output;
      const key = this.scriptKey(out);
      if (!key) { continue; }
      if (!rows.has(key)) {
        rows.set(key, {key, label: out.scriptpubkey_address || key, type: out.scriptpubkey_type, sides: [[], []], sizes: [0, 0], amounts: [], net: 0});
      }
      const row = rows.get(key);
      const side = row.sides[port.input ? 0 : 1];
      side.push(port);
      const i = port.input ? 0 : 1;
      row.sizes[i] = row.sizes[i] === null || port.bytes === null ? null : row.sizes[i] + port.bytes;
      this.sizePeak = Math.max(this.sizePeak, row.sizes[i] ?? 0);
      this.groupPeak = Math.max(this.groupPeak, side.length);
    }
    this.groups = [...rows.values()];
    this.bothCount = this.groups.filter(row => row.sides.every(side => side.length)).length;
    // An unidentified script could belong to any group on this side.
    const unknown = this.all.map(side => side.some(port => !port.coinbase && !this.scriptKey(port.output)));
    for (const row of this.groups) {
      row.amounts = row.sides.map((side, i) => unknown[i] ? null : side.length ? this.sumSide(side) : 0);
      const [input, output] = row.amounts;
      row.net = input === null || output === null ? null : output - input;
    }
    this.reportedFee = userFee(this.tx);
    const ports = this.all.flat();
    this.coinbase = this.all[0].some(port => port.coinbase);
    this.covered = ports.filter(p => !p.coinbase && this.scriptKey(p.output)
      && Number.isSafeInteger(p.output.value) && p.output.value >= 0).length;
    const fullInput = this.sumSide(this.all[0]);
    const fullOutput = this.sumSide(this.all[1]);
    this.fullNet = fullInput !== null && fullOutput !== null && this.covered === ports.length
      ? this.groups.reduce((total, row) => total + row.net, 0) : null;
  }

  display(tx: Transaction): void {
    this.ranked = false;
    this.tx = tx;
    this.chart();
    this.lifeIndex = this.lives.length - 1;
    this.query = '';
    this.all = [
      this.tx.vin.map((vin, index) => ({index, input: true, output: vin.prevout, bytes: vin.prevout ? payloadLength(vin.prevout.data) : null, coinbase: vin.is_coinbase})),
      this.tx.vout.map((output, index) => ({index, input: false, output, bytes: payloadLength(output.data)})),
    ];
    this.groupScripts();
    this.filterGroups('all');
    this.filterPorts('all');
    this.loadSpends(false);
  }

  line(input: boolean, index: number, count: number): string {
    const y = (this.height - count * this.rowHeight) / 2 + (index + 0.5) * this.rowHeight;
    return 'M ' + (input ? 0 : 100) + ' ' + y + ' H ' + (input ? 18 : 82)
      + ' L ' + (input ? 42 : 58) + ' ' + this.height / 2 + ' H 50';
  }
}
