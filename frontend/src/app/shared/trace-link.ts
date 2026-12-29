import type { Transaction, Vout } from '@interfaces/electrs.interface';

const txId = /^[a-f0-9]{64}$/i;

export function validEndpoint(id: string, index: number, current: string): boolean {
  return typeof id === 'string' && txId.test(id) && id.toLowerCase() !== current.toLowerCase() &&
    Number.isSafeInteger(index) && index >= 0 && index < 1e9;
}

function usableOutput(output: Vout): boolean {
  return !!output && typeof output.scriptpubkey === 'string' &&
    (output.scriptpubkey_address === undefined || output.scriptpubkey_address === null || typeof output.scriptpubkey_address === 'string') &&
    Number.isSafeInteger(output.value) && output.value >= 0;
}

function disagree(created: Vout, consumed: Vout): boolean {
  return (['value', 'scriptpubkey', 'data'] as const).some(key => {
    const left = created[key];
    const right = consumed[key];
    if (left === undefined || left === null || right === undefined || right === null) { return false; }
    return key === 'value' ? !Number.isSafeInteger(left) || left !== right :
      typeof left !== 'string' || typeof right !== 'string' || left.toLowerCase() !== right.toLowerCase();
  });
}

// Resolve both ends of the selected edge before committing a step to history.
// Unrelated inputs may have lazy prevouts, but the selected edge must exist.
export function traceLink(current: Transaction, input: boolean, index: number, id: string, target: number,
  linked: Transaction): 'conflict' | 'unavailable' | Transaction {
  if (!validEndpoint(id, target, current.txid) || typeof linked?.txid !== 'string' ||
      linked.txid.toLowerCase() !== id.toLowerCase() || typeof linked.status?.confirmed !== 'boolean' ||
      (linked.status.confirmed && (!Number.isSafeInteger(linked.status.block_height) || linked.status.block_height < 0)) ||
      !Array.isArray(linked.vin) || !linked.vin.length || !Array.isArray(linked.vout) || !linked.vout.length ||
      linked.vin.some(row => !row || (row.is_coinbase === true ? linked.vin.length !== 1 :
        !validEndpoint(row.txid, row.vout, linked.txid) || (row.prevout && !usableOutput(row.prevout)))) ||
      !linked.vout.every(usableOutput)) {
    return 'unavailable';
  }
  const parent = input ? linked : current;
  const child = input ? current : linked;
  const vout = input ? target : index;
  const vin = child.vin[input ? index : target];
  const created = parent.vout[vout];
  if (!created || created.scriptpubkey_type === 'op_return' || created.scriptpubkey_type === 'fee' ||
      !vin || vin.is_coinbase || typeof vin.txid !== 'string' ||
      vin.txid.toLowerCase() !== parent.txid.toLowerCase() || vin.vout !== vout) { return 'unavailable'; }
  if (vin.prevout && disagree(created, vin.prevout)) { return 'conflict'; }
  if (child.status?.confirmed && (parent.status?.confirmed === false ||
      (Number.isSafeInteger(parent.status?.block_height) && Number.isSafeInteger(child.status.block_height) &&
        parent.status.block_height > child.status.block_height))) { return 'conflict'; }
  return linked.txid === id.toLowerCase() ? linked : { ...linked, txid: id.toLowerCase() };
}
