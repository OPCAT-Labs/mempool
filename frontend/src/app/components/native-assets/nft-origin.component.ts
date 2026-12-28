import { Reading, NftReader } from './nft-reader';
import { ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import { Component, ElementRef, Input, OnChanges, signal, inject, ChangeDetectionStrategy } from '@angular/core';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { Transaction } from '@app/interfaces/electrs.interface';
import { NftInfo } from '@app/services/tracker.service';
import { SharedModule } from '@app/shared/shared.module';
import { map, Observable, of, catchError, timeout } from 'rxjs';

interface Checked {
  tx: Transaction | null;
  match: boolean | null;
  checked: number;
  differences?: number[];
  conflict?: boolean;
  cost?: { fees: number; bytes: number };
}

@Component({
  selector: 'app-nft-origin',
  standalone: true,
  imports: [CommonModule, SharedModule],
  templateUrl: './nft-origin.component.html',
  styleUrls: ['./nft-origin.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NftOriginComponent implements OnChanges {
  @Input({ required: true }) item: NftInfo;
  @Input({ required: true }) contract: string;
  @Input() minter: string | null;
  private readonly node = inject(ElectrsApiService);
  private readonly reader = inject(NftReader);
  reading$: Observable<Reading>;
  cross$: Observable<Checked>;

  block(tx: Transaction): number | null {
    const s = tx?.status;
    return s?.confirmed === true &&
      Number.isSafeInteger(s.block_height) &&
      s.block_height >= 0 &&
      /^[0-9a-f]{64}$/i.test(s.block_hash)
      ? s.block_height
      : null;
  }

  private contradicts(prev: Transaction, tx: Transaction): boolean {
    const before = this.block(prev);
    const after = this.block(tx);
    if (before === null || after === null) {
      return prev.status?.confirmed === false && after !== null;
    }
    const sameHash = prev.status.block_hash.toLowerCase() === tx.status.block_hash.toLowerCase();
    return before > after || sameHash !== (before === after);
  }

  cross(row: Reading): void {
    this.image = '';
    this.clearComparison();
    const expected = this.item.commitTxid;
    this.cross$ = this.node.getTransaction$(expected).pipe(
      timeout(15000),
      map((tx): Checked => {
        if (tx?.txid?.toLowerCase() !== expected.toLowerCase() || !Array.isArray(tx.vout)) {
          throw new Error('Missing commit');
        }
        const differences: number[] = [];
        for (const [index, vin] of row.refs.entries()) {
          const a = tx.vout[index];
          const b = row.tx.vin[vin].prevout;
          for (const v of [a, b]) {
            if (
              !v?.scriptpubkey ||
              !v.data ||
              !Number.isSafeInteger(v.value) ||
              v.value < 0 ||
              !/^(?:[0-9a-f]{2})+$/i.test(v.scriptpubkey) ||
              !/^(?:[0-9a-f]{2})+$/i.test(v.data)
            ) {
              throw new Error('Incomplete previous output');
            }
          }
          if (
            a.value !== b.value ||
            a.scriptpubkey.toLowerCase() !== b.scriptpubkey.toLowerCase() ||
            a.data.toLowerCase() !== b.data.toLowerCase()
          ) {
            differences.push(index);
          }
        }
        if (this.contradicts(tx, row.tx)) {
          return { tx, match: null, conflict: true, checked: Date.now() };
        }
        const bytes = tx.size + row.tx.size;
        const fees = tx.fee + row.tx.fee;
        const complete =
          [tx.size, row.tx.size, bytes].every((n) => Number.isSafeInteger(n) && n > 0) &&
          [tx.fee, row.tx.fee, fees].every((n) => Number.isSafeInteger(n) && n >= 0);
        return {
          tx,
          match: !differences.length,
          differences,
          checked: Date.now(),
          cost: !differences.length && complete ? { fees, bytes } : null,
        };
      }),
      catchError(() => of({ tx: null, match: null, checked: Date.now() }))
    );
  }

  save(row: Reading, result: Checked): void {
    if (!row.packet || result?.match !== true) {
      return;
    }
    const summarize = (
      tx: Transaction,
      checked: number
    ): {
      txid: string;
      readAt: string;
      block: { height: number; hash: string } | null;
      feeSat: number | null;
      transactionBytes: number | null;
    } => ({
      txid: tx.txid,
      readAt: new Date(checked).toISOString(),
      block: this.block(tx) === null ? null : { height: this.block(tx), hash: tx.status.block_hash },
      feeSat: Number.isSafeInteger(tx.fee) && tx.fee >= 0 ? tx.fee : null,
      transactionBytes: Number.isSafeInteger(tx.size) && tx.size > 0 ? tx.size : null,
    });
    const record = {
      protocol: 'CAT721',
      collectionId: this.item.collectionId,
      localId: String(this.item.localId),
      scriptHash: this.contract,
      commit: summarize(result.tx, result.checked),
      mint: {
        ...summarize(row.tx, row.checked),
        output: row.out,
        carrierSat: row.tx.vout[row.out].value,
        minterInput: row.minterInput >= 0 ? row.minterInput : null,
        minterScriptHash: row.minterInput >= 0 ? this.minter : null,
      },
      pairs: row.refs.map((vin, vout) => ({ vout, vin })),
      envelope: { bytes: row.packet.length / 2, sha256: row.digest },
      file: row.file ? { mime: row.file.type, bytes: row.file.hex.length / 2, sha256: row.file.hash } : null,
    };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }));
    link.download = 'CAT721-' + record.collectionId + '-' + record.localId + '-mint.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  image = '';
  imageError = false;
  private selection = 0;
  offset = -1;

  clearComparison(): void {
    this.selection++;
    this.offset = -1;
    this.comparison.set(null);
  }
  readonly comparison = signal<'same' | 'size' | 'diff' | 'error' | 'reading' | null>(null);

  async compare(chosen: File, file: Reading['file']): Promise<void> {
    const key = ++this.selection;
    this.comparison.set(null);
    if (!chosen) {
      return;
    }
    if (chosen.size !== file.hex.length / 2) {
      this.comparison.set('size');
      return;
    }
    this.comparison.set('reading');
    try {
      const bytes = new Uint8Array(await chosen.arrayBuffer());
      if (key !== this.selection) {
        return;
      }
      const offset = bytes.findIndex((b, i) => b !== parseInt(file.hex.slice(i * 2, i * 2 + 2), 16));
      this.offset = offset;
      this.comparison.set(offset < 0 ? 'same' : 'diff');
    } catch {
      if (key === this.selection) {
        this.comparison.set('error');
      }
    }
  }

  preview(file: Reading['file']): void {
    if (!file.size || this.image) {
      this.image = '';
      return;
    }
    let bytes = '';
    for (let i = 0; i < file.hex.length; i += 2) {
      bytes += String.fromCharCode(parseInt(file.hex.slice(i, i + 2), 16));
    }
    this.image = 'data:' + file.type + ';base64,' + btoa(bytes);
  }

  private readonly route = inject(ActivatedRoute);
  private readonly host = inject(ElementRef<HTMLElement>);

  ngOnChanges(): void {
    this.reset();
    const params = this.route.snapshot.queryParamMap;
    if (
      params.get('origin') === '1' &&
      params.get('id') === this.item.collectionId &&
      params.get('nft') === String(this.item.localId)
    ) {
      this.read();
      if (typeof requestAnimationFrame !== 'function') {
        return;
      }
      requestAnimationFrame(() => {
        if (this.host.nativeElement.isConnected) {
          this.host.nativeElement.scrollIntoView({ block: 'start' });
        }
      });
    }
  }

  reset(): void {
    this.image = '';
    this.imageError = false;
    this.clearComparison();
    this.cross$ = null;
    this.reading$ = null;
  }

  read(): void {
    this.reset();
    this.reading$ = this.reader.read(this.item, this.contract, this.minter);
  }
}
