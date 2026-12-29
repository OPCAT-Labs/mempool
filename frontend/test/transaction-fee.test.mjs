import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feePerByte, isSystemRecord, totalUserFees, userFee } from '../src/app/shared/transaction-fee.ts';

const system = {vin: [{is_coinbase: true}], fee: 0, size: 180};
const zero = {vin: [{is_coinbase: false}], fee: 0, size: 180};
const paid = {...zero, fee: 9};

test('system record #0 has no transaction fee or fee rate, even for an inconsistent API fee', () => {
  for (const fee of [0, -1, 10, undefined]) {
    const row = {...system, fee};
    assert.equal(isSystemRecord(row), true);
    assert.equal(userFee(row), null);
    assert.equal(feePerByte(row), null);
    assert.equal(totalUserFees([row, paid]), 9);
  }
});
test('zero-fee and positive-fee transactions retain numeric amounts per byte', () => {
  assert.equal(isSystemRecord(zero), false);
  assert.equal(userFee(zero), 0);
  assert.equal(feePerByte(zero), 0);
  assert.equal(userFee(paid), 9);
  assert.equal(feePerByte(paid), 0.05);
  assert.equal(totalUserFees([paid, zero, paid]), 18);
});
test('invalid fee fields, sizes and unsafe totals are unavailable instead of zero', () => {
  assert.equal(userFee(undefined), null);
  assert.equal(feePerByte(null), null);
  for (const n of [-1, NaN, Infinity, null, undefined, 1.5, '9', Number.MAX_SAFE_INTEGER + 1]) {
    const bad = {...paid, fee: n};
    assert.equal(userFee(bad), null);
    assert.equal(feePerByte(bad), null);
    assert.equal(totalUserFees([paid, bad]), null);
    assert.equal(feePerByte({...paid, size:n}), null);
  }
  assert.equal(feePerByte({...zero, size: 0}), null);
  assert.equal(totalUserFees([paid, {...paid,fee:Number.MAX_SAFE_INTEGER}]), null);
});
