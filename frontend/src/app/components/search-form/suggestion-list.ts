export interface SearchPool {
  name: string;
  slug: string;
}

// Expand only the IDs needed to distinguish tokens. A warning from an
// unrelated source (addresses or pools) should not change the row height.
export function sharedTokenLabels(tokens: { name: string; symbol: string; tokenId: string }[]): Set<string> {
  const seen = new Map<string, string>();
  const shared = new Set<string>();
  for (const token of tokens) {
    for (const value of [token.name, token.symbol]) {
      const label = value.trim().toLowerCase();
      if (!label) { continue; }
      const previous = seen.get(label);
      if (previous && previous !== token.tokenId) {
        shared.add(previous);
        shared.add(token.tokenId);
      }
      seen.set(label, token.tokenId);
    }
  }
  return shared;
}

export function poolIndex(rows: unknown): SearchPool[] {
  if (!Array.isArray(rows) || rows.some(row => typeof row?.name !== 'string' || !row.name.trim() ||
    typeof row.slug !== 'string' || !/^[a-z0-9_-]+$/i.test(row.slug))) {
    throw new Error('Invalid pool directory');
  }
  return rows.map(({ name, slug }) => ({ name: name.trim(), slug }));
}

// Some pool aliases have distinct internal IDs but open the same detail route.
// Match aliases before de-duplicating so both names remain searchable.
export function matchingPools(pools: SearchPool[], query: string, includeSlug: boolean): SearchPool[] {
  const rank = (pool: SearchPool): number => {
    const values = [pool.name.toLowerCase()];
    if (includeSlug) { values.push(pool.slug.toLowerCase()); }
    if (values.includes(query)) { return 0; }
    return values.some(value => value.startsWith(query)) ? 1 : 2;
  };
  const hits = pools.filter(pool => pool.name.toLowerCase().includes(query) ||
    (includeSlug && pool.slug.toLowerCase().includes(query)))
    .sort((a, b) => rank(a) - rank(b) || a.slug.localeCompare(b.slug));
  const unique = new Map<string, SearchPool>();
  for (const pool of hits) {
    if (!unique.has(pool.slug)) { unique.set(pool.slug, pool); }
    if (unique.size === 8) { break; }
  }
  return [...unique.values()];
}

export function prefixAddresses(rows: unknown, prefix: string, valid: (address: string) => boolean): string[] {
  if (!Array.isArray(rows)) { throw new Error('Invalid address index'); }
  const found = new Set<string>();
  for (const address of rows) {
    if (typeof address !== 'string' || !valid(address)) { throw new Error('Unexpected address'); }
    const bech32 = /^(bc|tb)1/i.test(address);
    const id = bech32 ? address.toLowerCase() : address;
    if (!id.startsWith(bech32 ? prefix.toLowerCase() : prefix)) { throw new Error('Unexpected prefix'); }
    found.add(id);
  }
  return [...found];
}
