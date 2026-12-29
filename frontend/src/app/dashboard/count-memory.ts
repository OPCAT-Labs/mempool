// Public totals only. A different chain or asset kind never shares a reading.
export interface CountReading {
  total: number;
  at: number;
}
export function countKey(network: string, kind: 'CAT20' | 'CAT721'): string {
  return 'opcat:count:v1:' + (network || 'mainnet') + ':' + kind;
}
export function savedCount(storage: Storage, key: string, now: number): CountReading | null {
  try {
    const value = JSON.parse(storage.getItem(key));
    if (!Number.isSafeInteger(value?.at) || value.at <= 0 || value.at > now || now - value.at >= 900000 ||
        !Number.isSafeInteger(value.total) || value.total < 0) { return null; }
    return { total: value.total, at: value.at };
  } catch {
    return null;
  }
}
