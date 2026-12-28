import {test} from 'node:test';
import assert from 'node:assert/strict';
import {savedCount,countKey} from '../src/app/dashboard/count-memory.ts';
import {trackingTotal,selectTracked} from '../src/app/dashboard/tracking-view.ts';
const now=1780000000000;
const store = obj => ({getItem:()=>JSON.stringify(obj)});

test('chain and asset key independently scope public counts',()=>{
  assert.equal(new Set(['','testnet'].flatMap(n=>['CAT20','CAT721'].map(k=>countKey(n,k)))).size,4);
});
test('old, future and malformed local readings are ignored',()=>{
  for (const [dt,total] of [[900000,42],[-1,0],[0,-5],[0,null],[1,2.2],[4,2**53],[1,'42']]){
    assert.equal(savedCount(store({at:now-dt,total}),'sample',now),null);
  }
  assert.deepEqual(savedCount(store({at:now-899999,total:0}),'test',now),{at:now-899999,total:0});
});
test('unavailable browser storage and invalid JSON are non-fatal',()=>{
  for (const driver of [{getItem(){throw new Error('restricted');}},{getItem:()=>'{'}]){
    assert.equal(savedCount(driver,'demo',now),null);
  }
});
const rows=[{txid:'123ABCDE',fee:5,vsize:50},{txid:'abcdef90',fee:0,vsize:75},{txid:'fff0123',fee:10,vsize:84}];
const found=new Map([['123abcde',{id:'first'}],['fff0123',{id:'last'}]]);
test('block selection, subset and mixed-case text search preserve sample order',()=>{
  assert.deepEqual(selectTracked(rows,found,'all','last',''),[rows[2]]);
  assert.deepEqual(selectTracked(rows,found,'matched',null,' 123 '),[rows[0],rows[2]]);
  assert.deepEqual(selectTracked(rows,found,'rest',null,'aBc'),[rows[1]]);
  assert.deepEqual(selectTracked(rows,found,'rest',null,'fff'),[]);
  assert.equal(rows.length,3);
});
test('tracking sum handles zero fees, rejects unsafe totals and missing sizes',()=>{
  assert.equal(trackingTotal(rows,'fee'),15);
  assert.equal(trackingTotal(rows,'vsize'),209);
  assert.equal(trackingTotal([{fee:0}],'fee'),0);
  assert.equal(trackingTotal([{vsize:0}],'vsize'),null);
  assert.equal(trackingTotal([{fee:Number.MAX_SAFE_INTEGER},{fee:1}],'fee'),null);
  assert.equal(trackingTotal([{fee:5},{}],'fee'),null);
});
