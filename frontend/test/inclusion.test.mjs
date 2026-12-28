import test from 'node:test';
import assert from 'node:assert/strict';
import { nodeReading } from '../src/app/dashboard/inclusion.ts';
import { beforeSpend, afterSpend, traceSpends, spendTotals } from '../src/app/components/block/spend-runs.ts';
import { dimensions } from '../src/app/components/native-assets/bitmap.ts';

const hash = 'ab'.repeat(32);
const blocks = [{ height: 24, id: hash }];

test('node read distinguishes the absence of a status from an explicit unconfirmed result', () => {
  for (const response of [
    null,
    {},
    { confirmed: false, block_time: 0 },
    { confirmed: false, block_hash: hash },
  ]) {
    assert.equal(nodeReading(response, blocks), 'unknown');
  }
  assert.equal(nodeReading({ confirmed: false }, blocks), 'pending');
});
test('an out-of-window claim needs a complete block reference', () => {
  for (const height of [null, undefined, -1, 2.1, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(nodeReading({ confirmed: true, block_hash: hash, block_height: height }, blocks), 'unknown');
  }
  assert.equal(nodeReading({ confirmed: true, block_hash: 'a', block_height: 0 }, blocks), 'unknown');
  assert.equal(
    nodeReading({ confirmed: true, block_hash: 'c'.repeat(64), block_height: 0 }, blocks),
    'reported'
  );
});
test('unmatched rows cannot silently acquire a window match from a different read', () => {
  for (const [block_height, block_hash] of [
    [23, hash.toUpperCase()],
    [24, 'c'.repeat(64)],
    [24, hash],
  ]) {
    assert.equal(nodeReading({ confirmed: true, block_height, block_hash }, blocks), 'conflict');
  }
});
const output = { value: 32, scriptpubkey: '00ab', data: 'abcd' };
function tx(id, parent) {
  return {
    txid: id,
    vin: parent ? [{ txid: parent, vout: 0, prevout: { ...output } }] : [],
    vout: [{ ...output }],
    fee: 1,
    size: 123,
  };
}
test('the same output cannot corroborate two spenders', () => {
  const input = new Map([
    [1, tx('a')],
    [2, tx('b', 'a')],
    [3, tx('c', 'a')],
  ]);
  assert.deepEqual(traceSpends(input), { links: [], excluded: 2 });
});
test('same-block ancestry follows only corroborated earlier references', () => {
  const input = new Map([
    [3, tx('c', 'b')],
    [1, tx('a')],
    [2, tx('b', 'a')],
    [4, tx('d', 'c')],
  ]);
  const { links } = traceSpends(input);
  assert.deepEqual([...beforeSpend(links, 3)], [2, 1]);
  assert.deepEqual([...afterSpend(links, 2)], [3, 4]);
  input.get(2).vin[0].prevout.data = 'abce';
  assert.deepEqual([...beforeSpend(traceSpends(input).links, 3)], [2]);
});
test('missing fees never turn into false zeroes alongside known sizes', () => {
  const input = new Map([
    [1, tx('a')],
    [2, tx('b', 'a')],
  ]);
  input.get(2).fee = undefined;
  assert.deepEqual(spendTotals(input, new Set([1, 2])), { bytes: 246, fee: null });
});
test('file headers must be bounded before rendering', () => {
  const frame = 'ffd8ffc0000b0800c800c801011100ffd9';
  assert.deepEqual(dimensions('image/jpeg', frame), { width: 200, height: 200 });
  assert.equal(dimensions('image/png', frame), null);
  assert.equal(dimensions('image/jpeg', frame.replace('00c8', '1800')), null);
  assert.equal(dimensions('image/jpeg', frame.slice(0, -2)), null);
  assert.equal(dimensions('image/svg+xml', frame), null);
});
test('a matching block without its summary is incomplete, not contradictory', () => {
  const status = { confirmed: true, block_height: 24, block_hash: hash };
  assert.equal(
    nodeReading(status, blocks, () => false),
    'unknown'
  );
  assert.equal(
    nodeReading(status, blocks, () => true),
    'conflict'
  );
  assert.equal(
    nodeReading(status, [], () => false),
    'unknown'
  );
  assert.equal(
    nodeReading({ ...status, block_hash: 'd'.repeat(64) }, blocks, () => false),
    'conflict'
  );
});
