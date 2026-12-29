import { ChangeDetectionStrategy, Component, inject, Input, OnChanges } from '@angular/core';
import type { Transaction } from '../../interfaces/electrs.interface';
import { StateService } from '@app/services/state.service';
import { AddressFlow, findAddresses, FlowFilter, pageAddresses, Reference, selectReferences } from './address-flow';
import { saveCsv } from './save-csv';

@Component({
  selector: 'app-block-focus',
  templateUrl: './block-focus.component.html',
  styleUrl: './block-focus.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockFocusComponent implements OnChanges {
  @Input() rows: Transaction[];
  @Input() positions: ReadonlyMap<string, number>;
  @Input() hash: string;
  @Input() height: number;
  private readonly state = inject(StateService);
  entries: AddressFlow[] = [];
  missing = 0;
  query = '';
  hits: AddressFlow[] = [];
  active: AddressFlow | null = null;
  filter: FlowFilter = 'all';
  refs: Reference[] = [];
  offset = 0;
  private addressOffset = 0;
  readonly limit = 6;
  get count(): number { return this.active ? this.refs.length : this.hits.length; }
  get end(): number { return Math.min(this.offset + this.limit, this.count); }
  ngOnChanges(): void {
    const { entries, missing } = pageAddresses(this.rows, this.positions);
    this.entries = entries;
    this.missing = missing;
    this.search('');
  }
  search(value: string): void {
    this.query = value;
    this.hits = findAddresses(this.entries, value);
    this.addressOffset = 0;
    this.select(null);
  }
  select(entry: AddressFlow | null): void {
    if (entry) { this.addressOffset = this.offset; }
    this.active = entry;
    this.narrow('all');
    if (!entry) { this.offset = this.addressOffset; }
  }
  narrow(filter: FlowFilter): void {
    this.offset = 0;
    this.filter = filter;
    this.refs = this.active ? selectReferences(this.active, filter) : [];
  }
  next(direction: number): void {
    const next = this.offset + direction * this.limit;
    if (next >= 0 && next < this.count) { this.offset = next; }
  }
  exportRefs(): void {
    if (!this.active || !this.refs.length) { return; }
    const network = this.state.isAnyTestnet() ? 'testnet' : 'mainnet';
    saveCsv(['opcat', network, this.height, 'references', this.filter].join('-') + '.csv', [
      ['network', 'height', 'block', 'record', 'txid', 'address', 'type', 'side', 'index', 'value_sat', 'unresolved_in_selection'],
      ...this.refs.map(r => [network, this.height, this.hash, r.record, r.txid, this.active.address,
        this.active.contract ? 'contract' : 'address', r.kind, r.index, r.amount, this.missing]),
    ]);
  }
}
