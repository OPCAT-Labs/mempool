import type { CollectionBalancesData, CollectionInfo, TokenBalancesData, TokenInfo } from '@app/services/tracker.service';

// Contract IDs are outpoints, even when several assets share a ticker or name.
export function isAssetId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}_(0|[1-9]\d{0,9})$/i.test(value) &&
    Number(value.slice(65)) <= 0xffffffff;
}

export function catalogId(row: unknown, collections: boolean): string | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) { return null; }
  const key = collections ? 'collectionId' : 'tokenId';
  if ((collections ? 'tokenId' : 'collectionId') in row || !(key in row)) { return null; }
  const id = row[key];
  return isAssetId(id) ? id.toLowerCase() : null;
}

export class InvalidCatalogPage extends Error {}

// Only an explicit null from a successful lookup permits trying the other
// index. An ID and a locking script are distinct keys for the same record.
export function catalogAsset<T extends TokenInfo | CollectionInfo>(
  row: T | null, requested: string, collections: boolean
): T | null {
  const key = requested.toLowerCase();
  const byId = isAssetId(key);
  if (!byId && !/^[a-f0-9]{64}$/.test(key)) {
    throw new InvalidCatalogPage('Invalid asset lookup');
  }
  if (row === null) { return null; }
  const id = catalogId(row, collections);
  if (!id || (collections ? 'tokenScriptHash' : 'collectionScriptHash') in row ||
      ('protocol' in row && row.protocol !== (collections ? 'CAT721' : 'CAT20'))) {
    throw new InvalidCatalogPage('Unexpected asset type');
  }
  const script = 'tokenId' in row ? row.tokenScriptHash : row.collectionScriptHash;
  if (script !== undefined && script !== null && (typeof script !== 'string' || !/^[a-f0-9]{64}$/i.test(script))) {
    throw new InvalidCatalogPage('Invalid asset contract');
  }
  if (key !== (byId ? id : script?.toLowerCase())) {
    throw new InvalidCatalogPage('Unexpected asset identity');
  }
  return {
    ...row, [collections ? 'collectionId' : 'tokenId']: id,
    ...(script && { [collections ? 'collectionScriptHash' : 'tokenScriptHash']: script.toLowerCase() }),
  };
}

interface SearchPage {
  code: number;
  data: { tokens: TokenInfo[]; total?: number; trackerBlockHeight?: number };
}

// A partial or duplicated search page could turn an ambiguous ticker into
// a single automatic destination. Reject that source instead of skipping rows.
export function catalogSuggestions(response: SearchPage, offset = 0, limit?: number): TokenInfo[] {
  if (response?.code !== 0 || !Array.isArray(response.data?.tokens)) {
    throw new InvalidCatalogPage('Unavailable token search');
  }
  const { tokens, total, trackerBlockHeight: height } = response.data;
  if (height !== undefined && (!Number.isSafeInteger(height) || height < 0 || height >= 0x7fffffff)) {
    throw new InvalidCatalogPage('Invalid token search index');
  }
  if (limit !== undefined && tokens.length > limit) {
    throw new InvalidCatalogPage('Unexpected token search size');
  }
  if (total !== undefined) {
    if (!Number.isSafeInteger(total) || total < 0) {
      throw new InvalidCatalogPage('Invalid token search count');
    }
    const available = Math.max(0, total - offset);
    // Without a requested limit the server may choose a smaller default page.
    if (tokens.length > available || (limit !== undefined && tokens.length !== Math.min(available, limit))) {
      throw new InvalidCatalogPage('Incomplete token search page');
    }
  }
  const ids = new Set<string>();
  const contracts = new Set<string>();
  return tokens.map(token => {
    const id = catalogId(token, false);
    if (!id || ids.has(id) || 'collectionScriptHash' in token ||
        ('protocol' in token && token.protocol !== 'CAT20') ||
        typeof token.name !== 'string' || typeof token.symbol !== 'string' ||
        !(token.name.trim() || token.symbol.trim()) ||
        !Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 255) {
      throw new InvalidCatalogPage('Invalid token search result');
    }
    // Older testnet records have no deployment transaction. Only explicit
    // hashes may be used as contract and transaction links.
    for (const hash of [token.tokenScriptHash, token.minterScriptHash, token.adminScriptHash,
      token.genesisTxid, token.deployTxid]) {
      if (hash !== undefined && hash !== null && (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash))) {
        throw new InvalidCatalogPage('Invalid token search link');
      }
    }
    const contract = token.tokenScriptHash?.toLowerCase();
    if (contract && contracts.has(contract)) {
      throw new InvalidCatalogPage('Repeated token contract');
    }
    if (contract) { contracts.add(contract); }
    ids.add(id);
    return { ...token, tokenId: id };
  });
}

