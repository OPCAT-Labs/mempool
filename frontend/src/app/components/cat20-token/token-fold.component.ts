import { ChangeDetectionStrategy, Component, Input, OnChanges } from '@angular/core';
import { Transaction } from '@app/interfaces/electrs.interface';
import { TokenInfo } from '@app/services/tracker.service';
import { formatTokenAmount } from '@app/shared/token-amount';
import { foldSample, includedTxs } from './token-fold';

@Component({
  selector: 'app-token-fold',
  templateUrl: './token-fold.component.html',
  styleUrl: './token-fold.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TokenFoldComponent implements OnChanges {
  @Input() rows: Transaction[];
  @Input() token: TokenInfo;
  @Input() seed: string | null;
  stale = false;
  focus = '';
  direction: 'single' | 'up' | 'down' = 'single';
  included = new Set<string>();
  sample: ReturnType<typeof foldSample>;
  ports: ReturnType<typeof foldSample>['ports'];
  raw = false;
  owner = '';
  inspect(view: typeof this.view, owner = ''): void {
    this.view = view;
    this.owner = owner;
  }

  view: 'in' | 'out' | 'pairs' | 'owners' = 'out';
  get incoming(): boolean { return this.view === 'in'; }
  get pairs(): boolean { return this.view === 'pairs'; }
  data: ReturnType<typeof foldSample>;

  ngOnChanges(): void {
    this.sample = foldSample(this.rows, this.token);
    const match = /^(single|up|down)-([0-9a-f]{64})$/.exec(this.seed || '');
    this.select(match?.[2] || '', match?.[1] === 'up' ? 'up' : match?.[1] === 'down' ? 'down' : 'single');
    this.stale = !!this.seed && this.seed !== '1' && !this.focus;
  }

  select(id: string, direction: typeof this.direction = 'single'): void {
    this.stale = false;
    this.direction = direction;
    this.focus = this.rows.some(row => row.txid === id) ? id : '';
    this.included = includedTxs(this.sample, this.focus, this.direction);
    this.data = this.focus ? foldSample(this.rows.filter(tx => this.included.has(tx.txid)), this.token) : this.sample;
    let position = 0;
    this.ports = this.rows.map(row => !this.focus || this.included.has(row.txid)
      ? this.data.ports[position++]
      : { inputs: [], outputs: [] });
    this.inspect('out');
  }

  navigate(event: KeyboardEvent): void {
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) { return; }
    const buttons = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button');
    const index = Array.from(buttons).indexOf(event.target as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case 'Escape': next = 0; break;
      case 'Home': next = 1; break;
      case 'End': next = buttons.length - 1; break;
      case 'ArrowLeft': next = Math.max(0, index - 1); break;
      case 'ArrowRight': next = Math.min(buttons.length - 1, index + 1); break;
      default: return;
    }
    event.preventDefault();
    this.select(this.rows[next - 1]?.txid || '', next ? this.direction : 'single');
    buttons[next].focus();
  }

  save(): void {
    if (this.stale || this.sample.conflicts.length || this.sample.incomplete.length) { return; }
    const { gross, reused, start, end, starts, ends, pairs, owners } = this.data;
    const report = {
      scope: 'Selected decoded CAT20 outputs only. Includes change. Endpoints may be spent outside this sample.',
      tokenId: this.token.tokenId,
      contract: this.token.tokenScriptHash,
      decimals: this.token.decimals,
      units: 'base',
      focus: this.focus || null,
      direction: this.focus ? this.direction : 'all',
      rows: this.rows.filter(row => !this.focus || this.included.has(row.txid)).map(row => ({
        txid: row.txid, block: row.status?.block_hash || null, height: row.status?.block_height ?? null,
      })),
      gross, reused, start, end, difference: end - start,
      starts: starts.map(leg => ({ source: leg.point, tx: leg.tx, vin: leg.index, owner: leg.owner, amount: leg.raw })),
      pairs: pairs.map(({ source, input }) => ({
        source: source.point, tx: input.tx, vin: input.index, owner: input.owner, amount: input.raw,
      })),
      ends: ends.map(leg => ({ source: leg.point, owner: leg.owner, amount: leg.raw })),
      owners: owners.map(item => ({ ...item, net: item.end - item.start })),
    };
    const json = JSON.stringify(report, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    link.download = 'cat20-' + this.token.tokenId + '-' + (this.focus || 'sample') + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  signed(amount: bigint): string {
    return (amount < 0 ? '−' : amount > 0 ? '+' : '') + this.format(amount < 0 ? -amount : amount);
  }

  format(amount: bigint): string {
    return this.raw ? amount.toString() : formatTokenAmount(amount.toString(), this.token.decimals);
  }
}
