import type { BlockExtended, TransactionStripped } from '@interfaces/node-api.interface';

export class TransactionPage {
  page = 0;
  readonly limit = 10;
  get start(): number {
    return this.page * this.limit;
  }
  get rows(): TransactionStripped[] {
    return this.txs.slice(this.start, this.start + this.limit);
  }
  txs: TransactionStripped[];
  readonly original: TransactionStripped[];
  readonly block: BlockExtended | null;
  readonly error: boolean;

  constructor(original: TransactionStripped[], block: BlockExtended | null = null, error = false) {
    this.original = original;
    this.block = block;
    this.error = error;
    this.txs = original;
  }
  order = '';
  query = '';
  get last(): number {
    return Math.max(0, Math.ceil(this.txs.length / this.limit) - 1);
  }
  move(page: number): void {
    if (Number.isInteger(page)) { this.page = Math.max(0, Math.min(page, this.last)); }
  }
  navigate(event: KeyboardEvent): void {
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) { return; }
    const targets = { Home: 0, End: this.last, ArrowRight: this.page + 1, ArrowLeft: this.page - 1 };
    if (Object.prototype.hasOwnProperty.call(targets, event.key)) {
      event.preventDefault();
      this.move(targets[event.key]);
      // Keep arrow navigation available when the focused button becomes disabled.
      if (this.page === 0 || this.page === this.last) {
        (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
      }
    }
  }
  find(text: string): void {
    this.query = text.trim().toLowerCase();
    this.sort(this.order);
  }
  sort(key: string): void {
    this.order = ['rate', 'value', 'fee', 'size'].includes(key) ? key : '';
    const rows = this.query ? this.original.filter(tx => tx.txid.toLowerCase().includes(this.query)) : this.original;
    const metric = (tx: TransactionStripped): number => {
      if (this.order === 'rate') { return feeRate(tx) ?? -1; }
      if (this.order === 'size') { return validAmount(tx.vsize, 1) ?? -1; }
      return validAmount(this.order === 'fee' ? tx.fee : tx.value) ?? -1;
    };
    this.txs = this.order ? [...rows].sort((a, b) => metric(b) - metric(a)) : rows;
    this.page = 0;
  }
}

export function validAmount(value: number, minimum = 0): number | null {
  return Number.isSafeInteger(value) && value >= minimum ? value : null;
}

export function feeRate(tx: TransactionStripped): number | null {
  return validAmount(tx.vsize, 1) && validAmount(tx.fee) !== null ? tx.fee / tx.vsize : null;
}
