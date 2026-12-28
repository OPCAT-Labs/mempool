/** Statistics buckets may contain averages. Reject non-numbers before the
 * chart library coerces null to 0 or an unusable timestamp to an invalid date. */
export function measurement(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function chronological<T extends { timestamp: number }>(rows: T[]): T[] {
  return rows.filter(row => Number.isSafeInteger(row?.timestamp) && row.timestamp > 0 && row.timestamp <= 8640000000000)
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function blockNumber(height: unknown): number | null {
  return typeof height === 'number' && Number.isSafeInteger(height) && height >= 0 ? height : null;
}

/** A bad local preference should never turn a valid response into a load error. */
export function legendVisibility(raw: string | null, defaults: Record<string, boolean>): Record<string, boolean> {
  try {
    const saved = JSON.parse(raw || 'null');
    if (!saved || typeof saved !== 'object') { return defaults; }
    const result = { ...defaults };
    for (const key of Object.keys(defaults)) {
      if (typeof saved[key] === 'boolean') { result[key] = saved[key]; }
    }
    return Object.values(result).some(Boolean) ? result : defaults;
  } catch {
    return defaults;
  }
}

export function averageWidth(length: number): number {
  return Math.max(10, Math.floor(length / 8));
}

export function durationLabels(locale: string, periods: string[]): Record<string, string> {
  const units = { h: 'hour', d: 'day', w: 'week', m: 'month', y: 'year' };
  const labels: Record<string, string> = {};
  for (const key of periods) {
    const unit = units[key.slice(-1)];
    if (unit) {
      // Older in-wallet WebViews may not have Intl unit formatting.
      try {
        labels[key] = new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(Number(key.slice(0, -1)));
      } catch {
        return labels;
      }
    }
  }
  return labels;
}

/** Caption the data, not the user's current wall clock. */
export function rangeCaption(locale: string, first: number, last: number, utc = false): string {
  if (!Number.isFinite(first) || !Number.isFinite(last)) { return ''; }
  const date = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: utc ? 'UTC' : undefined });
  const from = date.format(first);
  const to = date.format(last);
  return (from === to ? from : from + ' – ' + to) + (utc ? ' UTC' : '');
}

export function flowWindow(values: number[]): number | null {
  if (!values.length) { return null; }
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const ceiling = median * 4;
  return ceiling > 0 && ceiling < sorted[sorted.length - 1] ? ceiling : null;
}

/** ECharts consumes wheel events even for an inactive modifier. Keep normal
 * page scrolling over the plot, and leave modified zoom and touch gestures alone. */
export function preservePageWheel(event: WheelEvent): void {
  if (!event.shiftKey && !event.ctrlKey && !event.metaKey && event.deltaY) {
    event.stopPropagation();
  }
}
