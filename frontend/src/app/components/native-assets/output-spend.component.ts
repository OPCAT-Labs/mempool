import { hasSpendReference } from '@app/shared/spend-reference';
import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input, OnChanges, inject } from '@angular/core';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { Outspend } from '@app/interfaces/electrs.interface';
import { SharedModule } from '@app/shared/shared.module';
import { Observable, catchError, map, of, timeout } from 'rxjs';

@Component({
  selector: 'app-output-spend',
  standalone: true,
  imports: [CommonModule, SharedModule],
  templateUrl: './output-spend.component.html',
  styleUrls: ['./output-spend.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OutputSpendComponent implements OnChanges {
  @Input({ required: true }) txid: string;
  @Input({ required: true }) output: number;
  private readonly node = inject(ElectrsApiService);
  result$: Observable<{ spend: Outspend | null; checked: number }>;

  confirmed(row: Outspend): boolean {
    return (
      row.status?.confirmed === true &&
      /^[0-9a-f]{64}$/i.test(row.status.block_hash) &&
      Number.isSafeInteger(row.status.block_height) &&
      row.status.block_height >= 0
    );
  }

  ngOnChanges(): void {
    this.result$ = null;
  }

  check(): void {
    const index = this.output;
    this.result$ = this.node.getOutspends$(this.txid).pipe(
      timeout(12000),
      map((rows) => {
        const spend = Array.isArray(rows) ? rows[index] : null;
        if (
          (!spend?.spent && hasSpendReference(spend)) ||
          typeof spend?.spent !== 'boolean' ||
          (spend.spent &&
            (!/^[0-9a-f]{64}$/i.test(spend.txid) ||
              !Number.isSafeInteger(spend.vin) ||
              spend.vin < 0 ||
              spend.vin >= 0xffffffff ||
              spend.txid.toLowerCase() === this.txid.toLowerCase()))
        ) {
          return { spend: null };
        }
        return { spend };
      }),
      catchError(() => of({ spend: null })),
      map((result) => ({ ...result, checked: Date.now() }))
    );
  }
}
