import { saveCsv } from '../block/save-csv';
import { fieldHex, Part, ByteField, byteFields, inspectBytes } from './byte-tape';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Input, OnChanges, ViewChild } from '@angular/core';
import { Transaction } from '@interfaces/electrs.interface';

@Component({
  selector: 'app-byte-tape',
  templateUrl: './byte-tape.component.html',
  styleUrl: './byte-tape.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ByteTapeComponent implements OnChanges {
  @Input() tx: Transaction;
  @ViewChild('panel') panel: ElementRef<HTMLDetailsElement>;
  private requested: string | null = null;

  constructor(route: ActivatedRoute, cd: ChangeDetectorRef) {
    route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const values = params.getAll('byte');
      const request = values.length > 1 ? '' : (values[0] ?? null);
      if (request === this.requested) { return; }
      this.requested = request;
      if (this.tx) {
        this.open(request !== null);
        cd.markForCheck();
        if (request !== null) { this.panel?.nativeElement.scrollIntoView?.({ block: 'start' }); }
      }
    });
  }
  layout: ReturnType<typeof inspectBytes>;

  fields: ByteField[] = [];
  current: ByteField | null = null;
  peers: ByteField[] = [];
  peerIndex = -1;
  expanded = false;

  ngOnChanges(): void {
    this.layout = inspectBytes(this.tx);
    this.open(this.requested !== null);
  }

  open(value: boolean): void {
    this.expanded = value;
    this.fields = value && this.layout?.size === this.tx.size ? byteFields(this.tx) : [];
    this.selectLargest();
    if (this.fields.length && this.requested !== null) {
      const request = /^data-(0|[1-9][0-9]{0,7})$/.exec(this.requested);
      if (request) {
        const data = this.fields.find(f => f.part === 'data' && f.index === Number(request[1]));
        if (data) { this.select(data); }
        else { this.invalid = true; }
      } else {
        this.seek(this.requested);
      }
    }
  }

  save(): void {
    saveCsv(this.tx.txid.slice(0, 12) + '-bytes.csv', [
      ['txid', 'side', 'index', 'part', 'field', 'start', 'end_inclusive', 'bytes'],
      ...this.fields.map(f => [this.tx.txid, f.side, f.side ? f.index : '', f.part, f.label, f.start, f.start + f.size - 1, f.size]),
    ]);
  }

  fieldIndex = -1;
  step(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) { return; }
    const keys = { Home: 0, End: this.fields.length - 1, ArrowLeft: this.fieldIndex - 1,
      ArrowDown: this.fieldIndex - 1, ArrowRight: this.fieldIndex + 1, ArrowUp: this.fieldIndex + 1 };
    if (!Object.prototype.hasOwnProperty.call(keys, event.key)) { return; }
    event.preventDefault();
    const field = this.fields[keys[event.key as keyof typeof keys]];
    if (field) { this.select(field); }
  }

  position = 0;
  draft = '';
  invalid = false;
  before = '';
  active = '';
  after = '';

  seek(value: string): void {
    const index = /^(0|[1-9][0-9]{0,9})$/.test(value.trim()) ? Number(value) : -1;
    const target = this.fields.find(f => index >= f.start && index < f.start + f.size);
    if (!target) { this.invalid = true; return; }
    this.select(target);
    this.page(Math.floor((index - target.start) / this.pageSize) * this.pageSize, index);
  }

  @ViewChild('raw') raw: ElementRef<HTMLElement>;
  private returnTarget: HTMLElement | null = null;

  returnToSource(): void {
    if (this.returnTarget?.isConnected) {
      this.returnTarget.focus({ preventScroll: true });
      this.returnTarget.scrollIntoView({ block: 'center' });
    }
  }

  reveal({ start, size }: { start: number; size: number }): void {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(size) || size < 1 || size > 32) { return; }
    const field = this.fields.find(f => f.part === 'data' && f.start <= start && start + size <= f.start + f.size);
    if (!field) { return; }
    this.select(field);
    const offset = start - field.start;
    const page = Math.floor(offset / this.pageSize) * this.pageSize;
    this.page(Math.max(page, offset + size - this.pageSize), start, size);
    const raw = this.raw.nativeElement;
    const source = raw.ownerDocument.activeElement;
    this.returnTarget = source instanceof HTMLButtonElement ? source : null;
    raw.focus({ preventScroll: true });
    raw.scrollIntoView({ block: 'center' });
  }

  atPixel(event: MouseEvent): void {
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const byte = Math.floor((event.clientX - bounds.left) / bounds.width * this.tx.size);
    this.seek(String(byte));
  }

  selectLargest(part?: Part): void {
    const next = this.fields.reduce<ByteField | null>((a, b) =>
      (!part || b.part === part) && (!a || b.size > a.size) ? b : a, null);
    this.select(next);
  }

  readonly bytePair = /../g;
  hex = '';
  readable = '';
  offset = 0;
  readonly pageSize = 48;
  private content = '';

  page(offset: number, position?: number, highlight = 1): void {
    offset = Math.max(0, offset);
    if (offset >= this.content.length / 2) { return; }
    this.invalid = false;
    this.match = null;
    this.returnTarget = null;
    this.offset = offset;
    this.position = position ?? this.current.start + offset;
    this.draft = String(this.position);
    this.hex = this.content.slice(offset * 2, (offset + this.pageSize) * 2).toLowerCase();
    const bytes = this.hex.match(this.bytePair);
    const index = this.position - this.current.start - offset;
    this.before = index ? bytes.slice(0, index).join(' ') + ' ' : '';
    this.active = bytes.slice(index, index + highlight).join(' ');
    this.after = index + highlight < bytes.length ? ' ' + bytes.slice(index + highlight).join(' ') : '';
    this.readable = bytes.map(pair => {
      const n = Number.parseInt(pair, 16);
      return n >= 32 && n <= 126 ? String.fromCharCode(n) : '·';
    }).join('');
  }

  query = '';
  match: { start: number; end: number } | null = null;
  searchError: 'missing' | 'invalid' | '' = '';

  changeQuery(value: string): void {
    this.query = value;
    this.searchError = '';
    this.page(this.offset, this.position);
  }

  find(value: string, next = false): void {
    const from = next && this.match ? (this.match.start - this.current.start + 1) * 2 : 0;
    this.query = value;
    const text = value.replace(/\s/g, '').toLowerCase();
    this.match = null;
    if (!/^(?:[0-9a-f]{2}){1,32}$/.test(text)) { this.searchError = 'invalid'; return; }
    const haystack = this.content.toLowerCase();
    const aligned = (offset: number): number => {
      let found = haystack.indexOf(text, offset);
      while (found >= 0 && found % 2) { found = haystack.indexOf(text, found + 1); }
      return found;
    };
    let found = aligned(from);
    if (found < 0 && from) { found = aligned(0); }
    if (found < 0) { this.searchError = 'missing'; return; }
    const start = this.current.start + found / 2;
    const page = Math.floor(found / 2 / this.pageSize) * this.pageSize;
    this.page(Math.max(page, found / 2 + text.length / 2 - this.pageSize), start, text.length / 2);
    this.searchError = '';
    this.match = { start, end: start + text.length / 2 - 1 };
  }

  select(field: ByteField | null): void {
    this.query = '';
    this.match = null;
    this.searchError = '';
    if (!field || this.current?.part !== field.part || !this.peers.includes(field)) {
      this.peers = field ? this.fields.filter(f => f.part === field.part) : [];
    }
    this.fieldIndex = this.fields.indexOf(field);
    this.current = field;
    this.content = field ? fieldHex(this.tx, field) : '';
    this.hex = '';
    this.invalid = false;
    this.position = field?.start ?? 0;
    this.draft = String(this.position);
    this.page(0);
    this.peerIndex = this.peers.indexOf(field);
  }
}
