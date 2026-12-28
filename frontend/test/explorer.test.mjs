// Run with Node 22 or later using node --experimental-strip-types --test test/explorer.test.mjs
import test from 'node:test';
import { parentCoinbase } from '../src/app/shared/parent-coinbase.ts';
import assert from 'node:assert/strict';
import { blockHistory, dailyBlocks, rangeFees, sparkline } from '../src/app/dashboard/explorer-stats.ts';
import { formatTokenAmount } from '../src/app/shared/token-amount.ts';

test('CAT20 base units retain precision, grouping and leading fractional zeros', () => {
  assert.equal(formatTokenAmount('1520489982754', 8), '15,204.89982754');
  assert.equal(formatTokenAmount('18446744073709551615', 8), '184,467,440,737.09551615');
  assert.equal(formatTokenAmount('00000000000001', 8), '0.00000001');
  assert.equal(formatTokenAmount('1230000', 4), '123');
  assert.equal(formatTokenAmount(0, 0), '0');
});

test('unsafe or incomplete asset values stay unknown', () => {
  for (const amount of [undefined, '', '3.1', -1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(formatTokenAmount(amount, 8), '—');
  }
  for (const scale of [undefined, -1, 1.1, 256]) {
    assert.equal(formatTokenAmount('1', scale), '—');
  }
});

const records = [
  { avgHeight: 13, timestamp: 225, avgFees: 1 },
  { avgHeight: 12, timestamp: 155, avgFees: 3 },
  { avgHeight: 11, timestamp: 105, avgFees: 0 },
];

test('mean interval uses height differences and leaves API order intact', () => {
  const history = blockHistory(records);
  assert.equal(history.interval, 60);
  assert.equal(history.fees, 4);
  assert.equal(history.approximate, false);
  assert.equal(records[0].avgHeight, 13);
  assert.deepEqual(blockHistory([...records].reverse()), history);
});

test('missing heights and missing fees are distinguished from a zero-fee block', () => {
  const history = blockHistory([records[0], records[2]]);
  assert.equal(history.interval, 60);
  assert.equal(history.approximate, true);
  assert.equal(blockHistory([records[2], { ...records[0], avgFees: null }]).fees, null);
  assert.equal(blockHistory([]), null);
  assert.equal(blockHistory([records[0]]), null);
  assert.equal(blockHistory([records[0], records[0]]), null);
});

test('testnet size history keeps its timeline and accepts only fees for exactly those blocks', () => {
  const history = blockHistory(records.map((r) => ({ ...r, avgFees: null })));
  const { blocks } = history;
  assert.deepEqual(blocks.map((r) => r.avgHeight), [11, 12, 13]);
  assert.ok(history.intervalLine);
  assert.equal(history.fees, null);
  assert.equal(history.feeLine, '');
  const stats = { startBlock: 11, endBlock: 13, totalFee: '350449', totalReward: 123 };
  assert.equal(rangeFees(blocks, stats), 350449);
  assert.equal(rangeFees(blocks, { ...stats, totalFee: 0 }), 0);
  assert.equal(rangeFees(blocks, { ...stats, startBlock: 10 }), null);
  assert.equal(rangeFees(blocks, { ...stats, endBlock: 14 }), null);
  assert.equal(rangeFees([blocks[0], blocks[2]], stats), null);
  assert.equal(rangeFees([blocks[0], blocks[0], blocks[2]], stats), null);
  for (const totalFee of [null, undefined, false, '', ' ', '-2', '1.5', '1e3', '9007199254740992', -1, 1.5]) {
    assert.equal(rangeFees(blocks, { ...stats, totalFee }), null);
  }
});

test('flat or incomplete sparklines do not produce invalid SVG coordinates', () => {
  assert.equal(sparkline([0, 0]), 'M0.0 16.0L84.0 16.0');
  assert.equal(sparkline([3, Infinity]), '');
  assert.equal(sparkline([2, NaN, 3]), 'M0.0 29.0L84.0 3.0');
});

test('live and stored AuxPoW records expose the same parent script', () => {
  const script = '0320f90e194d696e656420627920416e74506f6f6c203e0037061aba0f5cfabe6d6d' +
    '1376feedbe66d1a175e1669d5a1788e450e2c711d0fc3c993bb37efc82b286411000000000000000';
  assert.equal(parentCoinbase({ auxpowCoinbase: script }), script);
  assert.equal(parentCoinbase({ extras: { coinbaseRaw: script } }), script);
  assert.equal(parentCoinbase({ extras: { coinbaseRaw: script.slice(0, -2) } }), null);
  assert.equal(parentCoinbase({ extras: { coinbaseRaw: script.slice(0, -16) + '0300000000000000' } }), null);
  assert.equal(parentCoinbase({ extras: { coinbaseRaw: '01020304' } }), null);
  assert.equal(parentCoinbase({}), null);
});

test('daily fees use (end - 24h, end] and preserve same-second blocks at different heights', () => {
  const sample = (avgHeight, timestamp, avgFees) => ({ avgHeight, timestamp, avgFees });
  const data = [sample(9, 1000, 40), sample(10, 1001, 0), sample(11, 87400, 1), sample(12, 87400, 5)];
  const day = dailyBlocks([data[3], ...data, data[1]]);
  assert.deepEqual(day.blocks, data.slice(1));
  assert.equal(day.fees, 6);
  assert.equal(day.approximate, false);
  assert.equal(blockHistory(data).fees, 6);
  assert.equal(blockHistory(data).interval, 86399 / 2);
});

test('duplicate heights cannot mask gaps or inflate a total', () => {
  const missing = dailyBlocks([records[0], records[2], records[0]]);
  assert.equal(missing.approximate, true);
  assert.equal(missing.fees, 1);
  assert.equal(dailyBlocks([...records, { ...records[1], avgFees: 5 }]), null);
  assert.equal(dailyBlocks([...records, { ...records[1], timestamp: 151 }]), null);
  const grouped = dailyBlocks([records[0], { ...records[1], avgHeight: 12.5, avgFees: 0.25 }]);
  assert.equal(grouped.fees, 1.25);
  assert.equal(grouped.approximate, true);
});

test('invalid fees suppress the fee total and sparkline without discarding a valid time range', () => {
  for (const avgFees of [-1, Infinity, NaN, null, '3', Number.MAX_SAFE_INTEGER]) {
    const day = blockHistory([records[0], { ...records[1], avgFees }, records[2]]);
    assert.equal(day.fees, null);
    assert.equal(day.feeLine, '');
    assert.equal(day.interval, 60);
  }
  for (const invalid of [{ avgHeight: -1 }, { avgHeight: Infinity }, { timestamp: NaN }, { timestamp: 2 ** 32 }]) {
    assert.equal(dailyBlocks([records[0], { ...records[1], ...invalid }]), null);
  }
});
