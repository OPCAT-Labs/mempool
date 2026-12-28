import test from 'node:test';
import assert from 'node:assert/strict';
import { matchTransactionBatch, ownerHistoryPage } from '../src/app/shared/asset-index.ts';

const hash = n => 'ab' + String(n).padStart(62, '0');
const first = Array.from({ length: 10 }, (_, i) => hash(i));
const tx = txid => ({txid, vin: [], vout: [], status: {confirmed: true}});

test('a capped first address page can be followed by the exact same 10 records of 914', () => {
  const page = ownerHistoryPage({ list: first, total: 914 }, 0, []);
  assert.deepEqual(page, { ids: first, offset: 10, total: 914, blocked: false });
  for (const rows of [first, [], first.map(id => id.toUpperCase())]) {
    const repeat = ownerHistoryPage({ list: rows, total: 914 }, page.offset, page.ids);
    assert.deepEqual(repeat, { ids: [], offset: 10, total: 914, blocked: true });
  }
});

test('retry of a repeated page matches only newly indexed transactions and follows the raw cursor', () => {
  const page = ownerHistoryPage({list:[hash(9), hash(11), hash(11).toUpperCase(), hash(10)], total: 12}, 10, first);
  assert.deepEqual(page, {ids:[hash(11),hash(10)], offset:14, total:12, blocked:false});
  const results = matchTransactionBatch(page.ids, [tx(hash(10)),tx(hash(11).toUpperCase())]);
  assert.deepEqual(results.map(row => row.txid.toLowerCase()), page.ids);
  assert.equal(first.length, 10);
});

test('only a valid empty index can report zero address transactions', () => {
  assert.deepEqual(ownerHistoryPage({total:0, list:[]}, 0, []), { ids:[], total:0, offset:0, blocked:false });
  for (const data of [null, {total:1,list:[]}, {total:[0],list:[]}, {total:1,list:first},
    {total:1,list:[[hash(1)]]}, {total:2,list:[hash(0),'x']}, {total:0.3,list:[]},
    {total:1e20,list:[]}, {total:26,list:Array(26).fill(hash(1))}]) {
    assert.throws(() => ownerHistoryPage(data, 0, []));
  }
  assert.throws(() => ownerHistoryPage({list:[], total:9}, 10, first));
});

test('batch of the expected length still needs valid transactions and exact ids', () => {
  const ids = first.slice(0, 2);
  for (const txs of [[tx(ids[0])], [tx(ids[0]), tx(ids[0])], [tx(ids[0]), tx(hash(42))],
    [tx(ids[0]), null], [tx(ids[0]), {...tx(ids[1]),status:null}], [tx(ids[0]), {...tx(ids[1]),vin:0}]]) {
    assert.throws(() => matchTransactionBatch(ids, txs));
  }
  assert.deepEqual(matchTransactionBatch([], []), []);
});
