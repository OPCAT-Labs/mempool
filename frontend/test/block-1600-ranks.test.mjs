import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankedRecords,recordSearch,rankSummary} from '../src/app/components/block/record-ranking.ts';

const original = [[1000,0],[110,4],[110,2],[5000,3]].map(([vsize,fee],i) => ({txid:(i+1).toString(16).repeat(64),vsize,fee}));
const rows=rankedRecords(original,'size');
const search=q=>recordSearch(rows,'0'.repeat(64),q);
const indices=matches=>matches.map(m=>m.position);

test('sorting in either direction preserves block order in ties',()=>{
  assert.deepEqual(indices(rows),[4,1,2,3]);
  assert.deepEqual(indices(rankedRecords(original,'size',true)),[2,3,1,4]);
  assert.deepEqual(indices(rankedRecords(original,'position',true)),[1,2,3,4]);
  assert.deepEqual(indices(rankedRecords(original,'position',false)),[4,3,2,1]);
  assert.deepEqual(indices(rankedRecords(original,'rate',true)),[1,4,3,2]);
  assert.deepEqual(original.map(tx=>tx.fee),[0,4,2,3]);
});
test('search accepts localized ranges without sorting the source array',()=>{
  for(const q of ['#2-4','#2–#4','＃２ － ＃４','#2 — 4'])assert.deepEqual(indices(search(q).matches),[4,2,3]);
  assert.equal(search('#４–２').rangeError,true);
  for (const q of ['#0-3','#-1–4','#1.5-3','#1-3a','#01-3','#1-#2-3'])assert.equal(search(q).invalid,true);
  assert.equal(search('#3-5').outside,true);
  assert.equal(search('#999999999999999999').outside,true);
  assert.equal(search('＃０').system,'0'.repeat(64));
});
test('pasted TxID and full-width input do not coerce invalid suffixes',()=>{
  assert.deepEqual(indices(search(' TxID： 0x'+'２'.repeat(64)).matches),[2]);
  assert.equal(search('TXID: '+original[1].txid+'9').invalid,true);
  assert.equal(search('txid:').invalid,true);
  assert.equal(search('⓪').invalid,true);
});
test('summaries keep original positions, fee zero and inclusive 1000 byte threshold',()=>{
  assert.deepEqual(rankSummary(rows,original,'all'),{selected:rows,bytes:6220,fees:9,free:1,large:2});
  assert.deepEqual(rankSummary(rows,original,'free'),{selected:[rows[1]],bytes:1000,fees:0,free:1,large:2});
  assert.deepEqual(rankSummary(search('#2–4').matches,original,'large'),{selected:[rows[0]],bytes:5000,fees:3,free:0,large:1});
  assert.deepEqual(rankSummary([],[],'free'),{selected:[],bytes:0,fees:0,free:0,large:0});
});
