import type { Transaction } from '@interfaces/electrs.interface';

// OP_CAT's full serialization writes two independent variable-size fields
// per output. A missing data payload still has a one-byte length prefix.
function width(n: number): number {
  return n < 253 ? 1 : n <= 0xffff ? 3 : n <= 0xffffffff ? 5 : 9;
}

function validHex(value: unknown): value is string {
  return typeof value === 'string' && value.length % 2 === 0 && !/[^0-9a-f]/i.test(value);
}

interface ByteTotals {
  input: number;
  output: number;
  data: number;
  meta: number;
  size: number;
}

export function inspectBytes(tx: Transaction): ByteTotals | null {
  if (!Array.isArray(tx.vin) || !tx.vin.length || !Array.isArray(tx.vout) || !tx.vout.length ||
      !Number.isSafeInteger(tx.size) || tx.size <= 0) { return null; }
  let meta = 8 + width(tx.vin.length) + width(tx.vout.length);
  let data = 0;
  let input = 0;
  let output = 0;
  for (const vin of tx.vin) {
    if (!validHex(vin?.scriptsig) || vin.witness?.length) { return null; }
    meta += 40 + width(vin.scriptsig.length / 2);
    input += vin.scriptsig.length / 2;
  }
  for (const vout of tx.vout) {
    if (!validHex(vout?.data) || !validHex(vout?.scriptpubkey)) { return null; }
    meta += 8 + width(vout.scriptpubkey.length / 2) + width(vout.data.length / 2);
    data += vout.data.length / 2;
    output += vout.scriptpubkey.length / 2;
  }
  return { input, output, data, meta, size: input + output + data + meta };
}

export type Part = 'input' | 'output' | 'data' | 'meta';

export interface ByteField {
  part: Part;
  label: string;
  side: 'vin' | 'vout' | '';
  index: number;
  start: number;
  size: number;
  hex?: string;
}

// Only produce detailed ranges when the user asks for them. The layout
// above is also available on high fan-out transactions without this index.
export function byteFields(tx: Transaction): ByteField[] {
  const fields: ByteField[] = [];
  if (tx.vin.length + tx.vout.length > 10000) { return fields; }
  let cursor = 0;
  let side: ByteField['side'] = '';
  let index = -1;
  const put = (label: string, size: number, part: Part = 'meta', hex?: string): void => {
    // A zero-length body occupies no bytes. Its CompactSize prefix is retained.
    if (size > 0) {
      fields.push({ start: cursor, size, label, part, hex, side, index });
      cursor += size;
    }
  };
  const payload = (label: string, part: Part, hex: string): void => {
    const size = hex.length / 2;
    put(label + ' · CompactSize', width(size));
    put(label, size, part, hex);
  };
  put('version', 4);
  put('vin · CompactSize', width(tx.vin.length));
  side = 'vin';
  tx.vin.forEach((vin, i) => {
    index = i;
    put('prevTx', 32);
    put('vout', 4);
    payload('scriptSig', 'input', vin.scriptsig);
    put('sequence', 4);
  });
  side = '';
  index = -1;
  put('vout · CompactSize', width(tx.vout.length));
  side = 'vout';
  tx.vout.forEach((out, i) => {
    index = i;
    put('value', 8);
    payload('scriptPubKey', 'output', out.scriptpubkey);
    payload('data', 'data', out.data);
  });
  side = '';
  index = -1;
  put('locktime', 4);
  return cursor === tx.size ? fields : [];
}

// Encode just the currently selected structural field. Inputs exposed by
// the API are in display order, not in the byte order used on the wire.
export function fieldHex(tx: Transaction, field: ByteField): string {
  if (field.hex !== undefined) { return field.hex; }
  const vin = tx.vin[field.index];
  const out = tx.vout[field.index];
  const le = (value: number, bytes: number): string => {
    if (!Number.isSafeInteger(value) || value < 0 || value >= 256 ** bytes) { return ''; }
    return value.toString(16).padStart(bytes * 2, '0').match(/../g).reverse().join('');
  };
  const compact = (value: number): string => {
    switch (width(value)) {
      case 1: return le(value, 1);
      case 3: return 'fd' + le(value, 2);
      case 5: return 'fe' + le(value, 4);
      default: return 'ff' + le(value, 8);
    }
  };
  switch (field.label) {
    case 'version': return le(tx.version, 4);
    case 'vin · CompactSize': return compact(tx.vin.length);
    case 'vout · CompactSize': return compact(tx.vout.length);
    case 'locktime': return le(tx.locktime, 4);
    case 'prevTx': return validHex(vin.txid) && vin.txid.length === 64 ? vin.txid.match(/../g).reverse().join('') : '';
    case 'vout': return le(vin.vout, 4);
    case 'sequence': return le(vin.sequence, 4);
    case 'value': return le(out.value, 8);
    case 'scriptSig · CompactSize': return compact(vin.scriptsig.length / 2);
    case 'scriptPubKey · CompactSize': return compact(out.scriptpubkey.length / 2);
    case 'data · CompactSize': return compact(out.data.length / 2);
    default: return '';
  }
}
