import test from 'node:test';
import assert from 'node:assert/strict';
import { matchingPools, poolIndex, prefixAddresses, sharedTokenLabels } from '../src/app/components/search-form/suggestion-list.ts';

test('one token with the same ticker and name still gets a compact ID', () => {
  assert.deepEqual([...sharedTokenLabels([
    { tokenId: '1', name: 'CAT', symbol: 'cat' },
    { tokenId: '2', name: 'CATS', symbol: '' },
    { tokenId: '3', name: 'CATER', symbol: '' },
  ])], []);
});

test('only distinct tokens sharing a name or ticker need full IDs', () => {
  const shared = sharedTokenLabels([
    { tokenId: '1', name: 'CAT', symbol: 'ONE' },
    { tokenId: '2', name: 'Two', symbol: ' cat ' },
    { tokenId: '3', name: 'Three', symbol: 'CAT' },
    { tokenId: '4', name: 'Four', symbol: 'FOUR' },
  ]);
  assert.deepEqual([...shared], ['1', '2', '3']);
});

test('pool aliases match by either display name without duplicating a route', () => {
  const pools = poolIndex([{ slug: 'bitcoinindia', name: 'Bitcoin India' }, { slug: 'bitcoinindia', name: 'BitcoinIndia' }]);
  for (const word of ['bitcoin', 'bitcoinindia', 'bitcoin india']) {
    const results = matchingPools(pools, word, true);
    assert.equal(results.length, 1);
    assert.equal(results[0].slug, 'bitcoinindia');
  }
  assert.equal(matchingPools(pools, 'bitcoin india', true)[0].name, 'Bitcoin India');
});

test('a pool query ranks exact, prefix and substring matches, limiting unique destinations', () => {
  const rows = Array.from({ length: 19 }, (_, i) => ({ slug: 'mining-' + i, name: 'A pool ' + i }));
  rows.push({ slug: 'start', name: 'Pool Star' }, { slug: 'exact', name: 'Pool' });
  assert.equal(matchingPools(rows, 'pool', true).length, 8);
  assert.deepEqual(matchingPools(rows, 'pool', true).slice(0, 2).map(r => r.slug), ['exact', 'start']);
  assert.equal(matchingPools(rows, 'start', true).length, 1);
  assert.equal(matchingPools(rows, 'start', false).length, 0);
  assert.equal(rows[0].slug, 'mining-0');
});

test('invalid pool fields fail only the directory instead of producing an unsafe link', () => {
  for (const rows of [{}, [null], [{ name: 'ok', slug: '../' }], [{ name: ' ', slug: 'p' }], [{ name: 1, slug: 'x' }]]) {
    assert.throws(() => poolIndex(rows));
  }
  assert.deepEqual(poolIndex([]), []);
});

test('address prefix results are checked by network and case before navigation', () => {
  const valid = s => /^(1A|bc1q)/i.test(s);
  assert.deepEqual(prefixAddresses(['BC1QAA', 'bc1qaa'], 'BC1', valid), ['bc1qaa']);
  assert.deepEqual(prefixAddresses(['1Ab', '1AB', '1Ab'], '1A', valid), ['1Ab', '1AB']);
  assert.deepEqual(prefixAddresses([], 'bc1', valid), []);
  for (const bad of [null, false, ['tb1q'], ['1A'], [1], [['bc1qa']]]) {
    assert.throws(() => prefixAddresses(bad, 'bc', valid));
  }
  assert.throws(() => prefixAddresses(['1Ab'], '1a', valid));
});
