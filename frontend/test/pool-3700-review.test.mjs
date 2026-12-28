import assert from 'node:assert/strict';
import test from 'node:test';
import { poolReview, poolDelta, poolCsv } from '../src/app/components/pool/pool-review.ts';
import { loadedBlocks, poolPage } from '../src/app/components/pool/pool-data.ts';

const row = (height, transactions, feeSat, bytes) => ({
  height, transactions, feeSat, bytes, id:height.toString(16).padStart(64,'0'), time: 1720000000000, candidate:null,
});
const rows=[row(3010,4,'9007199254740993',300),row(3008,0,'0',100),row(3007,2,'9007199254740992',null),row(3005,null,'12',200),row(3003,2,null,400)];
const heights = rows => rows.map(r=>r.height);
const query = term => heights(loadedBlocks(rows,'all',term).rows);
test('grouped heights and inclusive ranges work in either direction and preserve sparse data',()=>{
  assert.deepEqual(query('＃３，００７'), [3007]);
  for (const term of ['#3005–#3008','3008 - 3005','3,005 .. 3,008','３００５～３００８','3008至3005']) {
    assert.deepEqual(query(term),[3008,3007,3005]);
  }
  assert.deepEqual(query(' # 3005 '), [3005]);
  assert.deepEqual(query(' #3005 - #3005 '),[3005]);
});
test('broken ranges and unsafe grouped heights match nothing',()=>{
  for (const term of ['#-1','3,005-','--','3,00,5','3,00-3,005','0-9007199254740993','3003-3005-3007']) {
    assert.deepEqual(query(term),[]);
  }
});
test('missing fee or transaction count does not imply an empty block',()=>{
  assert.deepEqual(heights(loadedBlocks(rows,'missing','').rows), [3005,3003]);
  assert.deepEqual(heights(loadedBlocks(rows,'empty','').rows), [3008]);
  assert.deepEqual(heights(loadedBlocks(rows,'missing','#3005–3010').rows),[3005]);
});
test('cost sort uses exact integers, places missing values last, and leaves the page cursor untouched',()=>{
  const before = heights(rows);
  assert.deepEqual(heights(poolReview(rows,'feeSat',false).sorted),[3010,3007,3005,3008,3003]);
  assert.deepEqual(heights(poolReview(rows,'feeSat',true).sorted),[3008,3005,3007,3010,3003]);
  assert.deepEqual(heights(rows),before);
});
test('byte and user transaction sorts preserve ties in height order',()=>{
  assert.deepEqual(heights(poolReview(rows,'transactions',true).sorted),[3008,3007,3003,3010,3005]);
  assert.deepEqual(heights(poolReview(rows,'bytes',false).sorted),[3003,3010,3005,3008,3007]);
  assert.deepEqual(heights(poolReview(rows,'height',true).sorted),[3003,3005,3007,3008,3010]);
});
test('partial readings keep coverage counts separate from ordinary totals',()=>{
  const v=poolReview(rows,'height',false);
  assert.deepEqual([v.knownFees,v.knownTxs,v.bytes],[18014398509481997n,8n,1000n]);
  assert.deepEqual([v.missingFees,v.missingTxs,v.missingBytes,v.empty],[1,1,1,1]);
  const all=loadedBlocks(rows,'all','');
  assert.deepEqual([all.transactions,all.fees],[null,null]);
});
test('fees compare exactly even above safe number range',()=>{
  assert.equal(poolDelta(rows[0].feeSat,rows[2].feeSat),-1n);
  assert.equal(poolDelta(rows[2].feeSat,rows[0].feeSat),1n);
  assert.equal(poolDelta(0,'0'),0n);
  assert.equal(poolDelta(0,null),null);
  assert.equal(poolDelta(null,1),null);
});
test('CSV distinguishes zero, missing, large integers and network',()=>{
  const text = poolCsv(rows,'testnet','unknown').split('\r\n');
  assert.equal(text.length,6);
  assert.match(text[1],/^testnet,unknown,3010,.*Z,4,9007199254740993,300,$/);
  assert.match(text[2],/Z,0,0,100,$/);
  assert.match(text.at(-1),/Z,2,,400,$/);
  assert.throws(()=>poolCsv(rows,'testnet','=active'));
});
test('an overlapping response cannot swap block IDs at a previously loaded height',()=>{
  const conflict={...rows[4],id:'a'.repeat(64)};
  assert.throws(()=>poolPage([conflict],3003,rows),/Conflicting/);
  assert.throws(()=>poolPage([{...conflict,height:3008}],3003,rows),/Conflicting/);
  assert.deepEqual(poolPage([rows[4],row(3002,0,'0',100)],3003,rows).map(x=>x.height),[3002]);
});
