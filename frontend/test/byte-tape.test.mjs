import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectBytes, byteFields, fieldHex } from '../src/app/components/transaction/byte-tape.ts';

const vin = { txid: 'ab' + '00'.repeat(30) + 'cd', vout: 3, scriptsig: '', sequence: 0xffffffff };
const vout = { value: 257, scriptpubkey: '', data: '' };
const base = { version: 1, locktime: 0, size: 61, vin: [vin], vout: [vout] };

test('OP_CAT wire order includes independent script and data lengths, excluding the previous output', () => {
  const tx = {
    ...base, size: 67, vin: [{ ...vin, scriptsig: 'ab', prevout: { data: 'ff'.repeat(400) } }],
    vout: [{ ...vout, scriptpubkey: '0051', data: 'fedcba' }],
  };
  assert.deepEqual(inspectBytes(tx), { input: 1, output: 2, data: 3, meta: 61, size: 67 });
  const fields = byteFields(tx);
  const wire = fields.map(field => fieldHex(tx, field)).join('');
  assert.equal(wire, '0100000001cd' + '00'.repeat(30) + 'ab0300000001abffffffff01010100000000000002005103fedcba00000000');
  for (const f of fields) {
    assert.equal(wire.slice(2 * f.start, 2 * (f.start + f.size)), fieldHex(tx, f));
  }
});

test('CompactSize widths change at 253 and 65536, including a prefix for empty data', () => {
  for (const [n, expected] of [[0, '00'], [252, 'fc'], [253, 'fdfd00'], [65535, 'fdffff'], [65536, 'fe00000100']]) {
    const tx = { ...base, size: 60 + n + expected.length / 2, vout: [{ ...vout, data: 'ff'.repeat(n) }] };
    assert.equal(inspectBytes(tx).size, tx.size);
    const fields = byteFields(tx);
    assert.equal(fieldHex(tx, fields.find(f => f.label === 'data · CompactSize')), expected);
    assert.equal(fields.some(f => f.part === 'data'), n > 0);
  }
});

test('a size discrepancy remains visible but cannot produce a field index', () => {
  const tx = { ...base, size: 62 };
  assert.equal(inspectBytes(tx).size, 61);
  assert.deepEqual(byteFields(tx), []);
  const large = { ...base, size: 100053, vout: Array(10000).fill(vout) };
  assert.equal(inspectBytes(large).size, large.size);
  assert.deepEqual(byteFields(large), []);
});

test('malformed, unsupported and truncated fields never become an empty payload', () => {
  for (const change of [
    { size: NaN }, { vin: [] }, { vout: [null] }, { vin: [{ ...vin, witness: ['00'] }] },
    { vout: [{ ...vout, data: null }] }, { vin: [{ ...vin, scriptsig: 'a' }] },
    { vout: [{ ...vout, scriptpubkey: 'zz' }] },
  ]) { assert.equal(inspectBytes({ ...base, ...change }), null); }
  const field = byteFields(base).find(f => f.label === 'value');
  for (const value of [-1, 0.5, 2 ** 53]) {
    assert.equal(fieldHex({ ...base, vout: [{ ...vout, value }] }, field), '');
  }
});
