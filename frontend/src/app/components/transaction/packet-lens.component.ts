import { fitArtwork } from '../native-assets/fit-artwork';
import { CatService } from '@app/services/cat.service';
import { EventEmitter, Output, inject, ChangeDetectionStrategy, Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { commitmentStart, imageSlices, ImageSlices } from './packet-lens';
import { dimensions, Bitmap } from '../native-assets/bitmap';
import type { ByteField } from './byte-tape';

interface Report {
  file: string;
  packet: string;
  src?: string;
  decoded?: boolean;
  more?: boolean;
  focus?: string;
  zoomed?: boolean;
  failed?: boolean;
  id?: string;
  expected?: string;
  anchor?: number;
}

@Component({
  selector: 'app-packet-lens',
  templateUrl: './packet-lens.component.html',
  styleUrl: './packet-lens.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PacketLensComponent implements OnChanges {
  @Input() fields: ByteField[];
  @Input() position: number;
  @Input() txid: string;
  @Output() locate = new EventEmitter<number>();
  @Output() highlight = new EventEmitter<{ start: number; size: number }>();
  frame: ByteField | null;
  private readonly cat = inject(CatService);
  report: Promise<Report>;
  image: ImageSlices;
  size: Bitmap;

  loaded(proof: Report, img: HTMLImageElement): void {
    proof.decoded = !!this.size && img.naturalWidth === this.size.width && img.naturalHeight === this.size.height;
    proof.failed = !proof.decoded;
    if (proof.decoded) {
      proof.focus = fitArtwork(this.image.type, img);
      proof.zoomed = !!proof.focus;
    }
  }

  context(delta: number, count: number): string {
    const first = this.frame.start + this.image.body.start;
    const start = Math.max(first, this.position + delta);
    const end = Math.min(this.frame.start + this.frame.size, this.position + delta + count);
    return this.frame.hex.slice(2 * (start - this.frame.start), 2 * (end - this.frame.start))
      .toLowerCase().match(/../g)?.join(' ') ?? '';
  }

  private async inspect(packet: string, image: ImageSlices): Promise<Report> {
    try {
      const state = this.fields.find(f => f.part === 'data' && f.index === 1);
      const sdk = await this.cat.loadRuntime();
      const hex = packet.slice(image.body.start * 2);
      const result: Report = { file: sdk.sha256(hex), packet: sdk.sha256(packet) };
      if (!state || state.size > 256) { return result; }
      try {
        const { CAT721OpenMintInfo, MetadataSerializer } = await import('@opcat-labs/cat-sdk');
        const bytes = state.hex.toLowerCase();
        const info = CAT721OpenMintInfo.deserializeState(bytes);
        if (CAT721OpenMintInfo.serializeState(info) === bytes && /^[a-f0-9]{64}$/.test(info.contentDataHash)) {
          result.id = String(info.localId);
          result.expected = info.contentDataHash;
          const offset = commitmentStart(bytes, result.expected);
          if (offset !== null) { result.anchor = state.start + offset; }
          if (result.expected === result.packet && typeof btoa === 'function') {
            const data = MetadataSerializer.deserialize(packet);
            if (data?.type === 'NFT' && !data.info.delegate && !data.info.contentEncoding &&
              MetadataSerializer.decodeContentType(data.info.contentType) === image.type && data.info.contentBody === hex) {
              const binary = hex.replace(/../g, pair => String.fromCharCode(parseInt(pair, 16)));
              result.src = 'data:' + image.type + ';base64,' + btoa(binary);
            }
          }
        }
      } catch {
        // Other output formats do not establish a commitment to this file.
      }
      return result;
    } catch {
      return null;
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes.fields && !changes.txid) { return; }
    const frame = this.fields.find(f => f.part === 'data' && f.index === 0);
    this.frame = frame?.size <= 1048576 && /^0363617453/i.test(frame.hex) ? frame : null;
    this.image = this.frame && imageSlices(frame.hex);
    this.size = this.image && dimensions(this.image.type, frame.hex.slice(2 * this.image.body.start));
    this.report = this.size ? this.inspect(frame.hex.toLowerCase(), this.image) : null;
  }
}
