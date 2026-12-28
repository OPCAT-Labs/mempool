// A copied height can include a leading # or locale grouping. Do not let
// Number() turn an empty string, a decimal, hex or exponent into a height.
export function parseHeight(raw: string): number | null {
  const value = raw.trim().replace(/[０-９]/g, ch => String(ch.charCodeAt(0) - 0xff10))
    .replace(/^([＃#])\s*/, '').replace(/，/g, ',');
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(value)) { return null; }
  const height = Number(value.replace(/,/g, ''));
  return Number.isSafeInteger(height) ? height : null;
}

export function heightPage(height: number, total: number, pageSize: number): number {
  return 1 + Math.floor((total - 1 - height) / pageSize);
}

// Treat a missing value as unknown in both directions. Fee density is a
// ratio of two safe integers, but their cross products need not be safe.
export function compareValues(a: number | null, b: number | null, ascending: boolean,
  sizeA = 1, sizeB = 1): number {
  const knownA = a !== null && sizeA > 0;
  const knownB = b !== null && sizeB > 0;
  if (!knownA || !knownB) { return Number(knownB) - Number(knownA); }
  const diff = BigInt(a) * BigInt(sizeB) - BigInt(b) * BigInt(sizeA);
  return (ascending ? 1 : -1) * Number(diff);
}
