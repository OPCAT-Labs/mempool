export interface TargetSpan {
  start: number;
  width: number;
  height: number | null;
}

// Neighbouring labels can share a bracket. Missing heights never imply a connection.
export function targetSpans(heights: (number | null)[], blockHeights?: number[]): TargetSpan[] {
  const spans: TargetSpan[] = [];
  heights.forEach((height, start) => {
    const prev = spans[spans.length - 1];
    const consecutive = !blockHeights || blockHeights[start - 1] === blockHeights[start] + 1;
    if (height !== null && prev?.height === height && consecutive) {
      prev.width++;
    } else {
      spans.push({ start, width: 1, height });
    }
  });
  return spans;
}

export function knownFee(amount: number | null | undefined): number | null {
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}

export function relativeSize(value: number | null, max: number): number {
  return Number.isFinite(max) && max > 0 && Number.isFinite(value) && value >= 0 && value <= max
    ? (value / max) * 100
    : 0;
}

export function windowLink(
  origin: string,
  path: string,
  first: number,
  chosen: number,
  metric: string | null
): string {
  const url = new URL(origin);
  url.pathname = path;
  url.searchParams.set('at', String(first));
  url.searchParams.set('compare', String(chosen));
  if (metric === 'regular' || metric === 'records' || metric === 'bytes' || metric === 'fees') {
    url.searchParams.set('metric', metric);
  }
  return url.href;
}
