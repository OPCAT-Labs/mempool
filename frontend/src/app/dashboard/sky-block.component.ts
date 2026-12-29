import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { blockFees } from '@app/shared/block-count';
import type { BlockExtended } from '@interfaces/node-api.interface';

@Component({
  selector: 'app-sky-block',
  standalone: true,
  templateUrl: './sky-block.component.html',
  styleUrls: ['./sky-block.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SkyBlockComponent {
  readonly blockFees = blockFees;
  @Input() block: BlockExtended;
  @Input() maxBytes = 1;
  @Input() maxFees = 1;
  @Input() ratio = 0;
  readonly levels = Array.from('0123456789abcdef', (_, index) => (index + 1) / 16);
  get height(): number {
    return Math.round(21 + 54 * this.ratio);
  }
}
