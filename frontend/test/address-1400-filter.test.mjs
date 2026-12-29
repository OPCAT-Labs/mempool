import assert from 'node:assert/strict';
import test from 'node:test';
import { filterHoldings, journalFilter, ageBounds } from '../src/app/components/address/address-filters.ts';

const rows = [
  { id: 'ab'.repeat(32) + '_1', hash: 'cd'.repeat(32), name: 'Blue Moon', symbol: 'M' },
  { id: 'ee'.repeat(32) + '_2', hash: 'ff'.repeat(32), name: 'Green Moon', symbol: 'MS' },
];

test('address holdings match ticker notation and full-width symbols, without prefix collisions', () => {
  assert.deepEqual(filterHoldings(rows, '　＄Ｍ '), [rows[0]]);
  assert.deepEqual(filterHoldings(rows, '$'), []);
  assert.equal(filterHoldings(rows, '  '), rows);
});
test('holdings allow multiple identity clues across the same row', () => {
  assert.deepEqual(filterHoldings(rows, 'MOON　_cd'), []);
  assert.deepEqual(filterHoldings(rows, 'MOON cdcd _1'), [rows[0]]);
  assert.deepEqual(filterHoldings(rows, 'green cdc'), []);
});
test('height filters are inclusive, reversible and preserve block zero', () => {
  assert.deepEqual(journalFilter(' ＃２５０至＃０ '), { search: '#250至#0', low: 0, high: 250 });
  assert.equal(journalFilter('#１２').high, 12);
  assert.equal(journalFilter('#12–16').low, 12);
  assert.equal(journalFilter('120').low, undefined);
  assert.equal(journalFilter('#10-5suffix').high, undefined);
});
test('paste labelled or full-width transaction and output references', () => {
  const id = 'ab'.repeat(32);
  assert.equal(journalFilter('交易 ID： ' + id).search, id);
  assert.equal(journalFilter(' TXID：0x' + id.toUpperCase() + ' : ０１ ').search, id + ':1');
  assert.equal(journalFilter(id + ':000').search, id + ':0');
  assert.equal(journalFilter('abcd:0').search, 'abcd:0');
  assert.equal(journalFilter('txid:').search, 'txid:');
});
test('lifetime filtering respects one-sided bounds, including zero, and rejects invalid ages', () => {
  assert.deepEqual(ageBounds('', '０', 4), ['0','0']);
  assert.deepEqual(ageBounds(' ２ ', '', 4), ['2','4']);
  assert.equal(ageBounds('4', '3', 10), null);
  assert.equal(ageBounds('9', '', 4), null);
  for (const invalid of ['-4','3.2','1e2','x','Infinity','9007199254740992']) {
    assert.equal(ageBounds('1', invalid, 8), null);
  }
});
