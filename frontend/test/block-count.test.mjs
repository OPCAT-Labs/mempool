import test from 'node:test';
import assert from 'node:assert/strict';
import { recordCount, userTxCount, blockTotal, blockFees, blockMetricTotal } from '../src/app/shared/block-count.ts';
import { csvCell } from '../src/app/components/block/save-csv.ts';

const blocks = counts => counts.map(tx_count => Object.freeze({ tx_count }));

test('an empty block has one system record and no user transactions', () => {
  const empty = blocks([1, 1, 1, 1, 1, 1]);
  assert.equal(blockTotal(empty), 0);
  assert.equal(blockTotal(empty, true), 6);
  assert.equal(userTxCount(empty[0]), 0);
  assert.equal(recordCount(empty[0]), 1);
});
test('only position zero is excluded, independent of fees, without changing the raw count', () => {
  const main = blocks([4, 15, 15, 11, 27, 4]);
  assert.deepEqual(main.map(userTxCount), [3, 14, 14, 10, 26, 3]);
  assert.equal(blockTotal(main), 70);
  assert.equal(blockTotal(main, true), 76);
  assert.deepEqual(main.map(recordCount), [4, 15, 15, 11, 27, 4]);
  assert.equal(blockTotal(blocks([1, 2, 8])), 8);
});
test('missing, malformed and unsafe counts never look like empty blocks or partial totals', () => {
  for (const n of [null, undefined, -1, 0, NaN, Infinity, 1.2, '1', Number.MAX_SAFE_INTEGER + 1]) {
    const rows = blocks([2, n]);
    assert.equal(userTxCount(rows[1]), null);
    assert.equal(recordCount(rows[1]), null);
    assert.equal(blockTotal(rows), null);
    assert.equal(blockTotal(rows, true), null);
  }
  assert.equal(blockTotal([]), null);
  assert.equal(blockTotal(null), null);
  assert.equal(blockTotal([null]), null);
  assert.equal(blockTotal(blocks([Number.MAX_SAFE_INTEGER, 3])), null);
  assert.equal(blockTotal(blocks([Number.MAX_SAFE_INTEGER, 1]), true), null);
});

test('block fees preserve zero and exact satoshis without coercing missing or malformed values', () => {
  for (const totalFees of [0, 123, Number.MAX_SAFE_INTEGER]) {
    assert.equal(blockFees(Object.freeze({ extras: Object.freeze({ totalFees }) })), totalFees);
  }
  for (const block of [null, undefined, {}, { extras: null }, { extras: {} }]) {
    assert.equal(blockFees(block), null);
  }
  for (const totalFees of [-3, 12.75, '7711', { value: 1 }, [], null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(blockFees({ extras: { totalFees } }), null);
  }
});

test('block metrics do not report partial, fractional or rounded totals', () => {
  assert.equal(blockMetricTotal([0, 0]), 0);
  assert.equal(blockMetricTotal([0, 2, 100]), 102);
  assert.equal(blockMetricTotal([Number.MAX_SAFE_INTEGER, 0]), Number.MAX_SAFE_INTEGER);
  for (const values of [[], [1, null], [1, -1], [0.5, 0.5], [Number.MAX_SAFE_INTEGER, 1]]) {
    assert.equal(blockMetricTotal(values), null);
  }
});

test('CSV keeps usable block cells and blanks invalid amounts and untrusted field types', () => {
  const bad = { tx_count: '4', extras: { totalFees: { value: 123 } } };
  assert.deepEqual([recordCount(bad), userTxCount(bad), blockFees(bad), {}, [], true, NaN, Infinity].map(csvCell),
    Array(8).fill(''));
  const good = { tx_count: 1, extras: { totalFees: 0 } };
  assert.deepEqual([recordCount(good), userTxCount(good), blockFees(good)].map(csvCell), ['1', '0', '0']);
  assert.equal(csvCell('000123'), '"000123"');
  assert.equal(csvCell(' =a,"b"'), '"\' =a,""b"""');
  assert.equal(csvCell(-0.25), '-0.25');
});
