import type { FeeSample } from './explorer-stats';

export interface Cell {
  end: number;
  samples: FeeSample[];
}

export function splitDay(rows: FeeSample[]): Cell[] {
  const end = rows.reduce((t, row) => Math.max(t, row.timestamp), 0);
  const cells: Cell[] = Array.from({ length: 96 }, (_, i) => ({ end: end - (95 - i) * 900, samples: [] }));
  for (const row of rows) {
    const i = 95 - Math.floor((end - row.timestamp) / 900);
    if (cells[i]) {
      cells[i].samples.push(row);
    }
  }
  return cells;
}

// A missing reading is neither a zero fee nor an empty interval.
export function periodFee(rows: FeeSample[]): number | null {
  if (!rows.length) { return null; }
  let sum = 0;
  for (const row of rows) {
    if (!Number.isSafeInteger(row.avgHeight) || row.avgHeight < 0 || !Number.isSafeInteger(row.avgFees) ||
        row.avgFees < 0 || !Number.isSafeInteger(sum + row.avgFees)) { return null; }
    sum += row.avgFees;
  }
  return sum;
}

export function heightPosition(cells: Cell[], input: string): [number, number] | null {
  const value = input.trim().normalize('NFKC').replace(/^#\s*/, '');
  if (!/^(?:\d{1,16}|\d{1,3}(?:,\d{3}){1,5})$/.test(value)) { return null; }
  const height = Number(value.replace(/,/g, ''));
  if (!Number.isSafeInteger(height)) { return null; }
  for (let i = 0; i < cells.length; i++) {
    const j = cells[i].samples.findIndex(row => row.avgHeight === height);
    if (j >= 0) { return [i, j]; }
  }
  return null;
}

export function dayCsv(cells: Cell[], testnet: boolean): string {
  const lines = ['network,period_end_utc,block_time_utc,height_or_average,exact_height,block_fee_sat'];
  const iso = (time: number): string => new Date(time * 1000).toISOString();
  for (const cell of cells) {
    for (const row of cell.samples) {
      lines.push([testnet ? 'testnet' : 'mainnet', iso(cell.end), iso(row.timestamp), row.avgHeight,
        Number.isSafeInteger(row.avgHeight) && row.avgHeight >= 0, periodFee([row]) ?? ''].join(','));
    }
  }
  return lines.join('\r\n');
}

export function extremePeriod(cells: Cell[], fees: boolean, low: boolean): number {
  let index = -1;
  let best = low ? Infinity : -Infinity;
  for (let i = 0; i < cells.length; i++) {
    const rows = cells[i].samples;
    if (!rows.length) { continue; }
    const value = fees ? periodFee(rows) : rows.length;
    if (value !== null && (low ? value <= best : value >= best)) {
      index = i;
      best = value;
    }
  }
  return index;
}
