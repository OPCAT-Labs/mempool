export type ReadIssue = 'busy' | 'limit' | 'invalid' | 'timeout' | 'unavailable';

export function readIssue(error: {status?: number; name?: string}): ReadIssue {
  if (error?.status === 429) { return 'limit'; }
  if (error?.status === 503) { return 'busy'; }
  if (error?.name === 'TimeoutError' || error?.status === 408 || error?.status === 504) { return 'timeout'; }
  return 'unavailable';
}

// Retry-After accepts either a delta in seconds or an HTTP date. Do not
// interpret signed numbers or arbitrary date fragments as a calendar date.
export function retryAt(header: string | null, now: number): number {
  const raw = header?.trim() ?? '';
  const time = /^\d+$/.test(raw) ? now + Number(raw) * 1000
    : /GMT$/i.test(raw) ? Date.parse(raw) : NaN;
  return Number.isSafeInteger(time) && time > now && time <= 8640000000000000 ? time : 0;
}

export function poolTrend(samples: {added: number; count: number}[]): number[] {
  const counts = new Map<number, number>();
  for (const sample of Array.isArray(samples) ? samples : []) {
    if (Number.isSafeInteger(sample?.added) && sample.added > 0 && !counts.has(sample.added) &&
        Number.isSafeInteger(sample.count) && sample.count >= 0) {
      counts.set(sample.added, sample.count);
    }
  }
  return [...counts.keys()].sort((a, b) => a - b).slice(-32).map(time => counts.get(time));
}
