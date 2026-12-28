import { packetDifference, fileStart, nextChange } from './packet-difference';
import { ChangeDetectionStrategy, Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@app/shared/shared.module';
import type { NftInfo } from '@app/services/tracker.service';
import type { Reading } from './nft-reader';

type Cell = { at: number; changed: boolean; bytes: string[] };
type Entry = Reading & { src?: string; loaded?: boolean; failed?: boolean; focus?: string };

@Component({
  selector: 'app-packet-pair',
  standalone: true,
  imports: [CommonModule, SharedModule],
  templateUrl: './packet-pair.component.html',
  styleUrls: ['./packet-pair.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PacketPairComponent implements OnChanges {
  window: Cell[] = [];

  printable(hex: string): string {
    const byte = parseInt(hex, 16);
    return byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '·';
  }

  index = 0;

  get selected(): Cell { return this.window[this.index]; }

  private raw: string[];

  adjacent(step: -1 | 1): void {
    const target = nextChange(this.raw[0], this.raw[1], this.selected.at, step);
    if (target < 0) { return; }
    if (target < this.window[0].at || target > this.window[this.window.length - 1].at) {
      this.draw(Math.max(this.diff.first, step > 0 ? target : target - 63));
    }
    this.move(target);
  }

  move(at: number): void {
    this.index = Math.min(this.window.length - 1, Math.max(0, at - this.window[0].at));
  }

  invalid = false;

  seek(input: string): void {
    const at = Number(input);
    if (!/^[0-9]{1,7}$/.test(input) || at >= this.diff.size) {
      this.invalid = true;
      return;
    }
    this.draw(Math.min(at, Math.max(0, this.diff.size - 64)));
    this.move(at);
  }

  draw(at: number): void {
    this.invalid = false;
    this.index = 0;
    this.window = Array.from({length: Math.min(64, this.diff.size - at)}, (_, index) => {
      const pos = at + index;
      const bytes = this.raw.map(raw => raw.slice(pos * 2, pos * 2 + 2));
      return { at: pos, changed: bytes[0] !== bytes[1], bytes };
    });
  }

  get insideTrait(): boolean {
    return this.trait && this.selected.at >= this.left.trait.at && this.selected.at < this.left.trait.at + 64;
  }

  get trait(): boolean {
    const { trait } = this.left;
    return !!trait && trait.at === this.right.trait?.at && this.start !== null &&
      trait.at + 64 <= this.start && this.diff.first >= trait.at && this.diff.last < trait.at + 64;
  }

  start: number | null;
  diff: ReturnType<typeof packetDifference>;

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes.left && !changes.right) { return; }
    this.raw = [this.left.packet.toLowerCase(), this.right.packet.toLowerCase()];
    const first = fileStart(this.raw[0], this.left.file.hex.toLowerCase());
    const second = fileStart(this.raw[1], this.right.file.hex.toLowerCase());
    this.start = first === second ? first : null;
    this.diff = packetDifference(this.raw[0], this.raw[1]);
    this.draw(Math.max(0, this.diff.first));
  }

  @Input() preview = false;
  @Input({required:true}) left: Entry;
  @Input({required:true}) right: Entry;
  @Input({required:true}) a: NftInfo;
  @Input({required:true}) b: NftInfo;
}
