import { Subject, Subscription, catchError, of, switchMap, timer } from 'rxjs';
import type { Transaction } from '@interfaces/electrs.interface';
import type { CatService, TokenLabelProgress } from '@app/services/cat.service';

interface Batch {
  rows: Transaction[];
  status: TokenLabelProgress | 'checking';
  request?: Subscription;
}

// A history page and a later page can be awaiting different token lookups.
// Keep their lifetimes independent; a failed page retains only its own rows.
export class AddressLabels {
  private batches = new Set<Batch>();
  private readonly progress = new Subject<TokenLabelProgress>();
  readonly progress$ = this.progress.asObservable();
  state = { pending: false, failed: false, cacheable: true };

  private readonly cat: Pick<CatService, 'labelTransactions'>;

  constructor(cat: Pick<CatService, 'labelTransactions'>) {
    this.cat = cat;
  }

  add(rows: Transaction[]): void {
    const candidates = rows.filter(tx => tx.vin.some(vin => vin.prevout?.data) || tx.vout.some(vout => vout.data));
    if (!candidates.length) { return; }
    const batch: Batch = { rows: candidates, status: 'checking' };
    this.batches.add(batch);
    this.start(batch);
  }

  retry(): void {
    for (const batch of this.batches) {
      if (batch.status === 'failed') { this.start(batch); }
    }
  }

  clear(): void {
    for (const batch of this.batches) { batch.request?.unsubscribe(); }
    this.batches.clear();
    this.refresh();
  }

  private start(batch: Batch): void {
    batch.status = 'checking';
    this.refresh();
    // Let Angular render the native amounts before loading the CAT runtime.
    batch.request = timer(0).pipe(
      switchMap(() => this.cat.labelTransactions(batch.rows)),
      catchError(() => of<TokenLabelProgress>('failed')),
    ).subscribe(status => {
      batch.status = status;
      if (status === 'complete') { this.batches.delete(batch); }
      this.refresh();
      this.progress.next(status);
    });
  }

  private refresh(): void {
    const batches = [...this.batches];
    // A new state reference updates the OnPush list without resetting expanded
    // inputs or triggering the transaction list's initialization a second time.
    this.state = {
      pending: batches.some(batch => batch.status === 'pending' || batch.status === 'updated'),
      failed: batches.some(batch => batch.status === 'failed'),
      cacheable: !batches.length,
    };
  }
}
