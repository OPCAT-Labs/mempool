import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { BlockExtended } from '@interfaces/node-api.interface';
import { SharedModule } from '@app/shared/shared.module';

@Component({
  selector: 'app-block-lens',
  standalone: true,
  imports: [SharedModule],
  templateUrl: './block-lens.component.html',
  styleUrls: ['./block-lens.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockLensComponent {
  @Input() block: BlockExtended;
  face = -1;
  digit = 0;
  private start?: { x: number; y: number };
  startSwipe(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) {return;}
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.start = { x: event.clientX, y: event.clientY };
  }
  finishSwipe(event: PointerEvent): void {
    if (!event.isPrimary || !this.start) {return;}
    const dx = this.start.x - event.clientX;
    if (Math.abs(dx) > Math.max(30, Math.abs(this.start.y - event.clientY))) {this.turn(Math.sign(dx));}
    this.start = undefined;
  }
  turn(delta: number): void {
    this.face = (Math.max(0, this.face) + delta + 3) % 3;
  }
  get hash(): string {
    return [this.block.id, this.block.previousblockhash, this.block.merkle_root][Math.max(0, this.face)] ?? '';
  }
  readonly labels = [
    $localize`:@@night.sky.id:Block hash`,
    $localize`:@@night.sky.previous:Previous block`,
    $localize`:@@night.sky.root:Merkle root`,
  ];
  readonly brightness = Array.from({ length: 16 }, (_, n) =>
    n < 7 ? 'rgba(11,19,54,' + (7 - n) / 12 + ')' : 'rgba(246,255,255,' + (n - 5) / 12 + ')'
  );
  readonly hex = '0123456789abcdef';
}
