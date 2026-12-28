import test from 'node:test';
import assert from 'node:assert/strict';
import { holderMatches, holderSlice } from '../src/app/components/cat20-token/holder-slice.ts';

const rows = Array.from({ length: 27 }, (_, i) => ({
  address: 'bfe9' + (i + 1).toString(16).padStart(60, '0'),
  rank: i + 1,
  balance: (9007199254740993000n - BigInt(i)).toString(),
  percentage: 2,
}));
const filter = query => holderSlice(rows, query, 1, 10, false);
const ranks = query => filter(query).visible.map(row => row.rank);

test('CAT20 rank controls isolate selection without reordering all loaded holders', () => {
  const range = holderSlice(rows, '', 3, 7, false);
  assert.deepEqual(range.visible, rows);
  assert.deepEqual(range.selected, rows.slice(2, 7));
  assert.equal(range.share, 10);
  assert.deepEqual(holderSlice(rows, ' ', 3, 7, true).visible, rows.slice(2, 7));
});
test('CAT20 holder ranges accept single ranks, full-width digits and cross-page intervals', () => {
  assert.deepEqual(ranks('2'), [2]);
  assert.deepEqual(ranks('＃２－＃４'), [2, 3, 4]);
  assert.deepEqual(ranks(' #24 – #27 '), [24, 25, 26, 27]);
  assert.deepEqual(ranks('25—26'), [25, 26]);
});
test('CAT20 invalid or partially loaded ranks never report a subtotal', () => {
  for (const query of ['#0', '0-3', '7–4', '#10–', '#20-28', '##', '#1 2', '#3.14', '#9007199254740993']) {
    const group = filter(query);
    assert.equal(group.invalid, true, query);
    assert.deepEqual(group.visible, []);
    assert.equal(group.share, null);
  }
  assert.equal(filter('no-match').invalid, false);
});
test('CAT20 loaded holder matching preserves Base58 case and hex identity', () => {
  const address = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
  assert.ok(holderMatches(address, '1Boat'));
  assert.ok(!holderMatches(address, '1boat'));
  assert.ok(holderMatches(address, '1Boat…tpyT'));
  assert.ok(!holderMatches(address, '1Boat…tpyt'));
  assert.deepEqual(ranks('BFE9…000A'), [10]);
  assert.deepEqual(ranks('bfe90...001b'), [27]);
  assert.deepEqual(ranks('BFE9…'), []);
  assert.deepEqual(ranks('…000a'), []);
  assert.deepEqual(ranks('BFE9…0…000a'), []);
  assert.deepEqual(ranks(rows[2].address.toUpperCase()), [3]);
  const allDigits = [{ ...rows[0], address: '2'.repeat(64) }];
  assert.deepEqual(holderSlice(allDigits, '2'.repeat(64), 1, 1, false).visible, allDigits);
});
test('CAT20 selected balances retain base units beyond Number.MAX_SAFE_INTEGER', () => {
  assert.equal(filter('#1–3').raw, '27021597764222978997');
  assert.equal(filter('bfe9').raw, '243194379878006810649');
});
test('CAT20 missing or contradictory shares keep balances and ranks visible', () => {
  const pair = [{...rows[0], percentage: null}, rows[1]];
  const missing = holderSlice(pair, '', 1, 2, false);
  assert.equal(missing.raw, '18014398509481985999');
  assert.equal(missing.share, null);
  assert.equal(missing.missing, true);
  pair[0].percentage = 99;
  const conflict = holderSlice(pair, '', 1, 2, false);
  assert.equal(conflict.missing, false);
  assert.equal(conflict.share, null);
  assert.equal(conflict.raw, missing.raw);
  pair[0].percentage = 98.00000000000001;
  assert.equal(holderSlice(pair, '', 1, 2, false).share, 100);
});
test('CAT20 tiny positive shares remain distinct from zero', () => {
  const tiny = [{...rows[0], percentage: 0.000003}];
  assert.equal(holderSlice(tiny, '', 1, 1, true).share, 0.000003);
  tiny[0].percentage = 0;
  assert.equal(holderSlice(tiny, '', 1, 1, true).share, 0);
});
