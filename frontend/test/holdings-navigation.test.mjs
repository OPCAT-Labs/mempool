import assert from 'node:assert/strict';
import test from 'node:test';
import { holdingsPosition, readHoldingsView } from '../src/app/components/address/holdings-navigation.ts';

const id = i => 'ac'.repeat(32) + '_' + i;
const list = Array.from({ length: 26 }, (_, i) => ({ id: id(i) }));
const view = {
  network: 'testnet', owner: 'Owner', tab: 'cat20', query: ' Group ', page: 2,
  selected: id(12), baseUnits: true, contract: true,
};
const read = value => readHoldingsView(value, 'testnet', 'Owner', 'cat20');

test('only view settings survive re-entry, never balance values or labels', () => {
  assert.deepEqual(read({ ...view, value: '123', name:'OLD', items: list }), view);
  assert.equal(readHoldingsView({ ...view, tab: 'cat721' }, 'testnet', 'Owner', 'cat721').baseUnits, false);
});

test('match the network, exact-case owner and asset type independently', () => {
  for (const changed of [{ network: '' }, { owner: 'owner' }, { tab: 'cat721' }]) {
    assert.equal(read({ ...view, ...changed }), null);
  }
  assert.equal(readHoldingsView({ ...view, tab: 'btc' }, 'testnet', 'Owner', 'btc'), null);
});

test('malformed history is ignored, including out-of-range and malformed IDs', () => {
  for (const bad of [null, undefined, [], 1, 'a', {}]) { assert.equal(read(bad), null); }
  for (const bad of [{ query: false }, {query:'x'.repeat(129)}, { selected: id('01') }, { selected: id(4294967296) },
    { selected: 'x' }, { page: 0 }, { page: 1.2 }, { page: '2' }, { page: Infinity }, { baseUnits: 1 }, { contract: null }]) {
    assert.equal(read({ ...view, ...bad }), null);
  }
});

test('track the selected asset when newer rows move it across pages', () => {
  assert.deepEqual(holdingsPosition(list, view, 10), { page: 2, row: 2, contract: true });
  assert.deepEqual(holdingsPosition(list.slice(8), view, 10), { page: 1, row: 4, contract: true });
  const inserts = Array.from({ length: 8 }, (_, i) => ({ id: id(100+i) }));
  assert.deepEqual(holdingsPosition([...inserts,...list], view, 10), { page: 3, row: 0, contract: true });
});

test('a missing asset clamps the page without selecting an unrelated contract', () => {
  assert.deepEqual(holdingsPosition(list.slice(0,12), view, 10), { page: 2, row: 0, contract: false });
  assert.deepEqual(holdingsPosition(list.slice(0,7), view, 10), { page: 1, row: 0, contract: false });
  assert.deepEqual(holdingsPosition([], view, 10), { page: 1, row: -1, contract: false });
});
