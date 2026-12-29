import assert from 'node:assert/strict';
import test from 'node:test';
import { barWidth, columnSummary, transactionShare, validSummary } from '../src/app/dashboard/orbit-layout.ts';

const first = { txid: 'a'.repeat(64), fee: 0, vsize: 100, value: 25 };
const second = { txid: 'b'.repeat(64), fee: 3, vsize: 479, value: 0 };

test('peak navigation spans pages and resolves ties to the first occurrence', () => {
  const rows = [...Array(25).fill(first), second, { ...second, fee: 1 }, second];
  assert.deepEqual(columnSummary(rows, 'fee'), { total: 7, peak: 3, first: 25 });
  assert.deepEqual(columnSummary(rows, 'value'), { total: 625, peak: 25, first: 0 });
  assert.deepEqual(columnSummary(rows, 'vsize'), { total: 3937, peak: 479, first: 25 });
});

test('row bars use the column peak and detail shares use the total', () => {
  assert.equal(barWidth(1, 3), 33.333);
  assert.equal(barWidth(3, 3), 100);
  assert.equal(barWidth(0, 0), 0);
  assert.equal(transactionShare(3, 20), 15);
  assert.equal(transactionShare(1, 3), 33.33);
  assert.equal(transactionShare(0, 3), 0);
  assert.equal(transactionShare(0, 0), null);
  assert.equal(transactionShare(1, 2 ** 53), null);
});

test('a coinbase-only summary is distinguishable from missing or partial data', () => {
  assert.equal(validSummary([first], 1), true);
  assert.equal(validSummary([first, second], 2), true);
  assert.equal(validSummary([first], 2), false);
  assert.equal(validSummary([], 0), false);
  assert.equal(validSummary(null, 1), false);
});

test('duplicate IDs and invalid digits cannot be drawn as distinct transactions', () => {
  for (const txid of [first.txid, first.txid.toUpperCase(), 'c'.repeat(63), 'z'.repeat(64), null]) {
    assert.equal(validSummary([first, { ...second, txid }], 2), false);
  }
});

test('unsafe amounts, invalid fees and zero denominators fail before calculating shares', () => {
  for (const patch of [
    { value: 2 ** 53 },
    { value: -1 },
    { fee: 0.5 },
    { fee: NaN },
    { vsize: 0 },
    { vsize: -1 },
  ]) {
    assert.equal(validSummary([first, { ...second, ...patch }], 2), false);
  }
});
