import { ChangeDetectionStrategy, Component, Input, inject, OnDestroy, ChangeDetectorRef, OnInit, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Observable, Subscription, fromEvent, from, mergeMap, of, catchError, timeout, map, switchMap } from 'rxjs';
import { TrackerService, NftInfo } from '@app/services/tracker.service';
import { NftReader, Reading } from './nft-reader';
import { raster } from './nft-pair.component';
import { imageHex, firstDifference, ByteDifference } from './local-image';
import { dimensions } from './bitmap';
import { fitArtwork } from './fit-artwork';
import { isHash, nftSerial } from '@app/shared/asset-index';
import { batchSize, enteredSerial, serials, serial, validPeer } from './art-serials';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DestroyRef } from '@angular/core';
import { SharedModule } from '@app/shared/shared.module';

interface Cell {
  id: string;
  n: number;
  contract: string;
  minter: string;
  item?: NftInfo;
  reading?: Reading;
  decoded?: boolean;
  focus?: string;
  src?: string;
  name?: string;
  status: 'pending' | 'missing' | 'retry' | 'conflict' | 'ready' | 'unsupported';
}

@Component({
  selector: 'app-art-sheet',
  standalone: true,
  templateUrl: './art-sheet.component.html',
  styleUrls: ['./art-sheet.component.scss'],
  imports: [CommonModule, SharedModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ArtSheetComponent implements OnDestroy, OnInit {
  @Input({required:true}) id: string;
  @Input() label: string;
  @Input() contract: string;
  @Input() minter: string;
  opened = false;
  private readonly differences = new Map<Cell, ByteDifference>();
  get localDiff(): ByteDifference | null {
    const cell = this.cells[this.active];
    if (!this.localHex || !cell?.decoded || this.localMatches.length || !cell.reading?.file) { return null; }
    if (!this.differences.has(cell)) {
      this.differences.set(cell, firstDifference(this.localHex, cell.reading.file.hex.toLowerCase()));
    }
    return this.differences.get(cell);
  }

  localDigest = '';
  localHex = '';
  localFormat = '';
  localMatches: Cell[] = [];
  localError: 'large' | 'empty' | 'invalid' | 'many' | 'read' | null = null;
  localBusy = false;
  private localEpoch = 0;

  get omitted(): string {
    return this.cells.filter(c => !c.decoded).map(c => (this.peer ? c.id.slice(0,8) + '… ' : '') + '#' + c.n).join(' · ');
  }

  moveMatch(event: KeyboardEvent, rail: HTMLElement, index: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey) { return; }
    const last = this.localMatches.length - 1;
    const at = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: last };
    if (!Object.prototype.hasOwnProperty.call(at, event.key)) { return; }
    event.preventDefault();
    const next = Math.max(0, Math.min(last, at[event.key]));
    this.active = this.cells.indexOf(this.localMatches[next]);
    rail.querySelectorAll<HTMLButtonElement>('.art-local-hit')[next]?.focus();
  }

  private updateMatches(): void {
    this.localMatches = this.localHex ? this.cells.filter(cell => cell.decoded && cell.reading?.checked &&
      cell.reading.file?.hex.toLowerCase() === this.localHex) : [];
  }

  resetLocal(): void {
    this.dragging = false;
    this.localEpoch++;
    this.differences.clear();
    this.localDigest = '';
    this.localHex = '';
    this.localFormat = '';
    this.localMatches = [];
    this.localError = null;
    this.localBusy = false;
  }

  dragging = false;

  dragLocal(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) { return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    this.dragging = true;
  }

  leaveLocal(event: DragEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
      this.dragging = false;
    }
  }

  dropLocal(event: DragEvent): void {
    this.dragging = false;
    event.preventDefault();
    const files = event.dataTransfer?.files;
    if (!files?.length) { return; }
    if (files.length !== 1) {
      this.resetLocal();
      this.localError = 'many';
      return;
    }
    void this.compareLocal(files[0]);
  }

  pickLocal(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) { void this.compareLocal(file); }
  }

  private async compareLocal(file: File): Promise<void> {
    this.resetLocal();
    const epoch = this.localEpoch;
    if (!file.size || file.size > 1048576) { this.localError = file.size ? 'large' : 'empty'; return; }
    this.localBusy = true;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (epoch !== this.localEpoch) { return; }
      const hex = imageHex(bytes);
      const type = hex.startsWith('ffd8') ? 'image/jpeg' : hex.startsWith('89504e47') ? 'image/png' : 'image/webp';
      const size = dimensions(type, hex);
      if (bytes.length !== file.size || !size) { this.localError = 'invalid'; return; }
      // The optional digest is for reference only. Equality uses the original bytes.
      if (globalThis.crypto?.subtle) {
        const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes).catch(() => null);
        if (epoch !== this.localEpoch) { return; }
        if (digest) { this.localDigest = imageHex(new Uint8Array(digest)); }
      }
      this.localFormat = type.slice(6).toUpperCase() + ' · ' + size.width + ' × ' + size.height;
      this.localHex = hex;
      this.updateMatches();
      if (this.localMatches.length && !this.localMatches.includes(this.cells[this.active])) {
        this.active = this.cells.indexOf(this.localMatches[0]);
      }
    } catch {
      if (epoch === this.localEpoch) { this.localError = 'read'; }
    } finally {
      if (epoch === this.localEpoch) { this.localBusy = false; this.cd.markForCheck(); }
    }
  }

  anchor: Cell | null = null;
  active = 0;
  start = 0;
  peer = '';
  badPeer = false;
  setPeer(raw: string): void {
    const id = raw.trim().toLowerCase();
    if (id && !validPeer(this.id, id)) { this.badPeer = true; return; }
    this.badPeer = false;
    this.peer = id;
    this.show(this.cells[this.active].n);
  }
  pair(a: Cell, b: Cell): { id: string; nft: number; pair: string } {
    return { id: a.id, nft: a.n, pair: a.id === b.id ? String(b.n) : b.id + '.' + b.n };
  }
  invalid = false;
  fromId(field: HTMLInputElement): void {
    const first = enteredSerial(field.value);
    if (first === null) { this.invalid = true; return; }
    field.value = String(first);
    this.show(first);
  }
  readonly limit = Number.MAX_SAFE_INTEGER - batchSize;

  shift(direction: -1 | 1): void {
    this.show(Math.max(0, this.start + direction * (this.peer ? 1 : batchSize)));
  }
  fit = true;
  loaded(cell: Cell, image: HTMLImageElement): void {
    if (!cell.src) { return; }
    cell.decoded = true;
    this.updateMatches();
    cell.focus = fitArtwork(cell.reading.file.type, image);
  }
  unavailable(cell: Cell): void {
    cell.decoded = false;
    this.updateMatches();
    cell.src = null;
    cell.status = 'unsupported';
    if (cell === this.anchor) { this.anchor = null; }
  }

  twin(cell: Cell): Cell | undefined {
    const file = cell.reading?.file;
    if (!cell.decoded || !file?.hash) { return; }
    return this.cells.find(candidate => candidate !== cell && candidate.decoded &&
      candidate.reading?.file?.hash === file.hash && candidate.reading.file.hex === file.hex);
  }

  get count(): number { return this.cells.filter(cell => cell.decoded).length; }
  get adjustable(): boolean { return this.cells.some(cell => !!cell.focus); }
  cells: Cell[] = [];
  private readonly tracker = inject(TrackerService);
  private readonly reader = inject(NftReader);
  private readonly cd = inject(ChangeDetectorRef);
  private current = new Subscription();

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  ngOnInit(): void {
    if (typeof window !== 'undefined') {
      fromEvent(window, 'online').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
        if (this.opened && !this.busy && this.failures) { this.retryFailed(); }
      });
    }
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      if (params.get('id') !== this.id) { return; }
      if (!params.has('gallery') && !params.has('peer')) {
        this.resetLocal();
        if (this.opened) {
          this.current.unsubscribe();
          this.opened = false;
          this.cells = [];
        }
        this.invalid = false;
        this.cd.markForCheck();
        return;
      }
      const first = serial(params.get('gallery'));
      const peer = params.get('peer');
      if (first === null || params.keys.some(key => !['id','gallery','peer'].includes(key) || params.getAll(key).length !== 1) ||
        (peer !== null && !validPeer(this.id, peer))) {
        this.current.unsubscribe();
        this.resetLocal();
        this.opened = false;
        this.cells = [];
        this.invalid = true;
        this.cd.markForCheck();
        return;
      }
      this.peer = peer ?? '';
      this.opened = true;
      this.show(first);
      this.cd.markForCheck();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => this.host.nativeElement.querySelector('.art-sheet')?.scrollIntoView({ block:'start' }));
      }
    });
  }

  ngOnDestroy(): void { this.resetLocal(); this.current.unsubscribe(); }

  toggle(): void {
    this.anchor = null;
    this.resetLocal();
    this.opened = !this.opened;
    this.peer = '';
    this.badPeer = false;
    if (this.opened) { this.show(0); }
    else {
      this.current.unsubscribe();
      this.cells = [];
      if (this.route.snapshot.queryParamMap.has('gallery') || this.route.snapshot.queryParamMap.has('peer')) {
        void this.router.navigate([], { relativeTo: this.route, queryParams: { id:this.id }, replaceUrl: true });
      }
    }
  }

  show(start: number): void {
    const ids = serials(start);
    if (!ids.length) { return; }
    this.invalid = false;
    const sameCollection = this.cells[0]?.id === this.id && (this.cells[1]?.id ?? this.id) === (this.peer || this.id);
    if (sameCollection && this.start === start) {
      if (!this.busy && this.failures) { this.retryFailed(); }
      return;
    }
    this.resetLocal();
    this.current.unsubscribe();
    this.anchor = null;
    this.active = 0;
    this.start = start;
    this.cells = (this.peer ? [start] : ids).map(n => ({
      id: this.id, n, contract: this.contract, minter: this.minter, status: 'pending',
    }));
    if (this.peer) {
      this.cells.push({ id: this.peer, n: start, contract: null, minter: null, status: 'pending' });
    }
    this.readCells(this.cells);
  }

  private readCells(cells: Cell[]): void {
    cells.forEach(cell => { cell.status = 'pending'; });
    this.cd.markForCheck();
    this.current = from(cells).pipe(mergeMap(cell => this.load(cell), 2)).subscribe(change => {
      Object.assign(change.cell, change.result);
      if (this.sparse) {
        this.active = Math.max(0, this.cells.findIndex(cell => cell.status !== 'missing'));
      }
      this.cd.markForCheck();
    });
  }

  get sparse(): boolean {
    return !this.peer && !this.busy && this.cells.filter(cell => cell.status !== 'missing').length <= 1;
  }
  get missingIds(): string {
    return this.cells.filter(cell => cell.status === 'missing').map(cell => '#' + cell.n).join(' · ');
  }

  get busy(): boolean { return this.cells.some(cell => cell.status === 'pending'); }

  get failures(): number {
    return this.cells.filter(cell => cell.status === 'retry').length;
  }

  retryFailed(): void {
    if (!this.busy && this.failures) { this.readCells(this.cells.filter(cell => cell.status === 'retry')); }
  }

  retry(cell: Cell): void {
    if (!this.busy && cell.status === 'retry') { this.readCells([cell]); }
  }

  move(event: KeyboardEvent, rail: HTMLElement, index: number): void {
    const columns = this.peer ? 2 : 3;
    const positions = {
      ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: this.cells.length - 1,
      ArrowDown: index + columns < this.cells.length ? index + columns : index,
      ArrowUp: index >= columns ? index - columns : index,
    };
    if (!Object.prototype.hasOwnProperty.call(positions, event.key) || event.altKey || event.ctrlKey || event.metaKey) { return; }
    event.preventDefault();
    this.active = Math.max(0, Math.min(this.cells.length - 1, positions[event.key]));
    rail.querySelectorAll<HTMLButtonElement>('.art-tile')[this.active]?.focus();
  }

  private load(cell: Cell): Observable<{ cell: Cell; result: Partial<Cell> }> {
    const source: Observable<{ collectionId: string; collectionScriptHash: string; minterScriptHash: string }> = cell.id === this.id
      ? of({ collectionId: this.id, collectionScriptHash: this.contract, minterScriptHash: this.minter })
      : this.tracker.getCollectionInfo(cell.id).pipe(timeout(12000));
    return source.pipe(
      switchMap(collection => {
        if (collection?.collectionId !== cell.id || !isHash(collection.collectionScriptHash)) {
          throw new Error('Collection cannot be checked');
        }
        cell.contract = collection.collectionScriptHash;
        cell.minter = collection.minterScriptHash;
        return this.tracker.getNftInfo(cell.id, cell.n);
      }),
      timeout(12000),
      map((item): Partial<Cell> => {
        if (!item) { return { status: 'missing' }; }
        if (item.collectionId !== cell.id || nftSerial(item.localId) !== String(cell.n) ||
          !isHash(item.mintTxid) || !isHash(item.commitTxid)) {
          return { status: 'conflict' };
        }
        const raw = item.metadata?.name;
        const name = typeof raw === 'string' ? raw.slice(0, 90).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';
        return { item, name, status: 'ready' };
      }),
      switchMap(result => {
        if (!result.item) { return of(result); }
        return this.reader.read(result.item, cell.contract, cell.minter).pipe(
          map((reading): Partial<Cell> => {
            if (!reading.tx) { return { ...result, status: 'retry' }; }
            if (!reading.checked || !reading.digest) { return { ...result, status: 'conflict' }; }
            const src = raster(reading).src;
            return { ...result, reading, src, status: src ? 'ready' : 'unsupported' };
          })
        );
      }),
      catchError(() => of<Partial<Cell>>({ status: 'retry' })),
      map(result => ({ cell, result }))
    );
  }
}
