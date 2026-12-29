import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dataBand, dataTarget } from '../src/app/components/block/block-data.ts';

test('Block output data is opt-in and preserves an explicit all view', () => {
  assert.equal(dataTarget([], 12), null);
  assert.deepEqual(dataTarget(['all'], 12), { key: 'all' });
});

test('Canonical regular-transaction positions may identify vout zero', () => {
  assert.deepEqual(dataTarget(['4:0'], 12), { key: '4:0', pos: 4, output: 0 });
  assert.deepEqual(dataTarget(['11'], 12), { key: '11', pos: 11, output: undefined });
  assert.equal(dataTarget(['10:3'], 12).output, 3);
});

test('Reject coinbase, out-of-bounds, malformed, and repeated positions', () => {
  for (const key of ['', '0', '0:0', '12', '04', '4:01', '4:', '+4', ' 4', '4 ', '4.0', '4:-1', '4:0:0', '4:1234567890', '4e0', '4\n']) {
    assert.equal(dataTarget([key], 12).invalid, true, key);
  }
  assert.equal(dataTarget(['4', '4'], 12).invalid, true);
  assert.equal(dataTarget(['all', '4'], 12).invalid, true);
  assert.equal(dataTarget(['1'], 1).invalid, true);
});

test('Byte bands have no overlap at 0, 256 or 512', () => {
  assert.deepEqual([0, 1, 255, 256, 511, 512, 10000].map(dataBand), [0, 1, 1, 2, 2, 3, 3]);
});

test('Malformed sizes are never treated as empty data', () => {
  for (const size of [-1, Infinity, NaN, 1.5, '0', null, 2 ** 53]) {
    assert.equal(dataBand(size), -1);
  }
});
