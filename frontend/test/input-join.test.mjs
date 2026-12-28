import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedInputs, heightGap, firstConflict, sumKnown, dataSize, inputBook } from '../src/app/components/transaction/input-join.ts';

const source = 'ab'.repeat(32);
const sourceB = 'ca'.repeat(32);
const current = 'cd'.repeat(32);
const status = { confirmed: true, block_height: 445019, block_time: 1797771861, block_hash: 'ba'.repeat(32) };
const outputs = [
  { value: 1, data: '03cafe', scriptpubkey: '52ab' },
  { value: 9026, data: '', scriptpubkey: '52' },
];
const ref = (id, n) => ({ txid: id, vout: n, prevout: outputs[n], is_coinbase: false });
const parent = { txid: source, status, vout: outputs };
const child = {
  txid: current, status,
  vin: [ref(sourceB, 0), ref(source.toUpperCase(), 1), ref(source, 0)],
  vout: [{ value: 9023 }, { value: 1 }],
};

test('order follows vin despite non-sequential vout, with distinct amounts and byte lengths', () => {
  const [group] = sharedInputs(child);
  assert.equal(group.id, source);
  assert.deepEqual(group.rows.map(r => [r.vin, r.from.vout]), [[1, 1], [2, 0]]);
  assert.equal(group.amount, 9027);
  assert.equal(group.bytes, 3);
  assert.deepEqual(inputBook(child), { received: 9028, sent: 9024, fee: 4 });
});

test('non-contiguous shared inputs remain separate by full parent ID', () => {
  const similar = source.slice(0, -1) + '3';
  const tx = { txid: current, vin: [ref(source, 1), ref(similar, 1), ref(source, 0), ref(similar, 0)] };
  const groups = sharedInputs(tx);
  assert.deepEqual(groups.map(g => g.rows.map(r => r.vin)), [[0, 2], [1, 3]]);
  assert.equal(sharedInputs({ ...tx, vin: tx.vin.slice(0, 2) }).length, 0);
});

test('duplicate, coinbase, self-reference and out-of-range index cannot establish a shared source', () => {
  for (const change of [
    { txid: current }, { txid: 'zz'.repeat(32) }, { txid: undefined }, { is_coinbase: true }, { is_coinbase: undefined },
    { vout: 1 }, { vout: -1 }, { vout: 4294967295 }, { vout: '0' },
  ]) {
    const tx = structuredClone(child);
    Object.assign(tx.vin[2], change);
    assert.deepEqual(sharedInputs(tx), []);
  }
  assert.deepEqual(sharedInputs({ ...child, txid: undefined }), []);
});

test('malformed fields never become zero values or partial totals', () => {
  assert.equal(dataSize(''), 0);
  assert.equal(dataSize('feF1'), 2);
  for (const value of ['0', 'gg', 0, null, undefined]) assert.equal(dataSize(value), null);
  for (const value of [undefined, null, -1, '3', 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.equal(sumKnown([1, value]), null);
  }
  const tx = structuredClone(child);
  tx.vin[1].prevout = null;
  assert.equal(inputBook(tx), null);
  assert.equal(sharedInputs(tx)[0].bytes, null);
  assert.equal(sharedInputs(tx)[0].amount, null);
  assert.equal(inputBook({ ...child, vout: [{ value: 9029 }] }), null);
});

test('the first disagreement identifies the correct field and edge', () => {
  const [group] = sharedInputs(child);
  assert.equal(firstConflict(group, parent), null);
  assert.equal(firstConflict(group, { ...parent, txid: sourceB }).field, 'txid');
  assert.equal(firstConflict(group, { ...parent, vout: [] }).field, 'prevout');
  for (const [k, value, expected] of [
    ['value', 2, 'value'], ['scriptpubkey', '52', 'scriptPubKey'], ['data', '04', 'data'], ['data', 42, 'data'],
  ]) {
    const mismatch = structuredClone(parent);
    mismatch.vout[0][k] = value;
    const issue = firstConflict(group, mismatch);
    assert.equal(issue.field, expected);
    assert.equal(issue.row.vin, 2);
  }
});

test('block intervals require compatible confirmation and block identities', () => {
  assert.equal(heightGap(parent, child), 0);
  const later = { ...child, status: { ...status, block_height: 445023, block_hash: sourceB } };
  assert.equal(heightGap(parent, later), 4);
  assert.equal(heightGap(later, child), null);
  for (const patch of [{ block_hash: sourceB }, { confirmed: false }, { block_time: 0 }, { block_height: 445020 }]) {
    assert.equal(heightGap(parent, { ...child, status: { ...status, ...patch } }), null);
  }
});
