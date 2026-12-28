import { Observable, catchError, defaultIfEmpty, defer, finalize, map, of, shareReplay, take, tap, timeout } from 'rxjs';
import type { TokenInfo } from './tracker.service';

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}

function isTokenId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}_(0|[1-9]\d{0,9})$/i.test(value) &&
    Number(value.slice(65)) <= 0xffffffff;
}

export function isTokenKey(input: unknown): input is string {
  return isHash(input) || isTokenId(input);
}

function verifiedToken(key: string, info: TokenInfo): TokenInfo | null {
  if (!isTokenId(info?.tokenId) || !isHash(info.tokenScriptHash) ||
      !Number.isInteger(info.decimals) || info.decimals < 0 || info.decimals > 255 ||
      typeof info.name !== 'string' || typeof info.symbol !== 'string' ||
      (!info.name.trim() && !info.symbol.trim())) {
    return null;
  }
  const tokenId = info.tokenId.toLowerCase();
  const tokenScriptHash = info.tokenScriptHash.toLowerCase();
  if (key !== tokenId && key !== tokenScriptHash) { return null; }
  const minter = isHash(info.minterScriptHash) ? info.minterScriptHash.toLowerCase() : '';
  return { ...info, tokenId, tokenScriptHash, minterScriptHash: minter === tokenScriptHash ? '' : minter };
}

export class CatTokenCache {
  private readonly tokens = new Map<string, TokenInfo>();
  private readonly pending = new Map<string, Observable<TokenInfo | null>>();

  read(network: string, key: string, lookup: (key: string) => Observable<TokenInfo>): Observable<TokenInfo | null> {
    if (!isTokenKey(key)) { return of(null); }
    const normalized = key.toLowerCase();
    // Cache only the identifier that the request actually verified.
    const id = network + ':' + normalized;
    return defer(() => {
      const cached = this.tokens.get(id);
      if (cached) { return of(cached); }
      const active = this.pending.get(id);
      if (active) { return active; }

      const request: Observable<TokenInfo | null> = defer(() => lookup(normalized)).pipe(
        timeout(12000), take(1),
        map(info => verifiedToken(normalized, info)),
        defaultIfEmpty(null),
        catchError(() => of(null)),
        tap(info => {
          // A subscriber can synchronously retry on a null result.
          this.pending.delete(id);
          if (info) {
            this.tokens.set(id, info);
            if (this.tokens.size > 128) { this.tokens.delete(this.tokens.keys().next().value); }
          }
        }),
        finalize(() => {
          if (this.pending.get(id) === request) { this.pending.delete(id); }
        }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
      this.pending.set(id, request);
      return request;
    });
  }
}
