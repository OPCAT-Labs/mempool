import { ChangeDetectionStrategy, Component, DestroyRef, inject, Input, signal } from '@angular/core';
import { SharedModule } from '@app/shared/shared.module';
import { avatarTx } from './chain-print';
import { compareFile, FileDifference } from './file-compare';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-local-proof',
  standalone: true,
  imports: [CommonModule, SharedModule],
  templateUrl: './local-proof.component.html',
  styleUrls: ['./local-proof.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LocalProofComponent {
  readonly tx = avatarTx;
  readonly handId = 'ade622fbb6e56860a3125893db89dbe036d5fcc96a44f8c1425feebcbc67e30c_0';
  readonly jpegStart = 214;
  readonly ticks = Array.from({ length: 32 }, (_, i) => i);
  @Input() original: string;
  state = signal<'multiple' | 'empty' | 'idle' | 'reading' | 'error' | 'match' | 'different'>('idle');
  diff: FileDifference | null;
  cursor = 0;
  size = 0;
  example: 'copy' | 'changed' | null = null;
  private revision = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => { ++this.revision; });
  }

  clearOnEscape(event: Event, pick: HTMLButtonElement): void {
    if (this.state() === 'idle') { return; }
    event.stopPropagation();
    this.reset();
    pick.focus();
  }

  reset(): void {
    ++this.revision;
    this.example = null;
    this.diff = null;
    this.size = 0;
    this.state.set('idle');
  }

  neighbor(direction: -1 | 1): number {
    for (let i = this.cursor + direction; i >= 0 && i < this.diff.counts.length; i += direction) {
      if (this.diff.counts[i] > 0) { return i; }
    }
    return this.cursor;
  }

  section(offset: number): number { return Math.floor(offset * 32 / this.size); }

  range(index: number): string {
    const start = (n: number): number => Math.ceil(n * this.size / 32);
    return start(index) + ' – ' + (start(index + 1) - 1);
  }

  hex(value: number): string { return value.toString(16).toUpperCase().padStart(2, '0'); }

  drop(event: DragEvent): void {
    event.preventDefault();
    const files = event.dataTransfer?.files;
    if (!files?.length) { return; }
    if (files.length !== 1) {
      this.reset();
      this.state.set('multiple');
      return;
    }
    void this.read(files[0]);
  }

  choose(field: HTMLInputElement): void {
    const file = field.files?.item(0);
    field.value = '';
    if (file) { void this.read(file); }
  }

  demonstrate(change: boolean): void {
    const bytes = Uint8Array.from(this.original.match(/../g), pair => parseInt(pair, 16));
    if (change) { bytes[bytes.length - 1] ^= 1; }
    void this.read(new File([bytes], 'sample.jpg'), change ? 'changed' : 'copy');
  }

  async read(file: File, example: 'copy' | 'changed' | null = null): Promise<void> {
    this.example = example;
    const revision = ++this.revision;
    this.diff = null;
    this.size = file.size;
    if (file.size === 0) { this.state.set('empty'); return; }
    this.state.set('reading');
    if (file.size !== this.original.length / 2) {
      this.state.set('different');
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (revision !== this.revision) { return; }
      this.diff = compareFile(bytes, this.original);
      this.cursor = this.diff ? this.section(this.diff.offset) : 0;
      this.state.set(this.diff ? 'different' : 'match');
    } catch {
      if (revision === this.revision) { this.state.set('error'); }
    }
  }
}
