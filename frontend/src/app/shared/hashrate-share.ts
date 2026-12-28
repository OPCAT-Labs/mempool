// Both inputs must be trailing 24h network estimates in H/s. The two chains'
// "currentHashrate" fields cover 1,008 blocks each, not the same duration.
export function compareHashrates(opcat: number | null | undefined, bitcoin: number | null | undefined): {
  local: number | null;
  bitcoin: number | null;
  ratio: number | null;
} {
  const valid = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
  const ratio = valid(opcat) && valid(bitcoin) ? opcat / bitcoin : null;
  return {
    local: valid(opcat) ? opcat / 1e18 : null,
    bitcoin: valid(bitcoin) ? bitcoin / 1e18 : null,
    ratio: valid(ratio) ? ratio : null,
  };
}

// Use a single unit for a series (including the axis, cursor and moving
// average). The network estimate from the pools endpoint is in H/s.
const rateUnits = ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s'];

export function hashrateScale(hashes: number): { hashrateDivider: number; hashrateUnit: string } {
  let i = 0;
  while (i + 1 < rateUnits.length && hashes >= 1000 ** (i + 1)) { i++; }
  return { hashrateDivider: 1000 ** i, hashrateUnit: rateUnits[i] };
}

// The dashboard's comparison and historical fallback both store EH/s.
export function displayHashrate(exahashes: number | null | undefined): { value: number; unit: string } | null {
  if (!Number.isFinite(exahashes) || !(exahashes > 0)) { return null; }
  const { hashrateDivider, hashrateUnit } = hashrateScale(exahashes * 1e18);
  return { value: exahashes * (1e18 / hashrateDivider), unit: hashrateUnit };
}

export interface HashSample {
  timestamp: number;
  avgHashrate: number;
}

// Keep the current estimate independent from the daily observations. A
// disabled node can return currentHashrate=0 along with valid history.
export function dailyHashrates(rows: HashSample[]): HashSample[] {
  const samples = new Map<number, HashSample>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Number.isSafeInteger(row?.timestamp) && row.timestamp > 0 && row.timestamp <= 0xffffffff &&
        Number.isFinite(row.avgHashrate) && row.avgHashrate > 0) {
      samples.set(row.timestamp, row);
    }
  }
  return [...samples.values()].sort((a, b) => a.timestamp - b.timestamp);
}
