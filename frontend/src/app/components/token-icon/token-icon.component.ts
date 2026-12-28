import { StateService } from '@app/services/state.service';
import { ChangeDetectionStrategy, Component, inject, Input, OnChanges } from '@angular/core';
import { mayHaveTokenIcon, tokenMark } from './token-icon';

@Component({
  selector: 'app-token-icon',
  templateUrl: './token-icon.component.html',
  styleUrls: ['./token-icon.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TokenIconComponent implements OnChanges {
  private readonly state = inject(StateService);
  @Input() tokenId: string;
  @Input() symbol: string;
  @Input() name: string;
  @Input() metadata?: string;
  @Input() size = 32;
  @Input() className = '';

  mark: ReturnType<typeof tokenMark>;
  private source: string | null = null;
  images: string[] = [];
  loaded = false;

  ngOnChanges(): void {
    this.mark = tokenMark(this.symbol, this.name);
    const url = this.tokenId && mayHaveTokenIcon(this.metadata)
      ? `${this.state.networkPrefix}/api/tracker/api/tokens/${this.tokenId}/icon` : null;
    if (url === this.source) { return; }
    this.source = url;
    this.loaded = false;
    // Key the image element by URL. A late load from an old ID cannot hide
    // the new placeholder, and a name change doesn't restart a failed image.
    this.images = url ? [url] : [];
  }
}
