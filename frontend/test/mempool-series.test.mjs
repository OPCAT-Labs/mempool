import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSnapshots, appendLiveSample, feeBands, movingAverage } from '../src/app/shared/mempool-series.ts';

const sample = (added, count = 0, vsizes = [0]) => ({added, count, vsizes, vbytes_per_second: 0});

test('snapshots retain the first full record per second, including real zero counts and interval averages', () => {
  const rows = [sample(102, 14, [122399]), sample(102, 21, [179153]), sample(100), sample(101, 11.6)];
  assert.deepEqual(normalizeSnapshots(Object.freeze(rows)), [rows[0], rows[3], rows[2]]);
});

test('a malformed response is not a zero-sized pool and a broken duplicate does not shadow valid data', () => {
  for (const body of [null, {}, 'bad', [null, {}, sample(1, -1), sample(1, 1, []), sample(2, 1, [NaN])]]) {
    assert.deepEqual(normalizeSnapshots(body), []);
  }
  assert.deepEqual(normalizeSnapshots([sample(9, null), sample(9)]), [sample(9)]);
});

test('live samples replace equal seconds and trim by elapsed time rather than row count', () => {
  const old = [sample(7300), sample(280), sample(100)];
  assert.equal(appendLiveSample(old, sample(7299)), old);
  assert.equal(appendLiveSample(old, null), old);
  assert.deepEqual(appendLiveSample(old, sample(7300, 2)), [sample(7300, 2), ...old.slice(1)]);
  assert.deepEqual(appendLiveSample(old, sample(7360)), [sample(7360), ...old.slice(0, 2)]);
  assert.deepEqual(appendLiveSample(old, sample(14501)), [sample(14501)]);
});

test('volume includes every small high-fee band exactly once, never transaction counts', () => {
  const rows = [sample(8, 71, [400, 20, 11, 0, 1.5]), sample(9)];
  assert.deepEqual(feeBands(rows, 0), [[[8000, 432.5], [9000, 0]]]);
  assert.deepEqual(feeBands(rows, 1), [[[8000, 400], [9000, 0]], [[8000, 32.5], [9000, 0]]]);
});

test('moving average includes the first complete window and cannot see the future', () => {
  const series = [[10, 2], [20, 4], [30, 9], [40, 8]];
  assert.deepEqual(movingAverage(series, 3), [[30, 5], [40, 7]]);
  assert.deepEqual(movingAverage(series, 4), [[40, 5.75]]);
  assert.deepEqual(movingAverage(series, 5), []);
});
