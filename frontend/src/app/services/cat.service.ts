import { Injectable } from '@angular/core';
import { Observable, of, concat, defer, from, last, mergeMap, timeout } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { StateService } from './state.service';
import { CatTokenCache, isTokenKey } from './cat-token-cache';
import { TrackerService, TokenInfo, TokenUtxoState } from './tracker.service';
import { Transaction, Vout } from '../interfaces/electrs.interface';

export type TokenLabelProgress = 'pending' | 'updated' | 'complete' | 'failed';

interface TokenOutput {
  output: Vout;
  state: TokenUtxoState;
  // Present only for new outputs. Inputs already identify their own script.
  inputs?: Set<string>;
}

type CatRuntime = typeof import('./cat-runtime');

@Injectable({
  providedIn: 'root'
})
export class CatService {

  constructor(
    private tracker: TrackerService,
    private state: StateService
  ) { }

  private loading: Promise<CatRuntime>;
  runtime: CatRuntime;

  loadRuntime(): Promise<CatRuntime> {
    // Reuse a single import for all transactions in a batch. A failed chunk
    // request must not prevent the next navigation from trying again.
    return this.loading ??= import('./cat-runtime').then(runtime => {
      this.runtime = runtime;
      return runtime;
    }).catch(error => {
      this.loading = undefined;
      throw error;
    });
  }

  private readonly tokens = new CatTokenCache();

  isTokenIdOrScriptHash(input: string): boolean {
    return isTokenKey(input);
  }

  getCat20TokenInfo(key: string): Observable<TokenInfo | null> {
    return defer(() => this.tokens.read(this.state.network, key, id => this.tracker.getTokenInfo(id)));
  }

  decodeScriptTags(
    lockingScript: string
  ): string[] {
    try {
      const result = this.runtime.ContractHeaderSerializer.deserialize(lockingScript);
      if (result && typeof result === 'object' && result.header && Array.isArray(result.header.tags)) {
        return result.header.tags;
      }
    } catch (e) {
      // Failed to deserialize contract header, return empty tags
    }
    return [];
  }

  detectAOutputIsCat20(vout: Vout): boolean {
    try {
      const tags = this.decodeScriptTags(vout.scriptpubkey);
      if (!tags.includes(this.runtime.CatTags.CAT20_TAG)) {
        return false;
      }
      this.runtime.CAT20.deserializeState(vout.data);
      return true;
    } catch (e) {
      return false;
    }
  }

  detectAOutputIsCat721(vout: Vout): boolean {
    try {
      const tags = this.decodeScriptTags(vout.scriptpubkey);
      if (!tags.includes(this.runtime.CatTags.CAT721_TAG)) {
        return false;
      }
      this.runtime.CAT721.deserializeState(vout.data);
    } catch (e) {
      return false;
    }
    return false;
  }

  detectAOutputIsAddress(vout: Vout): boolean {
    try {
      this.runtime.Script.fromHex(vout.scriptpubkey).toAddress();
      return true;
    } catch (e) {
      return false;
    }
  }

  // Existing detail and block callers still receive one fully processed row.
  addCatInfoToTx(tx: Transaction): Observable<Transaction> {
    return this.labelTransactions([tx]).pipe(last(), map(() => tx));
  }

  // Keep the source objects intact. Only the CAT fields are added, so a late
  // response cannot replace a confirmation, first-seen time or another page.
  labelTransactions(rows: Transaction[]): Observable<TokenLabelProgress> {
    return defer(() => this.loadRuntime()).pipe(
      timeout(12000),
      switchMap(() => this.readLabels(rows)),
      catchError(() => of<TokenLabelProgress>('failed')),
    );
  }

  private readLabels(rows: Transaction[]): Observable<TokenLabelProgress> {
    const outputs = new Map<string, TokenOutput[]>();
    const scripts = new Map<string, string>();
    const tagged = new Map<string, boolean>();
    const hashOf = (script: string): string => {
      if (!scripts.has(script)) { scripts.set(script, this.runtime.sha256(script)); }
      return scripts.get(script);
    };

    const inspect = (output: Vout, inputs?: Set<string>): void => {
      if (!output?.data || !output.scriptpubkey || output.catInfo?.tokenInfo?.info) { return; }
      const script = output.scriptpubkey;
      if (!tagged.has(script)) {
        tagged.set(script, this.decodeScriptTags(script).includes(this.runtime.CatTags.CAT20_TAG));
      }
      if (!tagged.get(script)) { return; }

      // A script may also carry malformed or unrelated state. Validate each
      // output individually before attaching any token amount to it.
      let state: TokenUtxoState;
      try {
        const parsed = this.runtime.CAT20.deserializeState(output.data);
        state = { amount: parsed.amount.toString(), address: parsed.ownerAddr };
      } catch {
        return;
      }
      const hash = hashOf(script);
      if (!outputs.has(hash)) { outputs.set(hash, []); }
      outputs.get(hash).push({ output, state, inputs });
    };

    for (const row of rows) {
      const inputs = new Set<string>();
      for (const input of row.vin) {
        if (!input.prevout?.scriptpubkey) { continue; }
        inputs.add(hashOf(input.prevout.scriptpubkey));
        inspect(input.prevout);
      }
      for (const output of row.vout) { inspect(output, inputs); }
    }
    if (!outputs.size) { return of('complete'); }

    let failed = false;
    const requests = from(outputs).pipe(
      mergeMap(([hash, matches]) => this.getCat20TokenInfo(hash).pipe(
        map((info): TokenLabelProgress => {
          if (!info) {
            failed = true;
            return 'pending';
          }
          for (const { output, state, inputs } of matches) {
            if (inputs && !inputs.has(hash) && !inputs.has(info.minterScriptHash)) { continue; }
            output.catInfo = { type: 'cat20', tokenInfo: { info, cat20State: state } };
          }
          return 'updated';
        }),
      ), 6),
    );
    return concat(of<TokenLabelProgress>('pending'), requests,
      defer(() => of<TokenLabelProgress>(failed ? 'failed' : 'complete')));
  }
}
