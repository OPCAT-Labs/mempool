import { assemble, jointBytes } from './join-strip';
import { CatService } from '@app/services/cat.service';
import { ChangeDetectionStrategy, Component, Input, inject, OnChanges, EventEmitter, Output, HostListener } from '@angular/core';
import { avatarTx } from './chain-print';
import { SharedModule } from '@app/shared/shared.module';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-join-strip',
  standalone: true,
  imports: [CommonModule, SharedModule],
  templateUrl: './join-strip.component.html',
  styleUrls: ['./join-strip.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class JoinStripComponent implements OnChanges {
  private readonly cat = inject(CatService);
  digest = '';
  edges: [string, string];
  ngOnChanges(): void { this.refresh(); }
  swap(right: boolean = !this.reversed): void {
    if (right === this.reversed) { return; }
    this.reversed = right;
    this.refresh();
  }
  @HostListener('window:pageshow', ['$event'])
  restorePage(event: PageTransitionEvent): void {
    if (event.persisted) { this.reset(); }
  }
  reset(): void {
    this.swap(false);
    if (this.changed) { this.edit.emit(); }
  }
  private refresh(): void {
    const joined = assemble(this.packet, this.image, this.reversed, this.changed);
    this.edges = jointBytes(joined, this.reversed ? this.image.length / 2 : this.prefix);
    this.digest = this.cat.runtime.sha256(joined);
  }
  readonly source = avatarTx;
  reversed = false;
  @Output() edit = new EventEmitter<void>();
  @Input() changed = false;
  @Input() packet: string;
  @Input() image: string;
  @Input() expected: string;
  get prefix(): number { return (this.packet.length - this.image.length) / 2; }
}
