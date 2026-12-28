import { Component, ChangeDetectionStrategy, Input } from '@angular/core';

// Each top tile consumes one hexadecimal digit of the block ID. A change in
// the underlying block also changes the pattern at a reused height.
@Component({
  selector: 'app-crystal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` <svg viewBox="0 0 100 106" aria-hidden="true" fill="none">
    <defs>
      <linearGradient [id]="uid" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="currentColor" stop-opacity=".91" />
        <stop offset=".14" stop-color="currentColor" stop-opacity=".72" />
        <stop offset=".78" stop-color="currentColor" stop-opacity=".27" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".61" />
      </linearGradient>
    </defs>
    @if (hash) {
      <path d="M6 29 50 5 94 29V76L50 100 6 76Z" fill="#0d1942" stroke="currentColor" stroke-width="1.2" />
      <path d="M6 29 50 53 94 29V76L50 100 6 76Z" [attr.fill]="'url(#' + uid + ')'" />
      <path d="M50 53 94 29V76L50 100Z" fill="#070d2b" opacity=".38" />
      <path d="M7 29 50 5 93 29 50 53Z" fill="currentColor" opacity=".62" />
      <g transform="matrix(5.5 3 -5.5 3 50 5)">
        @for (tile of tiles; track $index) {
          <rect
            [attr.x]="$index % 8"
            [attr.y]="floor($index / 8)"
            width=".89"
            height=".89"
            [attr.fill]="tile.fill"
            [attr.opacity]="tile.opacity"
          />
        }
      </g>
      <path d="M6 29 50 53 94 29M50 53V100M6 76 50 100 94 76" stroke="currentColor" stroke-width="1.5" />
      <path d="M6 29 50 5 94 29 50 53Z" stroke="#edfaff" opacity=".8" stroke-width="1.3" />
      <path d="M6 32 50 56 94 32M6 71 50 95 94 71M6 74 50 98 94 74" stroke="currentColor" opacity=".88" />
      <path d="M6 36V29L14 24.6M42 48.6L50 53 58 48.6M50 53V66" stroke="white" opacity=".93" stroke-width="1.5" />
      @for (n of sides; track $index) {
        <path [attr.d]="n" stroke="currentColor" stroke-width="2" opacity=".8" />
      }
    } @else {
      <path d="M6 29 50 5 94 29V76L50 100 6 76Z" fill="currentColor" fill-opacity=".075" />
      <path
        d="M6 29 50 5 94 29V76L50 100 6 76ZM6 29 50 53 94 29M50 53V100"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-dasharray="5 4"
      />
      <g fill="currentColor">
        <path d="M48 19h4v4h-4zm-8 7h4v4h-4zm12 4h4v4h-4zm13-4h4v4h-4zM28 23h4v4h-4zM47 38h4v4h-4z" />
      </g>
    }
  </svg>`,
  styles: [':host,svg{display:block;width:100%}svg{overflow:visible}'],
})
export class CrystalComponent {
  tiles: { fill: string; opacity: number }[] = [];
  sides: string[] = [];
  readonly floor = Math.floor;
  hash = '';
  uid = '';
  @Input() set id(hash: string) {
    if (!hash || hash === this.hash) return;
    this.hash = hash;
    this.uid = 'crystal-' + hash;
    this.tiles = Array.from(hash, (c) => {
      const n = parseInt(c, 16);
      return { fill: n < 7 ? '#0b1336' : '#f6ffff', opacity: (Math.abs(n - 6) + 1) / 12 };
    });
    this.sides = [];
    for (let i = 0; i < 16; i++) {
      const x = 10 + 5.3 * i;
      const y = 34 + (44 - Math.abs(50 - x)) * (24 / 44);
      const h = parseInt(hash[i], 16);
      this.sides.push('M' + x + ' ' + y + 'v' + (2 + h * 0.7) + 'm0 ' + (32 - h) + 'v' + h * 0.38);
    }
  }
}
