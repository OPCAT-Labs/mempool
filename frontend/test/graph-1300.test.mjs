import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageWidth, blockNumber, chronological, durationLabels, flowWindow, legendVisibility, measurement, rangeCaption } from '../src/app/components/graphs/graph-series.ts';

test('Graph time buckets keep distinct blocks from the same second and do not mutate the payload', () => {
  const rows = [{ timestamp: 2 }, null, {timestamp: 1, id: 1}, {timestamp: 1, id: 2}, {timestamp: 8640000000001}, {timestamp: -4}, {timestamp: "42"}];
  assert.deepEqual(chronological(rows), [rows[2], rows[3], rows[0]]);
  assert.equal(rows[0].timestamp, 2);
});
test('Fractional fees are real, malformed values are missing', () => {
  assert.deepEqual([0, .1, -1, null, NaN, '1', Infinity].map(measurement), [true, true, false, false, false, false, false]);
});
test('Only genuine block heights are valid direct targets', () => {
  assert.deepEqual([0, 20, -1, null, '3', 2.1, Number.MAX_SAFE_INTEGER + 1].map(blockNumber), [0, 20, null, null, null, null, null]);
});
test('Corrupt or hidden legends do not make a chart disappear', () => {
  const defaults = { Min: true, Max: false };
  for (const value of [null, ']','{"Min":false}', '{"Min":"true"}']) {
    assert.deepEqual(legendVisibility(value, defaults), defaults);
  }
  assert.deepEqual(legendVisibility('{"Min":false,"Max":true,"extra":true}', defaults), {Min:false, Max:true});
});
test('The chart and its average key use the same sample width', () => {
  assert.deepEqual([3,10,79,88,120].map(averageWidth), [10,10,10,11,15]);
});
test('Interval names distinguish months and minutes in all supported locales', () => {
  assert.equal(durationLabels('en-US',['1m'])['1m'], '1 month');
  assert.match(durationLabels('zh',['3m'])['3m'], /月/);
  assert.match(durationLabels('ja',['24h'])['24h'], /時間/);
});
test('Display the graph ceiling only when a positive median actually caps a spike', () => {
  assert.equal(flowWindow([1, 2, 3, 100]), 10);
  assert.equal(flowWindow([0, 0, 12]), null);
  assert.equal(flowWindow([1, 2, 3]), null);
});
test('Axis captions reflect historical samples, including midnight', () => {
  const yesterday = new Date(2023, 11, 29, 22).getTime();
  const today = new Date(2023, 11, 30, 1).getTime();
  assert.equal(rangeCaption('en-US', yesterday, today), '12/29/2023 – 12/30/2023');
  assert.equal(rangeCaption('en-US', today, today), '12/30/2023');
});
