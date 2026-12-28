import { Component, Input, OnChanges, ChangeDetectionStrategy, SimpleChanges } from '@angular/core';
import { saveCsv } from '../block/save-csv';
import { DataMode, Payload, indexPayloads, inspectPayloads, payloadWindow } from './inspect-states';

@Component({
  selector: 'app-output-reader',
  templateUrl: './output-reader.component.html',
  styleUrl: './state-reader.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OutputReaderComponent implements OnChanges {
  @Input() source: Payload[];
  @Input() id: string;
  @Input() network: string;
  @Input() localOnly: boolean;
  @Input() layoutEnabled: boolean;
  mode: DataMode = 'hex';
  query = '';
  largest = false;
  repeats = false;
  limit = 6;
  result: ReturnType<typeof inspectPayloads>;
  indexed: ReturnType<typeof indexPayloads>;
  opened = new Set<number>();
  readonly preview = payloadWindow;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.source || changes.id) {
      if (!changes.id && this.indexed?.length === this.source.length &&
          this.indexed.every((r, i) => r.index === this.source[i].index && r.hex === this.source[i].hex)) { return; }
      this.indexed = indexPayloads(this.source);
      if (changes.id) { this.reset(); }
      else { this.apply(); }
    }
  }

  reset(): void {
    this.repeats = this.largest = false;
    this.query = '';
    this.mode = 'hex';
    this.apply();
  }

  apply(): void {
    this.limit = 6;
    this.opened.clear();
    this.result = inspectPayloads(this.indexed, this.mode, this.query, this.repeats, this.largest);
  }

  save(): void {
    if (!this.result?.rows.length) { return; }
    const network = this.network || 'mainnet';
    saveCsv('opcat-' + network + '-' + this.id.slice(0, 12) + '-output-data.csv', [
      ['network', 'txid', 'vout', 'bytes', 'identical_outputs', 'first_match_offset', 'match_bytes', 'data_hex'],
      ...this.result.rows.map(row => [network, this.id, row.index, row.hex.length / 2,
        row.copies, row.offset < 0 ? null : row.offset, this.result.matchSize || null, row.hex]),
    ]);
  }
}
