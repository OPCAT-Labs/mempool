import assert from 'node:assert/strict';
import test from 'node:test';
import { activityCsv, activityMetrics, activityPeaks } from '../src/app/components/mempool-block/activity-peaks.ts';

const sample = (added, count = 0, total_fee = 0, mempool_byte_weight = 0) =>
  Object.freeze({ added, count, total_fee, mempool_byte_weight, vsizes: [0], vbytes_per_second: 0 });

test('invalid timestamps and missing samples cannot create a zero reading or move the window', () => {
  const invalid = [0, -1, 1.2, '1', NaN, Infinity, 1798296841000, 8640000000001].map(time => sample(time, 98));
  invalid.push(null, {}, sample(200, -1, null, '20'));
  for (const rows of [null, {}, '', [], invalid]) {
    assert.deepEqual(activityMetrics(rows, 300), { count: null, total_fee: null, mempool_byte_weight: null });
    assert.equal(activityCsv(rows), '');
  }
  const stats = activityPeaks([...invalid, sample(100)], 'count', 300);
  assert.equal(stats.end, 100);
  assert.equal(stats.max, 1);
  assert.equal(stats.peak, 23);
  assert.equal(stats.bars[23].sample.count, 0);
  assert.equal(stats.bars[22].sample, null);
  for (const step of [0, -1, 2.5, NaN, Infinity, '300', Number.MAX_SAFE_INTEGER]) {
    assert.equal(activityPeaks([sample(100)], 'count', step), null);
  }
});

test('each 2h and 24h observation belongs to exactly one open-left, closed-right interval', () => {
  const end = 1798296841;
  for (const step of [300, 3600]) {
    const start = end - 24 * step;
    const rows = [sample(start, 999), sample(start - 1, 998)];
    for (let i = 0; i < 24; i++) {
      rows.push(sample(start + i * step + 1, i), sample(start + (i + 1) * step, i + 1));
    }
    const stats = activityPeaks(Object.freeze(rows.reverse()), 'count', step);
    assert.equal(stats.end, end);
    assert.equal(stats.peak, 23);
    assert.equal(stats.max, 24);
    assert.equal(stats.bars.length, 24);
    for (const [i, bar] of stats.bars.entries()) {
      assert.equal(bar.start, start + i * step);
      assert.deepEqual(bar.observations.map(s => s.added), [bar.start + 1, bar.start + step]);
      assert.equal(bar.sample, bar.observations[1]);
    }
  }
});

test('same-second readings keep order, mark ambiguity, and never mix metrics from separate snapshots', () => {
  const a = sample(201, 4, 17, 400);
  const b = sample(201, 9, 1, 100);
  const c = sample(200, 2, 4, 888);
  const rows = Object.freeze([a, b, a, c]);
  const group = activityMetrics(rows, 300);
  for (const [field, selected] of [['count', b], ['total_fee', a], ['mempool_byte_weight', c]]) {
    const series = group[field];
    assert.deepEqual(series, activityPeaks(rows, field, 300));
    const bar = series.bars[series.peak];
    assert.deepEqual(bar.duplicateTimes, new Set([201]));
    assert.deepEqual(bar.observations, [c, a, b, a]);
    assert.equal(bar.sample, selected);
    assert.equal(series.max, selected[field]);
  }
});

test('a broken metric leaves a gap and does not shift other metrics or expose malformed companion data', () => {
  const rows = [sample(10000, 1, 7, 44), sample(10300, 3, -4, 1.5), sample(3100, 85, 47, 12)];
  for (const invalid of [null, NaN, Infinity, -1, '500', 2.1, Number.MAX_SAFE_INTEGER + 1]) {
    const group = activityMetrics([...rows, sample(10301, 4, invalid, invalid)], 300);
    assert.deepEqual(Object.values(group).map(series => series.end), [10301, 10301, 10301]);
    assert.equal(group.count.max, 4);
    assert.equal(group.total_fee.max, 7);
    assert.equal(group.total_fee.bars[23].sample, null);
    assert.equal(group.mempool_byte_weight.bars[23].sample, null);
    assert.equal(group.count.bars[23].sample.total_fee, null);
    assert.equal(group.count.bars[23].sample.mempool_byte_weight, null);
  }
  assert.equal(activityMetrics([sample(3100, 7), sample(10300, null, 9)], 300).count, null);
});

test('UTC interval CSV preserves real zeros, repeated readings and byte conversion and blanks invalid fields', () => {
  const rows = [sample(2, 1, -8, 13), sample(1), sample(2, '=1+2', 7, null), sample(1e15), null];
  assert.equal(activityCsv(rows), [
    'timestamp_utc,transactions,bytes,fees_sat',
    '1970-01-01T00:00:01.000Z,0,0,0',
    '1970-01-01T00:00:02.000Z,1,3.25,',
    '1970-01-01T00:00:02.000Z,,,7',
  ].join('\r\n'));
});
