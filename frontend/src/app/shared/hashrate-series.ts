interface HashrateHistory {
  hashrates: { timestamp: number; avgHashrate: number }[];
  difficulty: { time?: number; timestamp?: number; difficulty: number }[];
  currentDifficulty?: number;
}

type Point = [number, number];

function validSeconds(time: number): boolean {
  return Number.isFinite(time) && time > 0 && time <= 8640000000000;
}

/** History uses seconds and two different names for the time field.
 * Carry a known difficulty forward at hashrate samples, keeping every
 * intervening observation and never backfilling a missing earlier period. */
export function hashrateSeries(history: HashrateHistory, observedAt: number): { hashrates: Point[]; difficulty: Point[] } {
  const rates = new Map<number, number>();
  const changes = new Map<number, number>();
  for (const row of Array.isArray(history?.hashrates) ? history.hashrates : []) {
    if (validSeconds(row?.timestamp) && Number.isFinite(row.avgHashrate) && row.avgHashrate >= 0) {
      rates.set(row.timestamp * 1000, row.avgHashrate);
    }
  }
  for (const row of Array.isArray(history?.difficulty) ? history.difficulty : []) {
    const time = row?.time ?? row?.timestamp;
    if (validSeconds(time) && Number.isFinite(row.difficulty) && row.difficulty > 0) {
      changes.set(time * 1000, row.difficulty);
    }
  }
  const current = history?.currentDifficulty;
  if (Number.isFinite(current) && current > 0 && validSeconds(observedAt / 1000)) {
    changes.set(observedAt, current);
  }

  const hashrates: Point[] = [];
  const difficulty: Point[] = [];
  const times = new Set([...rates.keys(), ...changes.keys()]);
  let known: number | undefined;
  for (const time of [...times].sort((a, b) => a - b)) {
    if (rates.has(time)) { hashrates.push([time, rates.get(time)]); }
    if (changes.has(time)) { known = changes.get(time); }
    if (known !== undefined) { difficulty.push([time, known]); }
  }
  return { hashrates, difficulty };
}
