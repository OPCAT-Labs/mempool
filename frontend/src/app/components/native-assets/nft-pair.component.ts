import { ChangeDetectionStrategy, Component, Input, inject, ElementRef, OnChanges } from '@angular/core';
import { PacketPairComponent } from './packet-pair.component';
import { fitArtwork } from './fit-artwork';
import { ActivatedRoute } from '@angular/router';
import { NftReader, Reading } from './nft-reader';
import { catchError, map, Observable, of, switchMap, timeout } from 'rxjs';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@app/shared/shared.module';
import { TrackerService, NftInfo } from '@app/services/tracker.service';

type Artwork = Reading & { src?: string; failed?: boolean; loaded?: boolean; focus?: string };

export function raster(data: Reading): Artwork {
  const file = data?.file;
  if (!file?.size || typeof btoa !== 'function') { return data; }
  let bytes = '';
  for (let i = 0; i < file.hex.length; i += 2) {
    bytes += String.fromCharCode(parseInt(file.hex.slice(i, i + 2), 16));
  }
  return { ...data, src: 'data:' + file.type + ';base64,' + btoa(bytes) };
}

@Component({
  selector: 'app-nft-pair',
  standalone: true,
  imports: [CommonModule, SharedModule, PacketPairComponent],
  templateUrl: './nft-pair.component.html',
  styleUrls: ['./nft-pair.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NftPairComponent implements OnChanges {
  @Input({required:true}) item: NftInfo;
  @Input({required:true}) contract: string;
  @Input() minter: string;
  expanded = false;
  private readonly reader = inject(NftReader);
  left$: Observable<Artwork>;
  private readonly tracker = inject(TrackerService);
  right$: Observable<{item?: NftInfo; data?: Artwork; error?: boolean}>;

  private readonly route = inject(ActivatedRoute);
  private readonly host = inject(ElementRef<HTMLElement>);
  secondId = '';

  ngOnChanges(): void {
    this.expanded = this.alternate = this.invalid = false;
    this.left$ = this.right$ = null;
    this.other = '';
    this.secondId = String(+this.item.localId < Number.MAX_SAFE_INTEGER ? +this.item.localId + 1 : +this.item.localId - 1);
    const params = this.route.snapshot.queryParamMap;
    if (params.get('id') !== this.item.collectionId || params.get('nft') !== String(this.item.localId) || !params.has('pair')) { return; }
    const ids = params.get('pair').split('.');
    this.toggle();
    if (ids.length > 2 || params.getAll('pair').length !== 1) { this.invalid = true; return; }
    this.alternate = ids.length === 2;
    if (this.alternate) { this.other = ids[0]; }
    this.secondId = ids[ids.length-1];
    this.lookup(this.secondId);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => this.host.nativeElement.scrollIntoView({block:'start'}));
    }
  }

  alternate = false;
  other = '';
  invalid = false;
  split = false;
  position = 50;
  focused = false;
  loaded(data: Artwork, image: HTMLImageElement): void {
    data.loaded = true;
    data.focus = fitArtwork(data.file.type, image);
  }

  label(nft: NftInfo): string {
    const name = nft.metadata?.name;
    return typeof name === 'string' ? name.slice(0, 100).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';
  }

  adjacent(step: number): string | null {
    if (!/^(0|[1-9]\d{0,15})$/.test(this.secondId) || !Number.isSafeInteger(+this.secondId)) { return null; }
    let id = +this.secondId + step;
    if ((!this.alternate || this.other.trim().toLowerCase() === this.item.collectionId) && String(id) === String(this.item.localId)) { id += step; }
    return id >= 0 && Number.isSafeInteger(id) ? String(id) : null;
  }

  lookup(text: string): void {
    this.split = false;
    this.right$ = null;
    const id = this.alternate ? this.other.trim().toLowerCase() : this.item.collectionId;
    this.invalid = !/^[a-f0-9]{64}_(0|[1-9]\d{0,8})$/.test(id) || !/^(0|[1-9]\d{0,15})$/.test(text) || !Number.isSafeInteger(+text) ||
      (id === this.item.collectionId && text === String(this.item.localId));
    if (this.invalid) { return; }
    this.right$ = this.tracker.getNftInfo(id, +text).pipe(
      timeout(12000),
      switchMap(item => {
        if (!item) { return of({item:null}); }
        if (item.collectionId !== id || String(item.localId) !== text ||
            !/^[a-f0-9]{64}$/i.test(item.commitTxid) || !/^[a-f0-9]{64}$/i.test(item.mintTxid)) {
          throw new Error('Unexpected NFT');
        }
        const scripts = id === this.item.collectionId
          ? of({ collectionId:id, collectionScriptHash:this.contract, minterScriptHash:this.minter })
          : this.tracker.getCollectionInfo(id).pipe(timeout(12000));
        return scripts.pipe(switchMap(collection => {
          if (collection?.collectionId !== id || !/^[a-f0-9]{64}$/i.test(collection.collectionScriptHash)) {
            throw new Error('Wrong collection');
          }
          return this.reader.read(item, collection.collectionScriptHash, collection.minterScriptHash);
        }), map(data => ({item, data:raster(data)})));
      }),
      catchError(() => of({error:true}))
    );
  }

  retry(first: boolean): void {
    if (first) {
      this.left$ = this.reader.read(this.item, this.contract, this.minter).pipe(map(raster));
    } else {
      this.lookup(this.secondId);
    }
  }

  toggle(): void {
    this.split = this.focused = false;
    this.right$ = null;
    this.invalid = false;
    this.expanded = !this.expanded;
    this.left$ = this.expanded ? this.reader.read(this.item, this.contract, this.minter).pipe(map(raster)) : null;
  }
}
