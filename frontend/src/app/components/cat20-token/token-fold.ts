import type { Transaction, Vout } from '@app/interfaces/electrs.interface';
import type { TokenInfo } from '@app/services/tracker.service';

interface Entry {
  tx: string;
  index: number;
  owner: string;
  raw: bigint;
  point: string;
  output: Vout;
}

interface OwnerMovement {
  owner: string;
  start: bigint;
  end: bigint;
  via: number;
}

interface Fold {
  pairs: { input: Entry; source: Entry }[];
  owners: OwnerMovement[];
  ends: Entry[];
  starts: Entry[];
  gross: bigint;
  reused: bigint;
  end: bigint;
  start: bigint;
  ratio: number | null;
  ports: { inputs: boolean[]; outputs: boolean[] }[];
  incomplete: string[];
  conflicts: string[];
}

const sum = (items: Entry[]): bigint => items.reduce((total, item) => total + item.raw, BigInt(0));

export function foldSample(rows: Transaction[], token: TokenInfo): Fold {
  const incomplete = new Set<string>();
  const normalized = (value: unknown): string => typeof value === 'string' ? value.toLowerCase() : '';
  const contract = normalized(token.tokenScriptHash);
  const inputs: Entry[] = [];
  const outputs: Entry[] = [];
  for (const row of rows) {
    const before = inputs.length + outputs.length;
    const collect = (output: Vout, index: number, source: string, dest: Entry[]): void => {
      const info = output?.catInfo?.tokenInfo;
      if (!output) {
        incomplete.add(row.txid);
        return;
      }
      if (output.catInfo?.type !== 'cat20' || info?.info?.tokenId !== token.tokenId) {
        if (contract && normalized(output.scriptpubkey_address) === contract) { incomplete.add(row.txid); }
        return;
      }
      const state = info.cat20State;
      if (!contract || normalized(info.info.tokenScriptHash) !== contract ||
          info.info.decimals !== token.decimals ||
          !Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 255 ||
          !/^[a-f0-9]{64}:\d+$/.test(source) || !output.scriptpubkey || !output.data ||
          !Number.isSafeInteger(output.value) || output.value < 0 || typeof state?.address !== 'string' || !state.address.trim() ||
          typeof state.amount !== 'string' || !/^\d+$/.test(state.amount)) {
        incomplete.add(row.txid);
        return;
      }
      dest.push({ tx: row.txid, index, owner: state.address.toLowerCase(), raw: BigInt(state.amount), point: source, output });
    };
    row.vin.forEach((vin, index) => {
      if (!vin || !Number.isSafeInteger(vin.vout) || vin.vout < 0 || vin.vout >= 0xffffffff) {
        incomplete.add(row.txid);
        return;
      }
      collect(vin.prevout, index, vin.txid + ':' + vin.vout, inputs);
    });
    row.vout.forEach((output, index) => collect(output, index, row.txid + ':' + index, outputs));
    if (inputs.length + outputs.length === before) { incomplete.add(row.txid); }
  }
  const conflicts = new Set<string>();
  const txids = new Set(rows.map(row => row.txid));
  const byPoint = new Map(outputs.map(output => [output.point, output]));
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const input of inputs) {
    if (seen.has(input.point)) { repeated.add(input.point); }
    seen.add(input.point);
  }
  const inputPoints = new Set(inputs.map(input => input.point));
  for (const row of rows) {
    for (const vin of row.vin) {
      if (!vin) { continue; }
      const point = vin.txid + ':' + vin.vout;
      const source = byPoint.get(point);
      if (source && (!inputPoints.has(point) || source.output.data !== vin.prevout?.data ||
          source.output.scriptpubkey !== vin.prevout?.scriptpubkey || source.output.value !== vin.prevout?.value)) {
        conflicts.add(vin.txid);
        conflicts.add(row.txid);
      }
    }
  }
  const pairs = inputs.flatMap(input => {
    const source = byPoint.get(input.point);
    const matched = source && input.tx !== source.tx && !repeated.has(input.point) &&
      source.raw === input.raw && source.owner === input.owner &&
      source.output.value === input.output.value &&
      source.output.scriptpubkey === input.output.scriptpubkey && source.output.data === input.output.data;
    const previous = input.point.split(':')[0];
    if (repeated.has(input.point) || (!matched && txids.has(previous))) {
      conflicts.add(input.tx);
      if (txids.has(previous)) { conflicts.add(previous); }
    }
    return matched ? [{ input, source }] : [];
  });
  const reused = sum(pairs.map(pair => pair.source));
  const matchedPoints = new Set(pairs.map(pair => pair.source.point));
  const ends = outputs.filter(output => !matchedPoints.has(output.point));
  const starts = inputs.filter(input => !matchedPoints.has(input.point));
  const gross = sum(outputs);
  const ratio = gross ? Number(reused * BigInt(1000000) / gross) / 10000 : null;
  const byOwner = new Map<string, OwnerMovement>();
  const group = (owner: string): OwnerMovement => {
    if (!byOwner.has(owner)) {
      byOwner.set(owner, { owner, start: BigInt(0), end: BigInt(0), via: 0 });
    }
    return byOwner.get(owner);
  };
  for (const item of starts) { group(item.owner).start += item.raw; }
  for (const item of ends) { group(item.owner).end += item.raw; }
  for (const pair of pairs) { group(pair.source.owner).via++; }
  const owners = Array.from(byOwner.values());
  const ports = rows.map(row => ({
    inputs: inputs.filter(item => item.tx === row.txid).map(item => matchedPoints.has(item.point)),
    outputs: outputs.filter(item => item.tx === row.txid).map(item => matchedPoints.has(item.point)),
  }));
  return {
    gross, reused, pairs, ends, starts, end: sum(ends), start: sum(starts), ratio, owners, ports,
    incomplete: [...incomplete], conflicts: [...conflicts],
  };
}

/** Traverse only decoded and matched spends. Do not infer amounts between a transaction's inputs and outputs. */
export function includedTxs(
  sample: ReturnType<typeof foldSample>, seed: string, direction: 'single' | 'up' | 'down',
): Set<string> {
  const ids = new Set(seed ? [seed] : []);
  if (direction === 'single') { return ids; }
  const pending = [seed];
  while (pending.length) {
    const id = pending.pop();
    for (const { input, source } of sample.pairs) {
      const from = direction === 'up' ? input.tx : source.tx;
      const to = direction === 'up' ? source.tx : input.tx;
      if (from !== id || ids.has(to)) { continue; }
      ids.add(to);
      pending.push(to);
    }
  }
  return ids;
}
