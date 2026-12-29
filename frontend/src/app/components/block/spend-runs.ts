import type { Transaction, Vout } from '@interfaces/electrs.interface';

export interface BlockSpend {
  from: number;
  to: number;
  vout: number;
  vin: number;
  out: Vout;
}

export interface SpendCheck {
  links: BlockSpend[];
  excluded: number;
}

function corroborated(out: Vout, previous: Vout): boolean {
  return !!out && !!previous && Number.isSafeInteger(out.value) && out.value >= 0 && out.value === previous.value &&
    typeof out.scriptpubkey === 'string' && typeof previous.scriptpubkey === 'string' &&
    out.scriptpubkey.length % 2 === 0 && /^[0-9a-f]+$/i.test(out.scriptpubkey) &&
    out.scriptpubkey.toLowerCase() === previous.scriptpubkey.toLowerCase() &&
    typeof (out.data ?? '') === 'string' && typeof (previous.data ?? '') === 'string' &&
    (out.data ?? '').toLowerCase() === (previous.data ?? '').toLowerCase();
}

export function traceSpends(loaded: Map<number, Transaction>): SpendCheck {
  let excluded = 0;
  const positions = new Map<string, number>();
  loaded.forEach((tx, pos) => positions.set(tx.txid, pos));
  const uses = new Map<string, number>();
  for (const tx of loaded.values()) {
    for (const input of tx.vin) {
      const key = input.txid + ':' + input.vout;
      uses.set(key, (uses.get(key) || 0) + 1);
    }
  }
  const links: BlockSpend[] = [];
  loaded.forEach((tx, to) => {
    tx.vin.forEach((input, vin) => {
      const from = positions.get(input.txid);
      const vout = input.vout;
      if (input.is_coinbase || from === undefined) { return; }
      if (!from || from >= to || !Number.isSafeInteger(vout) || vout < 0 ||
          uses.get(input.txid + ':' + vout) !== 1) {
        excluded++;
        return;
      }
      const out = loaded.get(from).vout[vout];
      if (corroborated(out, input.prevout)) { links.push({ from, to, vout, vin, out }); } else { excluded++; }
    });
  });
  return { links: links.sort((a, b) => a.to - b.to || a.vin - b.vin), excluded };
}

// Input references point to lower block positions. One ordered pass per
// direction reaches the full chain without recursive walks on deep blocks.
export function beforeSpend(links: BlockSpend[], selected: number): Set<number> {
  const reached = new Set<number>();
  for (let i = links.length - 1; i >= 0; i--) {
    const link = links[i];
    if (link.to === selected || reached.has(link.to)) { reached.add(link.from); }
  }
  return reached;
}

export function afterSpend(links: BlockSpend[], selected: number): Set<number> {
  const reached = new Set<number>();
  for (const link of links) {
    if (link.from === selected || reached.has(link.from)) { reached.add(link.to); }
  }
  return reached;
}

export function spendTotals(loaded: Map<number, Transaction>, group: Set<number>): { fee: number | null; bytes: number | null } {
  function sum(field: 'fee' | 'size'): number | null {
    let total = 0;
    for (const i of group) {
      const n = loaded.get(i)?.[field];
      if (!Number.isSafeInteger(n) || n < (field === 'size' ? 1 : 0)) { return null; }
      total += n;
    }
    return Number.isSafeInteger(total) ? total : null;
  }
  return { fee: sum('fee'), bytes: sum('size') };
}

export interface JointSpend {
  from: number;
  to: number;
  lanes: BlockSpend[];
  value: number;
}

// The two coordinates refer to transaction positions, not output or input indices.
export function jointSpends(links: BlockSpend[], loaded: Map<number, Transaction>, blockTime: number): JointSpend[] {
  const references = new Map<string, number>();
  for (const [to, tx] of loaded) {
    const counts = new Map<string, number>();
    for (const vin of tx.vin) {
      counts.set(vin.txid, 1 + (counts.get(vin.txid) || 0));
    }
    for (const [txid, n] of counts) { references.set(to + ':' + txid, n); }
  }
  const buckets = new Map<string, JointSpend>();
  for (const link of links) {
    const { from, to } = link;
    const key = from + ':' + to;
    if (!buckets.has(key)) { buckets.set(key, { from, to, lanes: [], value: 0 }); }
    const pair = buckets.get(key);
    pair.lanes.push(link);
    pair.value += link.out.value;
  }
  return Array.from(buckets.values()).filter(group => {
    if (group.lanes.length < 2 || !Number.isSafeInteger(group.value) || !Number.isSafeInteger(blockTime)) { return false; }
    const parent = loaded.get(group.from);
    const child = loaded.get(group.to);
    return parent?.status?.block_time === blockTime && child?.status?.block_time === blockTime &&
      references.get(group.to + ':' + parent.txid) === group.lanes.length &&
      group.lanes.every(lane => {
        const prev = child.vin[lane.vin]?.prevout;
        return typeof prev?.data === 'string' && typeof lane.out.data === 'string' &&
          lane.out.data.length % 2 === 0 && !/[^a-f0-9]/i.test(lane.out.data);
      });
  });
}

export interface JointTarget {
  from: number;
  to: number;
}

export function jointTarget(keys: string[], count: number): JointTarget | null {
  if (!keys.length) { return null; }
  const match = keys.length === 1 && /^([1-9]\d{0,8}):([1-9]\d{0,8})$/.exec(keys[0]);
  if (!match || Number(match[1]) >= Number(match[2]) || Number(match[2]) >= count) { return null; }
  return { from: Number(match[1]), to: Number(match[2]) };
}

export function otherInputs(pair: JointSpend, tx: Transaction): number | null {
  const included = new Set(pair.lanes.map(lane => lane.vin));
  let sum = 0;
  for (let i = 0; i < tx.vin.length; i++) {
    if (included.has(i)) { continue; }
    const value = tx.vin[i].prevout?.value;
    if (!Number.isSafeInteger(value) || value < 0) { return null; }
    sum += value;
  }
  return Number.isSafeInteger(sum) ? sum : null;
}

export function matchedBalance(pair: JointSpend, tx: Transaction, other: number | null): number | null {
  if (other === null || !tx.vout.length || !Number.isSafeInteger(tx.fee) || tx.fee < 0) { return null; }
  const seen = new Set<string>();
  for (const input of tx.vin) {
    if (!/^[0-9a-f]{64}$/i.test(input.txid) || !Number.isSafeInteger(input.vout) || input.vout < 0) { return null; }
    const key = input.txid.toLowerCase() + ':' + input.vout;
    if (seen.has(key)) { return null; }
    seen.add(key);
  }
  let outgoing = 0;
  for (const out of tx.vout) {
    if (!Number.isSafeInteger(out?.value) || out.value < 0) { return null; }
    outgoing += out.value;
  }
  return Number.isSafeInteger(outgoing + tx.fee) && outgoing + tx.fee === pair.value + other ? outgoing : null;
}
