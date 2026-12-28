import { afterSpend, beforeSpend, BlockSpend, JointTarget, JointSpend, jointSpends, matchedBalance, otherInputs, spendTotals, traceSpends } from './spend-runs';
import { nftMarker } from './block-data';
import { byteFields, inspectBytes } from '../transaction/byte-tape';
import { saveCsv } from './save-csv';
import { Subscription, take, timeout } from 'rxjs';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { EventEmitter, Output, AfterViewInit, ElementRef, ChangeDetectorRef, ChangeDetectionStrategy, Component, Input, OnChanges, OnDestroy } from '@angular/core';
import { TransactionStripped } from '@interfaces/node-api.interface';
import { Transaction } from '@interfaces/electrs.interface';

@Component({
  selector: 'app-spend-runs',
  templateUrl: './spend-runs.component.html',
  styleUrl: './spend-runs.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpendRunsComponent implements OnChanges, OnDestroy, AfterViewInit {
  constructor(private api: ElectrsApiService, private cd: ChangeDetectorRef, private host: ElementRef<HTMLElement>) {}

  @Output() reloadSeed = new EventEmitter<void>();
  retryTarget: number;
  failed: number | null = null;
  conflict = false;
  wrong: number | null = null;
  short?: { got: number; expected: number };
  rejected: number | null = null;
  private request?: Subscription;
  loading: number | null = null;

  ngOnDestroy(): void {
    this.request?.unsubscribe();
  }

  readonly stripSize = 24;
  get slots(): number[] {
    return Array.from({ length: Math.min(this.stripSize, this.order.length - this.base) }, (_, i) => this.base + i);
  }
  base = 0;

  private align(pos: number): void {
    this.base = Math.floor(pos / this.stripSize) * this.stripSize;
  }

  move(event: KeyboardEvent, pos: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey) { return; }
    const end = this.order.length - 1;
    const next = event.key === 'ArrowRight' ? Math.min(pos + 1, end) :
      event.key === 'ArrowLeft' ? Math.max(pos - 1, 1) :
      event.key === 'Home' ? 1 : event.key === 'End' ? end : null;
    if (next === null) { return; }
    event.preventDefault();
    event.stopPropagation();
    if (next < this.base || next >= this.base + this.stripSize) {
      this.align(next);
      this.cd.detectChanges();
    }
    this.host.nativeElement.querySelector<HTMLButtonElement>('[data-position="' + next + '"]')?.focus();
  }

  stop(): void {
    this.request?.unsubscribe();
    this.loading = null;
  }

  visit(pos: number, target = pos): void {
    if (pos === this.loading) { return; }
    if ((pos === this.rejected || pos === this.failed) && target === pos) {
      target = this.retryTarget;
    }
    this.request?.unsubscribe();
    this.loading = null;
    this.failed = null;
    this.conflict = false;
    this.rejected = null;
    if (this.loaded.has(pos)) { this.choose(pos); return; }
    const start = Math.floor(pos / this.pageSize) * this.pageSize;
    this.loading = pos;
    this.request = this.api.getBlockTransactions$(this.blockId, start).pipe(take(1), timeout(14000)).subscribe({
      next: rows => {
        this.loading = null;
        if (!this.accept(start, rows, target)) {
          this.rejected = pos;
          this.retryTarget = target;
        }
        if (this.jointTarget?.to === target) { this.revealJoint(); }
        this.cd.markForCheck();
      },
      error: () => {
        this.retryTarget = target;
        this.failed = pos;
        this.loading = null;
        if (this.jointTarget?.to === target) { this.revealJoint(); }
        this.cd.markForCheck();
      }
    });
  }

  @Input() jointTarget: JointTarget | null;
  @Input() spendAt: number | null;

  ngAfterViewInit(): void {
    if (this.spendAt !== null) {
      requestAnimationFrame(() => {
        if (this.host.nativeElement.isConnected) {
          this.host.nativeElement.querySelector(this.jointTarget ? '.joint-body, .joint-message, .joint-list, .run-conflict' : '.run-focus, .run-conflict')?.scrollIntoView({ block: 'center' });
        }
      });
    }
  }

  @Input() order: TransactionStripped[];
  @Input() seed: Transaction[];
  @Input() blockId: string;
  @Input() height: number;
  @Input() blockTime: number;
  @Input() offset: number;
  @Input() pageSize: number;

  loaded = new Map<number, Transaction>();

  pending: number[] = [];
  pendingCounts = new Map<number, number>();
  private index = new Map<string, number>();
  selected = 1;
  excluded = 0;
  below = new Set<number>();
  above = new Set<number>();
  links: BlockSpend[] = [];
  joins: JointSpend[] = [];
  joint?: JointSpend;
  get framed(): boolean {
    return !!this.joint && this.joint.lanes.some(lane => lane.vout === 0 && nftMarker(lane.out?.data)) &&
      this.joint.lanes.some(lane => lane.vout === 1);
  }
  inspected?: BlockSpend;
  lockAt?: number;
  unlockAt?: number;

  private scriptStart(pos: number, part: 'input' | 'output', index: number): number | undefined {
    const tx = this.loaded.get(pos);
    const layout = inspectBytes(tx);
    if (!layout || layout.size !== tx.size) { return; }
    return byteFields(tx).find(field => field.part === part && field.index === index)?.start;
  }
  unlockSize: number | null = null;

  moveLane(event: KeyboardEvent, i: number): void {
    if (event.ctrlKey || event.altKey || event.metaKey) { return; }
    const lanes = this.joint.lanes;
    const last = lanes.length - 1;
    const next = event.key === 'ArrowDown' ? Math.min(last, i + 1) : event.key === 'ArrowUp' ? Math.max(0, i - 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : event.key === 'Escape' ? i : null;
    if (next === null) { return; }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { this.inspected = undefined; }
    if (this.inspected && this.inspected !== lanes[next]) { this.inspect(lanes[next]); }
    this.cd.detectChanges();
    this.host.nativeElement.querySelector<HTMLButtonElement>('[data-lane="' + next + '"]')?.focus();
  }

  firstBytes(lane: BlockSpend): string {
    return lane.out.data.slice(0, 20).match(/../g)?.join(' ') || '';
  }

  inspect(lane: BlockSpend): void {
    this.inspected = this.inspected === lane ? undefined : lane;
    this.lockAt = this.scriptStart(lane.from, 'output', lane.vout);
    this.unlockAt = this.scriptStart(lane.to, 'input', lane.vin);
    const sig = this.loaded.get(lane.to).vin[lane.vin].scriptsig;
    this.unlockSize = typeof sig === 'string' && sig.length % 2 === 0 && !/[^a-f0-9]/i.test(sig) ? sig.length / 2 : null;
  }
  measure: 'data' | 'lock' | 'sat' = 'sat';
  magnitude(lane: BlockSpend): number {
    if (this.measure === 'lock') { return lane.out.scriptpubkey.length / 2; }
    return this.measure === 'sat' ? lane.out.value : lane.out.data.length / 2;
  }

  private meterScale?: { pair: JointSpend; measure: string; sum: number };
  get amount(): number {
    if (!this.joint) { return 0; }
    if (this.meterScale?.pair !== this.joint || this.meterScale.measure !== this.measure) {
      const sum = this.joint.lanes.reduce((n, lane) => n + this.magnitude(lane), 0);
      this.meterScale = { pair: this.joint, measure: this.measure, sum };
    }
    return this.meterScale.sum;
  }

  portion(lane: BlockSpend, scale: number): number {
    return scale > 0 ? this.magnitude(lane) * 100 / scale : 0;
  }
  otherValue: number | null = null;
  outgoing: number | null = null;
  totals: ReturnType<typeof spendTotals>;
  expanded = false;
  chain: BlockSpend[] = [];
  group = new Set<number>();
  related: BlockSpend[] = [];

  exportJoint(pair: JointSpend): void {
    saveCsv('block-' + this.height + '-' + pair.from + '-' + pair.to + '.csv', [
      ['block_hash', 'height', 'loaded_tx', 'block_tx', 'parent_id', 'source', 'vout',
        'child_id', 'destination', 'vin', 'value_sat', 'data_B', 'scriptPubKey_B'],
      ...pair.lanes.map(lane => [
        this.blockId, this.height, this.loaded.size, this.order.length,
        this.order[pair.from].txid, pair.from, lane.vout, this.order[pair.to].txid, pair.to,
        lane.vin, lane.out.value, lane.out.data.length / 2, lane.out.scriptpubkey.length / 2,
      ]),
    ]);
  }

  exportSpends(): void {
    const links = this.expanded ? this.chain : this.related;
    saveCsv('block-' + this.height + '-spend-' + this.selected + '.csv', [
      ['block_hash', 'block_height', 'focus', 'loaded', 'total', 'excluded', 'scope',
        'parent', 'parent_position', 'parent_page', 'vout', 'child', 'child_position', 'child_page', 'vin', 'value_sat', 'script_type'],
      ...links.map(link => [
        this.blockId, this.height, this.selected, this.loaded.size, this.order.length, this.excluded,
        this.expanded ? 'all-hops' : 'direct', this.order[link.from].txid,
        link.from, 1 + Math.floor(link.from / this.pageSize), link.vout, this.order[link.to].txid,
        link.to, 1 + Math.floor(link.to / this.pageSize), link.vin, link.out.value, link.out.scriptpubkey_type,
      ])
    ]);
  }

  crosses(link: BlockSpend): boolean {
    return Math.floor(link.from / this.pageSize) !== Math.floor(link.to / this.pageSize);
  }

  contract(link: BlockSpend): string | null {
    const out = link.out;
    return out.scriptpubkey_type === 'contract' && /^[0-9a-f]{64}$/i.test(out.scriptpubkey_address || '')
      ? out.scriptpubkey_address : null;
  }

  choose(pos: number, from?: number): void {
    this.selected = pos;
    this.inspected = undefined;
    const source = from ?? (this.jointTarget?.to === pos ? this.jointTarget.from : undefined);
    this.joint = this.joins.find(pair => pair.to === pos && (source === undefined || pair.from === source));
    this.otherValue = this.joint ? otherInputs(this.joint, this.loaded.get(pos)) : null;
    this.outgoing = this.joint ? matchedBalance(this.joint, this.loaded.get(pos), this.otherValue) : null;
    this.align(pos);
    this.pendingCounts.clear();
    for (const input of this.loaded.get(pos)?.vin ?? []) {
      const origin = this.index.get(input.txid);
      if (origin > 0 && origin < pos && !this.loaded.has(origin)) {
        this.pendingCounts.set(origin, 1 + (this.pendingCounts.get(origin) || 0));
      }
    }
    this.pending = Array.from(this.pendingCounts.keys());
    this.below = afterSpend(this.links, pos);
    this.above = beforeSpend(this.links, pos);
    this.group = new Set([pos, ...this.above, ...this.below]);
    this.chain = this.links.filter(link => link.to === pos || this.above.has(link.to) ||
      link.from === pos || this.below.has(link.from));
    this.expanded = false;
    this.totals = spendTotals(this.loaded, this.group);
    this.related = this.links.filter(link => link.to === pos || link.from === pos);
  }

  ngOnChanges(): void {
    this.conflict = false;
    this.rejected = null;
    this.failed = null;
    this.selected = this.spendAt !== null && this.spendAt >= this.offset && this.spendAt < this.offset + this.pageSize
      ? this.spendAt : Math.max(1, this.offset);
    this.request?.unsubscribe();
    this.loading = null;
    this.align(this.selected);
    this.index = new Map(this.order.map((tx, i) => [tx.txid, i]));
    this.loaded.clear();
    this.excluded = 0;
    this.links = [];
    this.joins = [];
    this.joint = undefined;
    this.above.clear();
    this.below.clear();
    this.related = [];
    if (this.accept(this.offset, this.seed) && this.jointTarget && !this.loaded.has(this.jointTarget.from)) {
      this.visit(this.jointTarget.from, this.jointTarget.to);
    }
  }

  private revealJoint(): void {
    requestAnimationFrame(() => {
      if (!this.host.nativeElement.isConnected) { return; }
      this.host.nativeElement.querySelector('.joint-body, .joint-message, .run-conflict')?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  }

  private accept(start: number, rows: Transaction[], target = this.selected): boolean {
    const expected = Math.min(this.pageSize, this.order.length - start);
    this.short = Array.isArray(rows) && rows.length !== expected ? { got: rows.length, expected } : undefined;
    const mismatch = !Array.isArray(rows) || this.short ? -1 : rows.findIndex((tx, i) => !(
      typeof tx?.txid === 'string' && tx.txid === this.order[start + i]?.txid && /^[a-f0-9]{64}$/i.test(tx.txid) &&
      tx.status?.confirmed === true && tx.status.block_hash === this.blockId && tx.status.block_height === this.height &&
      Array.isArray(tx.vin) && tx.vin.length > 0 && Array.isArray(tx.vout) &&
      tx.vin.every(input => input?.is_coinbase === (start + i === 0))));
    this.wrong = mismatch < 0 ? null : start + mismatch;
    this.conflict = this.index.size !== this.order.length || !Array.isArray(rows) || !!this.short || this.wrong !== null;
    if (this.conflict) { return false; }
    rows.forEach((tx, i) => this.loaded.set(start + i, tx));
    const checked = traceSpends(this.loaded);
    this.links = checked.links;
    this.joins = jointSpends(checked.links, this.loaded, this.blockTime);
    this.excluded = checked.excluded;
    this.choose(target, this.jointTarget?.to === target ? this.jointTarget.from : undefined);
    return true;
  }
}
