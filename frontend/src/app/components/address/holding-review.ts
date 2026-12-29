import type { AssetHolding } from '../native-assets/catalog-page';

export type HoldingOrder = 'index' | 'largest' | 'smallest' | 'name';
export type HoldingScope = 'all' | 'positive' | 'zero' | 'similar';

const normalize = (label: string): string => label.normalize('NFKC').trim().toLowerCase();

// Check the full snapshot, even if the other entry is hidden by a search or
// appears on another page. Empty names and symbols are not evidence of a match.
export function similarHoldings(items: AssetHolding[]): Set<string> {
  const matches = new Set<string>();
  for (const field of ['name', 'symbol']) {
    const first = new Map<string, string>();
    for (const item of items) {
      const key = normalize(item[field]);
      if (!key) { continue; }
      if (first.has(key)) {
        matches.add(first.get(key));
        matches.add(item.id);
      } else {
        first.set(key, item.id);
      }
    }
  }
  return matches;
}

// Decimal precision can differ even for a matching symbol. Compare numerical
// quantities in display units only. They do not represent fiat values.
export function compareQuantity(a: AssetHolding, b: AssetHolding): number {
  if (a.raw === '0' || b.raw === '0') { return Number(b.raw === '0') - Number(a.raw === '0'); }
  const scale = (a.raw.length - a.decimals) - (b.raw.length - b.decimals);
  if (scale) { return scale; }
  const width = Math.max(a.raw.length, b.raw.length);
  const left = a.raw.padEnd(width, '0');
  const right = b.raw.padEnd(width, '0');
  return left < right ? -1 : left > right ? 1 : 0;
}

export function reviewHoldings<T extends AssetHolding>(
  rows: T[], scope: HoldingScope, order: HoldingOrder, similar: Set<string>
): T[] {
  let result = rows;
  if (scope === 'similar') { result = rows.filter(item => similar.has(item.id)); }
  if (scope === 'positive') { result = rows.filter(item => item.raw !== '0'); }
  if (scope === 'zero') { result = rows.filter(item => item.raw === '0'); }
  if (order === 'name') {
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    return [...result].sort((a, b) => {
      const left = a.name || a.symbol;
      const right = b.name || b.symbol;
      if (!left || !right) { return Number(!left) - Number(!right); }
      return collator.compare(left, right);
    });
  }
  if (order === 'largest') { return [...result].sort((a, b) => compareQuantity(b, a)); }
  if (order === 'smallest') { return [...result].sort(compareQuantity); }
  return result;
}

export function collectibleCount(items: AssetHolding[]): string {
  return items.reduce((total, row) => total + BigInt(row.raw), BigInt(0)).toLocaleString('en-US');
}
