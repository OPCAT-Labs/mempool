import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { Transaction } from '@interfaces/electrs.interface';
import { isAssetOwner, isHash } from '@app/shared/asset-index';
import { formatTokenAmount } from '@app/shared/token-amount';
import { saveCsv } from '../block/save-csv';
import { ownerLedger, OwnerRow } from './inspect-states';

@Component({
  selector: 'app-state-owners',
  templateUrl: './state-owners.component.html',
  styleUrl: './state-reader.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StateOwnersComponent implements OnChanges {
  @Input() tx: Transaction;
  @Input() tokenId: string;
  @Input() network: string;
  @Input() localOnly: boolean;
  ledger: ReturnType<typeof ownerLedger>;
  rows: OwnerRow[] = [];
  raw = false;
  direction = 0;
  changed = false;
  limit = 8;

  ngOnChanges(): void {
    this.ledger = ownerLedger(this.tx, this.tokenId);
    this.filter(0);
  }

  route(address: string): string {
    return !isAssetOwner(address, this.network === 'testnet') ? '' : isHash(address) ? '/contract' : '/address';
  }

  filter(direction: number): void {
    this.direction = direction;
    this.limit = 8;
    this.rows = this.ledger.rows.filter(row => direction > 0 ? row.delta > 0 : direction < 0 ? row.delta < 0 : true);
    if (this.changed) {
      const abs = (v: bigint): bigint => v < 0 ? -v : v;
      this.rows.sort((a, b) => {
        const diff = abs(b.delta) - abs(a.delta);
        return diff > 0 ? 1 : diff < 0 ? -1 : 0;
      });
    }
  }

  amount(value: bigint, signed = false): string {
    const n = value < 0 ? -value : value;
    return (value < 0 ? '−' : signed && value > 0 ? '+' : '') + (this.raw ? n.toString() :
      formatTokenAmount(n.toString(), this.ledger.decimals));
  }

  download(): void {
    const network = this.network || 'mainnet';
    saveCsv('opcat-' + network + '-' + this.tx.txid.slice(0, 12) + '-' + this.tokenId.slice(0, 10) +
      '-' + this.tokenId.split('_')[1] + '-owners.csv', [
      ['network', 'txid', 'token_id', 'decimals', 'owner_state', 'input_units', 'output_units', 'net_units', 'vin', 'vout'],
      ...this.rows.map(row => [network, this.tx.txid, this.tokenId, this.ledger.decimals, row.key,
        row.incoming.toString(), row.outgoing.toString(), Number.isSafeInteger(Number(row.delta)) ? Number(row.delta) : row.delta.toString(), row.inputs.join(' '), row.outputs.join(' ')]),
    ]);
  }
}
