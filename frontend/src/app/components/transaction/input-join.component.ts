import { ChangeDetectionStrategy, Component, ChangeDetectorRef, ElementRef, inject, Input, OnChanges } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Transaction } from '@interfaces/electrs.interface';
import { byteFields, inspectBytes } from './byte-tape';
import { saveCsv } from '../block/save-csv';
import { CatService } from '@app/services/cat.service';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { catchError, switchMap, Observable, of, timeout } from 'rxjs';
import { Conflict, dataSize, firstConflict, heightGap, inputBook, InputBook, sat, sharedInputs, SourceGroup } from './input-join';

interface Commitment {
  id: string;
  digest: string;
  expected: string;
}

interface Evidence {
  source: Transaction | null;
  issue?: Conflict;
  gap?: number | null;
  content?: Commitment | null;
}

@Component({
  selector: 'app-input-join',
  templateUrl: './input-join.component.html',
  styleUrl: './input-join.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InputJoinComponent implements OnChanges {
  @Input() tx: Transaction;
  book: InputBook | null;
  groups: SourceGroup[] = [];
  readonly dataSize = dataSize;
  readonly sat = sat;
  count = 0;
  active: SourceGroup;

  private readonly node = inject(ElectrsApiService);
  private readonly cat = inject(CatService);
  verification$: Observable<Evidence>;

  private async commitment(group: SourceGroup, source: Transaction): Promise<Commitment | null> {
    if (![0, 1].every(index => group.rows.some(r => r.from.vout === index))) { return null; }
    const packet = source.vout[0].data;
    const state = source.vout[1].data;
    if (!packet || packet.length > 2097152 || !/^03636174/i.test(packet) || !state || state.length > 512) { return null; }
    try {
      const [{ CAT721OpenMintInfo, MetadataSerializer }, runtime] = await Promise.all([
        import('@opcat-labs/cat-sdk'), this.cat.loadRuntime(),
      ]);
      const file = MetadataSerializer.deserialize(packet.toLowerCase());
      if (file?.type !== 'NFT') { return null; }
      const info = CAT721OpenMintInfo.deserializeState(state.toLowerCase());
      if (CAT721OpenMintInfo.serializeState(info) !== state.toLowerCase() ||
          !/^[a-f0-9]{64}$/i.test(info.contentDataHash)) { return null; }
      return { id: String(info.localId), digest: runtime.sha256(packet), expected: info.contentDataHash };
    } catch {
      return null;
    }
  }

  save(): void {
    saveCsv(this.tx.txid.slice(0, 12) + '-vin-' + this.active.rows[0].vin + '.csv', [
      ['parent_txid', 'vout', 'txid', 'vin', 'value_sat', 'prev_script_B', 'prev_data_B'],
      ...this.active.rows.map(({ vin, from }) => [
        this.active.id, from.vout, this.tx.txid, vin, sat(from.prevout?.value),
        dataSize(from.prevout?.scriptpubkey), dataSize(from.prevout?.data),
      ]),
    ]);
  }

  verify(): void {
    const current = this.active;
    this.verification$ = this.node.getTransaction$(current.id).pipe(
      timeout(15000),
      switchMap(async (source): Promise<Evidence> => {
        const issue = firstConflict(current, source);
        const gap = heightGap(source, this.tx);
        const content = issue ? null : await this.commitment(current, source);
        return { source, issue, gap, content };
      }),
      catchError(() => of({ source: null })),
    );
  }

  readonly pageSize = 8;
  offset = 0;
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly router = inject(Router);
  invalid = false;
  private byteMap: Map<number, number> | null = null;
  get positions(): Map<number, number> {
    if (!this.byteMap) {
      this.byteMap = new Map();
      if (Array.isArray(this.tx.vout) && this.tx.vin.length + this.tx.vout.length <= 10000 &&
          inspectBytes(this.tx)?.size === this.tx.size) {
        for (const field of byteFields(this.tx)) {
          if (field.side === 'vin' && field.label === 'prevTx') {
            this.byteMap.set(field.index, field.start);
          }
        }
      }
    }
    return this.byteMap;
  }

  toggle(open: boolean): void {
    this.expanded = open;
    if (open) { return; }
    this.verification$ = null;
    if (this.request !== null) {
      this.invalid = false;
      void this.router.navigate([], {
        queryParams: { join: null }, queryParamsHandling: 'merge', fragment: null, replaceUrl: true,
      });
    }
  }

  escape(event: Event): void {
    if (!this.expanded) { return; }
    event.stopPropagation();
    this.toggle(false);
    this.host.nativeElement.querySelector<HTMLElement>('.join-summary')?.focus();
  }

  reset(): void {
    void this.router.navigate([], {
      queryParams: { join: null }, queryParamsHandling: 'merge', replaceUrl: true, fragment: 'join',
    });
  }

  private request: string | null = null;
  picked: number | null = null;
  expanded = false;

  constructor() {
    inject(ActivatedRoute).queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const values = params.getAll('join');
      const query = values.length > 1 ? '' : (values[0] ?? null);
      if (query === this.request) { return; }
      this.request = query;
      if (this.tx) {
        this.restore();
        this.cd.markForCheck();
      }
    });
  }

  private restore(): void {
    this.verification$ = null;
    this.expanded = this.request !== null || this.invalid;
    const index = /^(0|[1-9]\d{0,7})$/.test(this.request) ? Number(this.request) : -1;
    const match = this.groups.find(group => group.rows.some(row => row.vin === index));
    this.invalid = this.request !== null && !match;
    this.active = match ?? this.groups[0];
    this.picked = match ? index : null;
    this.offset = match ? Math.floor(match.rows.findIndex(row => row.vin === index) / this.pageSize) * this.pageSize : 0;
    if (this.expanded && typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => this.host.nativeElement.querySelector('.join-panel')?.scrollIntoView({
        behavior: 'instant', block: 'start'
      }));
    }
  }

  navigateGroups(event: KeyboardEvent, index: number): void {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) { return; }
    const end = this.groups.length - 1;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? end :
      event.key === 'ArrowLeft' ? Math.max(0, index - 1) :
      event.key === 'ArrowRight' ? Math.min(end, index + 1) : null;
    if (target === null) { return; }
    event.preventDefault();
    this.choose(this.groups[target]);
    this.host.nativeElement.querySelectorAll<HTMLButtonElement>('.join-choice')[target]?.focus();
  }

  choose(group: SourceGroup): void {
    if (this.active === group) { return; }
    this.verification$ = null;
    this.offset = 0;
    this.picked = group.rows[0].vin;
    this.active = group;
    void this.router.navigate([], {
      queryParams: { join: this.picked }, queryParamsHandling: 'merge', replaceUrl: true, fragment: 'join',
    });
  }

  ngOnChanges(): void {
    this.byteMap = null;
    this.groups = sharedInputs(this.tx);
    this.book = this.groups.length ? inputBook(this.tx) : null;
    this.restore();
    this.count = this.groups.reduce((total, group) => total + group.rows.length, 0);
  }
}
