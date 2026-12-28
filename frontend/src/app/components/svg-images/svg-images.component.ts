import { SvgArtworkComponent } from './svg-artwork.component';
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

@Component({
  selector: 'app-svg-images',
  standalone: true,
  imports: [SvgArtworkComponent],
  // The inline illustrations for legacy screens are not used on the explorer home page.
  template: `@defer (on immediate) {
    <app-svg-artwork [name]="name" [width]="width" [height]="height" [viewBox]="viewBox"
      [class]="class" [style]="style" [fill]="fill"></app-svg-artwork>
  }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SvgImagesComponent {
  @Input() name: string;
  @Input() class: string;
  @Input() style: string;
  @Input() width: string;
  @Input() height: string;
  @Input() viewBox: string;
  @Input() fill: string;
}
