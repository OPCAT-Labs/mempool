import { Injectable, inject } from '@angular/core';
import { readTrait } from './packet-difference';
import { dimensions, Bitmap } from './bitmap';
import { CatService } from '@app/services/cat.service';
import { ElectrsApiService } from '@app/services/electrs-api.service';
import type { NftInfo } from '@app/services/tracker.service';
import type { Transaction } from '@app/interfaces/electrs.interface';
import { catchError, Observable, of, switchMap, timeout } from 'rxjs';

export interface Reading {
  tx: Transaction | null;
  out?: number;
  minterInput?: number;
  refs?: number[];
  packet?: string;
  embeddedName?: string;
  trait?: ReturnType<typeof readTrait>;
  checked?: number;
  digest?: string;
  problem?: 'id' | 'content';
  file?: { type: string; hex: string; hash: string; size: Bitmap | null };
}

@Injectable({ providedIn: 'root' })
export class NftReader {
  private readonly node = inject(ElectrsApiService);
  private readonly cat = inject(CatService);

  private findMinter(tx: Transaction, minter: string, contract: string): number {
    const sdk = this.cat.runtime;
    if (
      !sdk ||
      !/^[a-f0-9]{64}$/i.test(minter) ||
      minter.toLowerCase() === contract?.toLowerCase()
    ) {
      return -1;
    }
    let found = -1;
    for (const [i, input] of tx.vin.entries()) {
      const script = input?.prevout?.scriptpubkey;
      if (!script || !/^(?:[0-9a-f]{2})+$/i.test(script)) {
        return -1;
      }
      if (sdk.sha256(script) === minter.toLowerCase()) {
        if (
          found >= 0 ||
          input.is_coinbase ||
          input.txid?.toLowerCase() === tx.txid.toLowerCase() ||
          !/^[a-f0-9]{64}$/i.test(input.txid) ||
          !Number.isSafeInteger(input.vout) ||
          input.vout < 0
        ) {
          return -1;
        }
        found = i;
      }
    }
    return found;
  }

  private output(tx: Transaction, contract: string, localId: string): number {
    const sdk = this.cat.runtime;
    if (!sdk || !/^[0-9a-f]{64}$/i.test(contract)) {
      return -1;
    }
    const hits: number[] = [];
    for (const [i, v] of tx.vout.entries()) {
      try {
        if (!v?.scriptpubkey || !/^(?:[a-f0-9]{2})+$/i.test(v.scriptpubkey)) {
          return -1;
        }
        if (sdk.sha256(v.scriptpubkey) !== contract.toLowerCase()) {
          continue;
        }
        if (!Number.isSafeInteger(v.value) || v.value < 0) {
          return -1;
        }
        const state = sdk.CAT721.deserializeState(v.data);
        if (sdk.CAT721.serializeState(state) !== v.data.toLowerCase()) {
          return -1;
        }
        if (String(state.localId) === String(localId)) {
          hits.push(i);
        }
      } catch {
        return -1;
      }
    }
    return hits.length === 1 ? hits[0] : -1;
  }

  read(item: NftInfo, contract: string, minter: string): Observable<Reading> {
    return this.node.getTransaction$(item.mintTxid).pipe(
      timeout(15000),
      switchMap(async (tx): Promise<Reading> => {
        if (
          tx?.txid?.toLowerCase() !== item.mintTxid.toLowerCase() ||
          !Array.isArray(tx.vin) ||
          !Array.isArray(tx.vout)
        ) {
          throw new Error('Missing mint');
        }
        const refs = [0, 1].map((vout) => {
          const inputs = tx.vin
            .map((v, i) =>
              v?.txid?.toLowerCase() === item.commitTxid.toLowerCase() &&
              v.vout === vout &&
              v.prevout &&
              !v.is_coinbase
                ? i
                : -1
            )
            .filter((i) => i >= 0);
          return inputs.length === 1 ? inputs[0] : -1;
        });
        const pair = refs.every((i) => i >= 0) && item.mintTxid.toLowerCase() !== item.commitTxid.toLowerCase();
        const out = this.output(tx, contract, item.localId);
        const base = { tx, out, minterInput: this.findMinter(tx, minter, contract), refs: pair ? refs : null };
        if (!pair || out < 0) {
          return base;
        }
        const { CAT721OpenMintInfo, MetadataSerializer } = await import('@opcat-labs/cat-sdk');
        const packet = tx.vin[refs[0]].prevout.data;
        const state = tx.vin[refs[1]].prevout.data;
        try {
          if (
            !packet ||
            packet.length > 2097152 ||
            !/^(?:[0-9a-f]{2})+$/i.test(packet) ||
            !state ||
            state.length > 512 ||
            !/^(?:[0-9a-f]{2})+$/i.test(state)
          ) {
            return base;
          }
          const info = CAT721OpenMintInfo.deserializeState(state);
          const digest = this.cat.runtime.sha256(packet);
          if (CAT721OpenMintInfo.serializeState(info) !== state.toLowerCase()) {
            return base;
          }
          if (String(info.localId) !== String(item.localId)) {
            return { ...base, problem: 'id' };
          }
          if (info.contentDataHash !== digest) {
            return { ...base, problem: 'content' };
          }
          const matched = { ...base, packet, digest, checked: Date.now() };
          try {
            const data = MetadataSerializer.deserialize(packet.toLowerCase());
            if (data?.type !== 'NFT' || data.info.contentEncoding || data.info.delegate) {
              return matched;
            }
            const hex = data.info.contentBody;
            const type = MetadataSerializer.decodeContentType(data.info.contentType);
            if (
              !hex ||
              hex.length > packet.length ||
              !/^(?:[a-f0-9]{2})+$/i.test(hex) ||
              !/^[a-z0-9.+-]{1,32}\/[a-z0-9.+-]{1,64}$/i.test(type)
            ) {
              return matched;
            }
            return {
              ...matched,
              embeddedName: typeof data.info.metadata?.name === 'string' && /^[^\p{Cc}\u202a-\u202e\u2066-\u2069]{1,80}$/u.test(data.info.metadata.name)
                ? data.info.metadata.name : undefined,
              trait: readTrait(packet, data.info.metadata?.attributes),
              file: { type, hex, size: dimensions(type, hex), hash: this.cat.runtime.sha256(hex) },
            };
          } catch {
            return matched;
          }
        } catch {
          return base;
        }
      }),
      catchError(() => of({ tx: null }))
    );
  }
}
