import { CatService } from '@app/services/cat.service';
import { ActivatedRoute } from '@angular/router';
import { compareDigest, ComparisonByte, flipLowBit, bodyPush, edgeBytes, PartByte, sliceEnvelope } from './byte-splice';
import { AfterViewInit, inject, ElementRef, QueryList, ViewChildren, OnChanges, SimpleChanges, ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import type { ByteField } from './byte-tape';
import type { ImageSlices } from './packet-lens';

@Component({
  selector: 'app-byte-splice',
  templateUrl: './byte-splice.component.html',
  styleUrl: './byte-splice.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ByteSpliceComponent implements OnChanges, AfterViewInit {
  @Input() frame: ByteField;
  @Input() image: ImageSlices;
  @Input() position: number;
  @Input() expected: string;
  @Input() anchor: number;
  @Input() txid: string;
  @Output() locate = new EventEmitter<number>();
  @Output() highlight = new EventEmitter<{ start: number; size: number }>();
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly route = inject(ActivatedRoute);

  ngAfterViewInit(): void {
    if (this.opened) {
      const element = this.host.nativeElement;
      element.ownerDocument.defaultView?.requestAnimationFrame(() => {
        if (element.isConnected && this.opened) { element.scrollIntoView({ block: 'center' }); }
      });
    }
  }
  opened = false;
  parts: ReturnType<typeof sliceEnvelope>;
  edges: PartByte[][] = [];
  push: ReturnType<typeof bodyPush>;
  wide = false;
  private readonly cat = inject(CatService);
  digest = '';

  comparison: ComparisonByte[] = [];
  different = 0;

  get index(): number {
    const at = this.position - this.anchor;
    return at >= 0 && at < 32 ? at : 0;
  }

  private calculate(hex: string): void {
    this.hashed = hex.length / 2;
    this.digest = this.cat.runtime.sha256(hex);
    this.comparison = compareDigest(this.digest, this.expected);
    this.different = this.comparison.filter(byte => !byte.same).length;
  }

  hashed = 0;
  fileOnly = false;

  change: { tx: number; before: string; after: string } | null = null;

  flip(): void {
    const byte = this.selected;
    if (!byte) { return; }
    const copy = flipLowBit(this.parts.header + this.parts.file, byte.tx - this.frame.start);
    if (!copy) { return; }
    this.fileOnly = false;
    this.change = { tx: byte.tx, before: copy.before, after: copy.after };
    this.calculate(copy.hex);
  }

  join(fileOnly = false): void {
    this.change = null;
    this.fileOnly = fileOnly;
    const envelope = fileOnly ? this.parts.file : this.parts.header + this.parts.file;
    this.calculate(envelope);
  }

  saveHeader(): void {
    if (!this.parts || this.digest !== this.expected || this.change || this.fileOnly) { return; }
    const hex = this.parts.header;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) { bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16); }
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = this.txid + '-vout0-header.bin';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  resize(wide: boolean): void {
    this.wide = wide;
    const count = wide ? 6 : 3;
    this.edges = [
      edgeBytes(this.parts.header, this.frame.start, true, count),
      edgeBytes(this.parts.file, this.parts.boundary, false, count),
    ];
  }

  expandedLength = false;

  get expression(): string {
    return this.push.bytes.map((b, i) => parseInt(b, 16) + (i ? ' × ' + 256 ** i : '')).join(' + ');
  }

  explainLength(): void {
    this.expandedLength = !this.expandedLength;
    if (this.expandedLength) { this.locate.emit(this.frame.start + this.push.offset); }
  }

  @ViewChildren('cell') cells: QueryList<ElementRef<HTMLButtonElement>>;

  navigate(event: KeyboardEvent, tx: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
    const row = [...this.edges[0], ...this.edges[1]];
    const at = row.findIndex(byte => byte.tx === tx);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? row.length - 1
      : event.key === 'ArrowLeft' ? at - 1 : event.key === 'ArrowRight' ? at + 1 : null;
    if (next === null) { return; }
    event.preventDefault();
    if (!row[next]) { return; }
    this.locate.emit(row[next].tx);
    this.cells.get(next)?.nativeElement.focus();
  }

  get selected(): PartByte | undefined {
    return this.edges[0]?.find(b => b.tx === this.position) ?? this.edges[1]?.find(b => b.tx === this.position);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.frame || changes.image) {
      this.digest = '';
      this.change = null;
      this.expandedLength = false;
      const parameters = this.route.snapshot.queryParamMap;
      this.opened = parameters.getAll('join').length === 1 && parameters.get('join') === '1';
      this.parts = sliceEnvelope(this.frame.hex, this.frame.start, this.image.body);
      if (this.parts) {
        this.push = bodyPush(this.parts.header, this.image.mime.start + this.image.mime.size, this.image.body.size);
        const delta = this.position - this.parts.boundary;
        this.resize(this.opened && delta >= -6 && delta < 6 && (delta < -3 || delta >= 3));
      }
    }
  }
}
