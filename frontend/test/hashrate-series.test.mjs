import assert from 'node:assert/strict';
import test from 'node:test';
import { hashrateSeries } from '../src/app/shared/hashrate-series.ts';

const rate = (timestamp, avgHashrate = 120e18) => ({ timestamp, avgHashrate });
const change = (time, difficulty) => ({ time, difficulty });

test('preserves adjustments between samples and the latest difficulty with a real timestamp', () => {
  const history = {
    hashrates: [rate(10), rate(20), rate(30)],
    difficulty: Object.freeze([change(9, 1.7e12), change(12, 1.8e12), change(14, 1.9e12), change(20, 2e12)]),
    currentDifficulty: 2.35e12,
  };
  const actual = hashrateSeries(history, 31500);
  assert.deepEqual(actual.difficulty, [
    [9000, 1.7e12], [10000, 1.7e12], [12000, 1.8e12], [14000, 1.9e12],
    [20000, 2e12], [30000, 2e12], [31500, 2.35e12],
  ]);
  assert.deepEqual(hashrateSeries(history, 31500), actual);
});

test('does not project the first testnet observation backwards onto earlier hashrates', () => {
  const history = {
    hashrates: [rate(30, 1.5e7), rate(10, 5e7)],
    difficulty: [change(20, 1)],
    currentDifficulty: 1,
  };
  const actual = hashrateSeries(history, 40000);
  assert.deepEqual(actual.hashrates, [[10000, 5e7], [30000, 1.5e7]]);
  assert.deepEqual(actual.difficulty, [[20000, 1], [30000, 1], [40000, 1]]);
});

test('ignores invalid points, coalesces duplicates and accepts timestamp for difficulty', () => {
  const history = {
    hashrates: [null, rate(2, NaN), rate(3), rate(3, 0), rate(-1), rate(4, -1)],
    difficulty: [null, change(2, 0), change(3, 1), { timestamp: 3, difficulty: 2 }, change(NaN, 1)],
    currentDifficulty: null,
  };
  assert.deepEqual(hashrateSeries(history, 5000), { hashrates: [[3000, 0]], difficulty: [[3000, 2]] });
  assert.deepEqual(hashrateSeries({}, 5000), { hashrates: [], difficulty: [] });
});

test('a current-only sample is not represented as historical data', () => {
  const history = { hashrates: [rate(1), rate(2)], currentDifficulty: 1 };
  assert.deepEqual(hashrateSeries(history, 3000).difficulty, [[3000, 1]]);
  assert.deepEqual(hashrateSeries(history, 2000).difficulty, [[2000, 1]]);
});
