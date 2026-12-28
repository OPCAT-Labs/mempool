import test from 'node:test';
import assert from 'node:assert/strict';
import { mintedUnits, tokenUnits, tokenHolderRows, tokenHistoryPage } from '../src/app/shared/asset-index.ts';
import { formatTokenAmount } from '../src/app/shared/token-amount.ts';

const id = i => 'ab' + String(i).padStart(62,'0');
const holder = (i, balance = '1') => ({address: id(i), balance, rank:i+1, percentage:1});
const page = (ids, total, prior = [], offset = prior.length) => tokenHistoryPage({txs:ids.map(id), total}, offset, prior.map(id));

test('index offsets advance by raw rows even when the same CAT20 transaction appears three times', () => {
  const a = page([0,1,2,3,3,4], 8);
  assert.deepEqual(a, { ids:[0,1,2,3,4].map(id), total:8, offset:6, more:true, duplicates:true });
  const b = page([4,5,5,6], 8, [0,1,2,3,4], a.offset);
  assert.deepEqual(b, { ids:[5,6].map(id), total:8, offset:10, more:false, duplicates:true });
  assert.equal(page([],0).more,false);
  assert.equal(page([0,1,2,3,4,5],6).more,false);
  assert.deepEqual(tokenHistoryPage({txs:[id(1),id(1).toUpperCase()], total:1},0,[]).ids,[id(1)]);
});

test('CAT20 pagination does not commit invalid index slices', () => {
  for (const data of [null, {}, {txs:[],total:1}, {txs:[id(1)],total:4}, {txs:[id(1)],total:0},
    {txs:['bad'],total:1}, {txs:[[id(1)]],total:1}, {txs:[],total:-1}, {txs:[],total:0.5},
    {txs:[0,1,2,3,4,5,6].map(id),total:7}]) {
    assert.throws(() => tokenHistoryPage(data,0,[]));
  }
  assert.throws(() => page([6],6,[0,1,2,3,4,5]));
});

test('CAT20 rankings reject repeats across pages without mutating the existing list', () => {
  const prior = Array.from({length:25},(_,i)=>holder(i));
  for (const row of [{...holder(25),address:id(2).toUpperCase()}, holder(25, ['4']),
    {...holder(25),address:'m'+'a'.repeat(33)},holder(3), holder(25,'-2')]) {
    assert.throws(() => tokenHolderRows({total:26,holders:[row]},prior,false));
  }
  assert.deepEqual(tokenHolderRows({total:26,holders:[holder(25)]},prior,false),[holder(25)]);
  assert.equal(prior.length,25);
  assert.equal(tokenHolderRows({total:1,holders:[{...holder(0),percentage:'7'}]},[],true)[0].percentage,null);
});

test('CAT20 amounts never convert an array, a rounded number or conflicting aliases into a valid quantity', () => {
  for (const v of [[], ['123'], {}, false, true, -1, 0.1, '1.5', Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(tokenUnits(v), null);
    assert.equal(formatTokenAmount(v,8),'—');
  }
  assert.equal(mintedUnits({amount:'12',totalMintedAmount:'13'}),null);
  assert.equal(mintedUnits({amount:'12',totalMintedAmount:'12'}),'12');
  assert.equal(mintedUnits({amount:'0'}),'0');
  assert.equal(mintedUnits({totalMintedAmount:'999999999999999999999'}),'999999999999999999999');
});
