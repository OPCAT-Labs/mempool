import test from 'node:test';
import assert from 'node:assert/strict';
import { targetSpans, knownFee, relativeSize, windowLink } from '../src/app/dashboard/mining-map.ts';

test('consecutive target spans respect gaps and never combine missing targets', () => {
  assert.deepEqual(targetSpans([42, 42, null, null, 42, 41]), [
    { start: 0, width: 2, height: 42 },
    { start: 2, width: 1, height: null },
    { start: 3, width: 1, height: null },
    { start: 4, width: 1, height: 42 },
    { start: 5, width: 1, height: 41 },
  ]);
  assert.deepEqual(targetSpans([]), []);
});

test('only known nonnegative whole satoshis contribute to a total', () => {
  for (const value of [null, undefined, NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(knownFee(value), null);
  for (const value of [0, 1, 79]) assert.equal(knownFee(value), value);
});

test('columns have one zero baseline, without artificial minimum lengths', () => {
  assert.equal(relativeSize(0, 0), 0);
  assert.equal(relativeSize(null, 41), 0);
  assert.equal(relativeSize(1, 100000), 0.001);
  assert.equal(relativeSize(21, 21), 100);
  assert.equal(relativeSize(9, 21), (9 / 21) * 100);
});

test('window permalinks keep locale, height zero and only known metrics', () => {
  const url = (metric) => windowLink('https://example.org', '/zh/', 5, 0, metric);
  assert.equal(url('regular'), 'https://example.org/zh/?at=5&compare=0&metric=regular');
  assert.equal(url('records'), 'https://example.org/zh/?at=5&compare=0&metric=records');
  assert.equal(url('bytes'), 'https://example.org/zh/?at=5&compare=0&metric=bytes');
  assert.equal(url('unknown'), url(null));
  assert.equal(url('debug&watch=1'), url(null));
});

test('a missing OP_CAT block interrupts the bracket even if both targets match', () => {
  assert.deepEqual(targetSpans([42, 42, 42, 42], [15, 14, 11, 10]), [
    { start: 0, width: 2, height: 42 },
    { start: 2, width: 2, height: 42 },
  ]);
});