export function checkCatalogPage(data: { total: number; list?: unknown[] }, collections: boolean, offset: number, limit: number): void {
  if (!Number.isSafeInteger(data?.total) || data.total < 0) {
    throw new InvalidCatalogPage('Invalid catalogue count');
  }
  // Count-only requests do not require the indexer to return a list.
  if (!limit) { return; }
  const expected = Math.max(0, Math.min(limit, data.total - offset));
  if (!Array.isArray(data.list) || data.list.length !== expected) {
    throw new InvalidCatalogPage('Incomplete catalogue page');
  }
  const seen = new Set<string>();
  for (const row of data.list) {
    const id = catalogId(row, collections);
    if (!id || seen.has(id)) { throw new InvalidCatalogPage('Invalid or duplicate asset ID'); }
    if (typeof row !== 'object' || !row ||
        (collections ? 'tokenScriptHash' : 'collectionScriptHash') in row ||
        ('protocol' in row && row.protocol !== (collections ? 'CAT721' : 'CAT20'))) {
      throw new InvalidCatalogPage('Conflicting asset protocol');
    }
    seen.add(id);
  }
}

export interface AssetHolding {
  id: string;
  hash: string;
  name: string;
  symbol: string;
  raw: string;
  decimals: number;
}

// Balances come as a single snapshot. A skipped row would make that snapshot
// look complete and could turn a malformed response into an empty portfolio.
export function catalogHoldings(snapshot: TokenBalancesData | CollectionBalancesData, collections: boolean): AssetHolding[] {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
      !Number.isSafeInteger(snapshot.trackerBlockHeight) || snapshot.trackerBlockHeight < 0 ||
      snapshot.trackerBlockHeight >= 0x7fffffff ||
      (collections ? 'balances' in snapshot : 'collections' in snapshot)) {
    throw new InvalidCatalogPage('Invalid holdings index');
  }
  const rows = 'collections' in snapshot ? snapshot.collections : snapshot.balances;
  if (!Array.isArray(rows)) { throw new InvalidCatalogPage('Missing holdings'); }

  const ids = new Set<string>();
  const contracts = new Set<string>();
  return rows.map(row => {
    const id = catalogId(row, collections);
    if (!id || ids.has(id) || typeof row.confirmed !== 'string' || !/^(0|[1-9]\d*)$/.test(row.confirmed) ||
        typeof row.name !== 'string' || typeof row.symbol !== 'string') {
      throw new InvalidCatalogPage('Invalid asset balance');
    }
    const script = 'collectionScriptHash' in row ? row.collectionScriptHash : row.tokenScriptHash;
    if (typeof script !== 'string' || !/^[a-f0-9]{64}$/i.test(script) ||
        (collections ? 'tokenScriptHash' in row : 'collectionScriptHash' in row)) {
      throw new InvalidCatalogPage('Invalid asset contract');
    }
    const hash = script.toLowerCase();
    // Never coerce a missing precision or a boolean into zero decimal places.
    const decimals = collections ? 0 : ('decimals' in row ? row.decimals : NaN);
    if (contracts.has(hash) || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
      throw new InvalidCatalogPage('Invalid asset metadata');
    }
    ids.add(id);
    contracts.add(hash);
    return { id, hash, name: row.name.trim(), symbol: row.symbol.trim(), raw: row.confirmed, decimals };
  });
}
