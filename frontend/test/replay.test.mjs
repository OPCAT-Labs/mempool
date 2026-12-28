import assert from 'node:assert/strict';
import test from 'node:test';
import { replayRange } from '../src/app/dashboard/replay-range.ts';

const rows = [
  { avgHeight: 40, avgFees: 11, timestamp: 120 },
  { avgHeight: 41, avgFees: 0, timestamp: 145 },
  { avgHeight: 42, avgFees: 3, timestamp: 139 },
];

test('replay counts both endpoints in either order and retains timestamps', () => {
  const result = { start: 40, end: 42, count: 3, seconds: 19, fees: 14 };
  assert.deepEqual(replayRange(rows, 0, 2), result);
  assert.deepEqual(replayRange(rows, 2, 0), result);
  assert.equal(replayRange(rows, 1, 2).seconds, -6);
  assert.deepEqual(replayRange(rows, 1, 1), { start: 41, end: 41, count: 1, seconds: 0, fees: 0 });
});

test('replay never extrapolates fees across an absent, duplicate or invalid sample', () => {
  assert.equal(replayRange([rows[0], rows[2]], 0, 1).fees, null);
  assert.equal(replayRange([rows[0], rows[0]], 0, 1).fees, null);
  for (const avgFees of [null, undefined, -1, NaN, 0.5, Number.MAX_SAFE_INTEGER]) {
    assert.equal(replayRange([rows[0], { ...rows[1], avgFees }], 0, 1).fees, null);
  }
});

test('incomplete fees outside a selection do not affect it', () => {
  const missing = [{ ...rows[0], avgFees: null }, ...rows.slice(1)];
  assert.equal(replayRange(missing, 2, 1).fees, 3);
});

test('replay rejects empty and out of range selections', () => {
  assert.equal(replayRange([], 0, 0), null);
  for (const boundary of [-1, 0.2, 3, NaN, Infinity]) {
    assert.equal(replayRange(rows, boundary, 1), null);
    assert.equal(replayRange(rows, 1, boundary), null);
  }
});
