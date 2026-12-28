import { Bitmap, dimensions } from '../native-assets/bitmap';
import { CatService } from '@app/services/cat.service';
import { ChangeDetectionStrategy, Component, inject, Input, OnChanges } from '@angular/core';
import type { Transaction } from '@interfaces/electrs.interface';
import { nftMarker, contentStart } from './block-data';
import { byteFields, inspectBytes } from '../transaction/byte-tape';
import { Ribbon, ribbonLinks, RibbonPart, RibbonSpan, ribbonSpan } from './block-ribbon';
import type { JointSpend } from './spend-runs';
import { commitmentStart, imageSlices } from '../transaction/packet-lens';

interface Result {
  others?: number[];
  match?: number;
  refs?: number[];
  values?: number[];
  dataAt?: number;
  stateAt?: number;
  prefix?: number;
  commitment?: number;
  start?: number | null;
  file?: { type: string; hex: string; size: Bitmap; src: string; digest: string };
  id?: string;
  digest?: string;
  expected?: string;
}

@Component({
  selector: 'app-block-frame',
  templateUrl: './block-frame.component.html',
  styleUrl: './block-frame.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockFrameComponent implements OnChanges {
  @Input() tx: Transaction;
  @Input() pos: number;
  @Input() pair?: JointSpend;
  @Input() child?: Transaction;
  part: RibbonPart = 'image';
  ribbon: Ribbon | null = null;

  private readonly cat = inject(CatService);
  result: Promise<Result> | null = null;
  decoded = false;
  unavailable = false;
  navigatePart(event: KeyboardEvent, panel: HTMLElement): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
    const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('.ribbon-chunks button'));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0) { return; }
    const next = event.key === 'ArrowLeft' ? Math.max(0, current - 1) :
      event.key === 'ArrowRight' ? Math.min(buttons.length - 1, current + 1) :
      event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null;
    if (next === null) { return; }
    event.stopPropagation();
    event.preventDefault();
    buttons[next].focus();
    buttons[next].click();
  }

  lead(selected: RibbonSpan): string {
    const data = selected.vout ? this.state : this.packet;
    const length = Math.min(8, selected.end - selected.start + 1);
    return data.slice(selected.offset * 2, (selected.offset + length) * 2).match(/../g)?.join(' ') || '';
  }

  span(item: Result): RibbonSpan | null {
    return ribbonSpan(this.part, item.dataAt, item.stateAt, item.prefix, item.file.hex.length / 2, item.commitment);
  }

  toggle(): void {
    this.part = 'image';
    this.decoded = this.unavailable = false;
    this.result = this.result ? null : this.read(this.packet, this.state, this.tx);
  }

  escape(event: Event, button: HTMLButtonElement): void {
    if (!this.result) { return; }
    event.stopPropagation();
    this.toggle();
    button.focus();
  }

  private localOutput(id: string): number | null {
    if (!this.ribbon) { return null; }
    const runtime = this.cat.runtime;
    let hit: number | null = null;
    try {
      for (const [index, out] of this.child.vout.entries()) {
        if (!out.data || !this.cat.decodeScriptTags(out.scriptpubkey).includes(runtime.CatTags.CAT721_TAG)) { continue; }
        const value = runtime.CAT721.deserializeState(out.data);
        if (runtime.CAT721.serializeState(value) !== out.data.toLowerCase()) { return null; }
        if (String(value.localId) !== id) { continue; }
        if (hit !== null || !Number.isSafeInteger(out.value) || out.value < 0) { return null; }
        hit = index;
      }
    } catch { return null; }
    return hit;
  }

  async read(packet: string, state: string, tx: Transaction): Promise<Result> {
    try {
      if (!state || state.length > 512) { return {}; }
      const [sdk, runtime] = await Promise.all([import('@opcat-labs/cat-sdk'), this.cat.loadRuntime()]);
      const info = sdk.CAT721OpenMintInfo.deserializeState(state);
      if (sdk.CAT721OpenMintInfo.serializeState(info) !== state || !/^[a-f0-9]{64}$/i.test(info.contentDataHash)) {
        return {};
      }
      const digest = runtime.sha256(packet);
      const expected = info.contentDataHash;
      if (digest !== expected) { return { digest, expected }; }
      const data = sdk.MetadataSerializer.deserialize(packet);
      if (data?.type !== 'NFT') { return {}; }
      const verified = { id: String(info.localId), digest, expected };
      const hex = data.info.contentBody;
      if (data.info.contentEncoding || data.info.delegate || !hex || hex.length > packet.length) { return verified; }
      const type = sdk.MetadataSerializer.decodeContentType(data.info.contentType);
      const size = dimensions(type, hex);
      if (!size || typeof btoa !== 'function') { return verified; }
      let binary = '';
      for (let i = 0; i < hex.length; i += 2) { binary += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16)); }
      const src = 'data:' + type + ';base64,' + btoa(binary);
      const fields = byteFields(tx);
      const childFields = this.ribbon && inspectBytes(this.child)?.size === this.child.size ? byteFields(this.child) : [];
      const refs = this.ribbon && [this.ribbon.file, this.ribbon.state].map(lane =>
        childFields.find(f => f.side === 'vin' && f.index === lane.vin && f.label === 'prevTx')?.start);
      const values = [0, 1].map(index => fields.find(f => f.label === 'value' && f.side === 'vout' && f.index === index)?.start);
      const stateAt = fields.find(f => f.part === 'data' && f.index === 1)?.start;
      const field = fields.find(f => f.part === 'data' && f.index === 0);
      const start = field ? contentStart(packet, hex, field.start) : null;
      const slices = imageSlices(packet);
      const prefix = slices?.type === type && packet.slice(slices.body.start * 2) === hex ? slices.body.start : null;
      const others = this.ribbon && this.child.vin.map((_, index) => index)
        .filter(index => index !== this.ribbon.file.vin && index !== this.ribbon.state.vin);
      const match = refs?.every(Boolean) ? this.localOutput(verified.id) : null;
      return {
        ...verified, match, others, start, prefix, refs, values, dataAt: field?.start, stateAt,
        commitment: commitmentStart(state, expected),
        file: { type, hex, size, src, digest: runtime.sha256(hex) }
      };
    } catch {
      return {};
    }
  }

  packet = '';
  state = '';
  ngOnChanges(): void {
    this.decoded = this.unavailable = false;
    this.result = null;
    this.part = 'image';
    this.ribbon = ribbonLinks(this.pair, this.pos, this.tx, this.child);
    const packet = this.tx?.vout?.[0]?.data;
    const layout = nftMarker(packet) && inspectBytes(this.tx);
    this.packet = layout && layout.size === this.tx.size ? packet.toLowerCase() : '';
    this.state = this.packet && this.tx?.vout?.[1]?.data?.toLowerCase() || '';
  }
}
