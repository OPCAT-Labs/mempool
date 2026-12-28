import test from 'node:test';
import assert from 'node:assert/strict';
import {readEntries} from '../src/app/dashboard/tx-index.ts';
import {hasSpendReference} from '../src/app/shared/spend-reference.ts';

const coinbase = {txid:'c'.repeat(64)};
const normal = {txid:'a'.repeat(64), fee:0};

test('the block summary excludes only coinbase and preserves zero fees', () => {
  assert.deepEqual(readEntries([coinbase], 1), []);
  assert.deepEqual(readEntries([coinbase,normal], 2), [normal]);
});
test('invalid counts and incomplete summaries cannot yield a zero total', () => {
  assert.equal(readEntries(null, 1), null);
  assert.equal(readEntries([], 0), null);
  assert.equal(readEntries([coinbase, normal], 1), null);
  assert.equal(readEntries([coinbase, null], 2), null);
});
test('duplicate transaction IDs in any case and malformed IDs invalidate the row', () => {
  for (const txid of [normal.txid.toUpperCase(), 'g'.repeat(64), 'a'.repeat(65), 'c'.repeat(64)]) {
    assert.equal(readEntries([coinbase, normal, {txid, fee:1}], 3), null);
  }
});
test('negative, missing, fractional or unsafe fees are not presented', () => {
  for (const fee of [undefined, null,-1, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(readEntries([coinbase, {...normal, fee}], 2), null);
  }
});
test('negative outspend responses with a reference are contradictory even for input zero', () => {
  assert.equal(hasSpendReference({spent:false}), false);
  assert.equal(hasSpendReference({spent:false,vin:null,txid:null}), false);
  assert.equal(hasSpendReference({spent:false,vin:0}), true);
  assert.equal(hasSpendReference({spent:false,txid:normal.txid}), true);
});
