import { JoinStripComponent } from './join-strip.component';
import { LocalProofComponent } from './local-proof.component';
import { ChangeDetectionStrategy, Component, ElementRef, inject } from '@angular/core';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import { CatService } from '@app/services/cat.service';
import { dimensions } from '@app/components/native-assets/bitmap';
import { avatarBlock, avatarMint, avatarOutput, avatarTx, prefixBytes, spendsBoth } from './chain-print';
import type { Transaction } from '@app/interfaces/electrs.interface';
import { catchError, map, Observable, TimeoutError, switchMap, of, timeout } from 'rxjs';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@app/shared/shared.module';

interface PrintSample {
  invalid: boolean;
  tx: Transaction | null;
  packet: string | null;
  label: string | null;
  digest: string | null;
  image: string | null;
  fileHash: string | null;
  expected: string | null;
  src: string | null;
}

class InvalidSample extends Error {}

@Component({
  selector: 'app-chain-print',
  standalone: true,
  imports: [CommonModule, SharedModule, LocalProofComponent, JoinStripComponent],
  templateUrl: './chain-print.component.html',
  styleUrls: ['./chain-print.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChainPrintComponent {
  private readonly node = inject(ElectrsApiService);
  private readonly cat = inject(CatService);
  readonly header = prefixBytes;
  readonly collection = '86b1e0ea11e7621c4ba9340b194f7e4f9ec79728c9f1ab4d77e9bbcc15cef77f_0';
  readonly namesake = '0dd8c2068fe9c0bbc537d75b6e2180bedb0b1dfce6bb006a3547af1c3138841f_0.0';
  readonly blockId = avatarBlock;
  readonly txid = avatarTx;

  private read(): Observable<PrintSample> {
    return this.node.getTransaction$(avatarTx).pipe(
      timeout(15000),
      switchMap(async tx => {
        const packet = avatarOutput(tx);
        const state = tx.vout?.[1]?.data;
        if (!packet || typeof state !== 'string' || !/^[a-f0-9]{112}$/i.test(state)) {
          throw new InvalidSample();
        }
        const [{ CAT721OpenMintInfo, MetadataSerializer }, runtime] = await Promise.all([
          import('@opcat-labs/cat-sdk'), this.cat.loadRuntime(),
        ]);
        const info = CAT721OpenMintInfo.deserializeState(state);
        const digest = runtime.sha256(packet);
        if (String(info.localId) !== '0' || CAT721OpenMintInfo.serializeState(info) !== state.toLowerCase() ||
            info.contentDataHash !== digest || digest !== '661ff993cddc2f822ec78e1d3456474074a0bebabe9b90741d747584352a1ff8') {
          throw new InvalidSample();
        }
        const content = MetadataSerializer.deserialize(packet);
        const image = content?.info?.contentBody;
        if (content?.type !== 'NFT' || content.info.delegate || content.info.contentEncoding ||
            MetadataSerializer.decodeContentType(content.info.contentType) !== 'image/jpeg' ||
            image !== packet.slice(48)) {
          throw new InvalidSample();
        }
        const size = dimensions('image/jpeg', image);
        if (size?.width !== 200 || size.height !== 200) { throw new InvalidSample(); }
        const decode = (hex: string): string => hex.replace(/../g, pair => String.fromCharCode(parseInt(pair, 16)));
        const label = decode(packet.slice(2, 8)) + ' · ' + decode(packet.slice(20, 40));
        const binary = decode(image);
        return {
          invalid: false, label, tx, packet, digest, image, fileHash: runtime.sha256(image),
          expected: info.contentDataHash, src: 'data:image/jpeg;base64,' + btoa(binary),
        };
      }),
      catchError(e => of({
        invalid: e instanceof InvalidSample, tx: null, packet: null, label: null,
        digest: null, image: null, fileHash: null, expected: null, src: null,
      }))
    );
  }
  source$ = this.read();
  retry(): void { this.source$ = this.read(); }
  readonly mintTx = avatarMint;
  private readMint(): Observable<{ tx: Transaction | null; delayed: boolean }> {
    return this.node.getTransaction$(avatarMint).pipe(
      timeout(15000),
      map(tx => ({ tx, delayed: false })),
      catchError(error => of({ tx: null, delayed: error instanceof TimeoutError }))
    );
  }
  spending$ = this.readMint();
  retryMint(): void { this.spending$ = this.readMint(); }
  readonly matches = spendsBoth;
  selected = 0;
  tracing = false;
  jpeg = false;
  head(packet: string): string {
    const start = this.jpeg ? 48 : 0;
    return packet.slice(start, start + 24).match(/../g).join(' ');
  }
  trial = '';
  toggleCopy(packet: string): void {
    this.trial = this.trial ? '' : this.cat.runtime.sha256(packet.slice(0, 48) + 'fe' + packet.slice(50));
  }
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  opened = false;
  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      if (params.get('view') === 'print' && !this.opened) {
        this.opened = true;
        if (typeof requestAnimationFrame === 'undefined') { return; }
        requestAnimationFrame(() => this.host.nativeElement.querySelector('.chain-print')?.scrollIntoView({
          behavior: 'instant', block: 'start'
        }));
      }
    });
  }
  toggle(): void {
    this.selected = 0;
    this.tracing = false;
    this.jpeg = false;
    this.trial = '';
    this.opened = !this.opened;
    if (!this.opened && this.route.snapshot.queryParamMap.get('view') === 'print') {
      void this.router.navigate([], {
        relativeTo: this.route, queryParams: { view: null }, queryParamsHandling: 'merge',
        preserveFragment: true, replaceUrl: true,
      });
    }
  }

  escape(event: Event): void {
    if (!this.opened) { return; }
    event.stopPropagation();
    this.toggle();
    this.host.nativeElement.querySelector<HTMLButtonElement>('.print-trigger')?.focus();
  }
}
