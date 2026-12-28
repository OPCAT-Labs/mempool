import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyHashrates, compareHashrates, displayHashrate, hashrateScale } from '../src/app/shared/hashrate-share.ts';

test('24h hashrate share uses unrounded H/s and converts both display values to EH/s', () => {
  assert.deepEqual(compareHashrates(124.464e18, 843.453e18), {
    local: 124.464, bitcoin: 843.453, ratio: 124.464e18 / 843.453e18,
  });
});

test('missing or invalid BTC data preserves the local estimate without a fabricated percentage', () => {
  for (const bad of [null, undefined, -1, 0, Infinity, NaN, '880']) {
    assert.deepEqual(compareHashrates(125e18, bad), { local: 125, bitcoin: null, ratio: null });
    assert.equal(compareHashrates(bad, 880e18).ratio, null);
  }
});

test('a very small comparison is distinct from zero, and separate estimates are not clamped', () => {
  assert.equal(compareHashrates(1e15, 1e21).ratio, 0.000001);
  assert.equal(compareHashrates(124e18, 100e18).ratio, 1.24);
});

test('a testnet estimate keeps its precision in MH/s without a BTC comparison', () => {
  const sample = compareHashrates(13905124, null);
  const shown = displayHashrate(sample.local);
  assert.equal(shown.unit, 'MH/s');
  assert.equal(shown.value.toFixed(1), '13.9');
  assert.equal(sample.ratio, null);
  assert.deepEqual(hashrateScale(13905124), { hashrateDivider: 1e6, hashrateUnit: 'MH/s' });
});

test('SI boundaries preserve H/s and mainnet EH/s, missing estimates stay absent', () => {
  const units = ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s'];
  for (const [i, unit] of units.entries()) {
    const raw = 1000 ** i;
    assert.equal(displayHashrate(raw / 1e18).unit, unit);
    assert.equal(hashrateScale(raw).hashrateDivider, raw);
  }
  assert.deepEqual(displayHashrate(124.464), { value: 124.464, unit: 'EH/s' });
  for (const bad of [null, undefined, 0, NaN, Infinity, -1]) assert.equal(displayHashrate(bad), null);
});

test('daily rate observations are ordered and unique without mutating the endpoint response', () => {
  const list = [3, 1, 2, 2].map((timestamp, i) => ({ timestamp, avgHashrate: 100 + i }));
  const result = dailyHashrates([null, ...list, { timestamp: 4, avgHashrate: 0 }, { timestamp: -1, avgHashrate: 9 }]);
  assert.deepEqual(result, [list[1], list[3], list[0]]);
  assert.deepEqual(list.map(r => r.timestamp), [3, 1, 2, 2]);
  assert.deepEqual(dailyHashrates(undefined), []);
});
