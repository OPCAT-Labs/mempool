import test from 'node:test';
import assert from 'node:assert/strict';
import { batchLabel, splitRows, sheetPage, prepareSheet, reviseRows, groupSize, lineLimit, batchLength } from '../src/app/components/search-form/batch-sheet.ts';

const id = 'Af'.repeat(32);
const make = lines => prepareSheet(lines, text => text==='?' ? { issue:'unknown', choices:['tx','block'] } : { item:{ route:'/block', id:text } });

test('retain order across pasted clipboard cells, CRLF and CJK columns', () => {
  assert.deepEqual(splitRows(' a \r\n b\t c\t\t； d ;'), ['a','b','c','d']);
  assert.equal(lineLimit,30);
  assert.equal(groupSize,6);
  assert.ok(batchLength >= 30 * 216);
});
test('keep labelled positions distinct by direction across locales', () => {
  for (const name of ['vin','input','输入','入力']) assert.equal(batchLabel(name+'：'+id+'#2'),'2:'+id);
  for (const name of ['VOUT','Output','输出','出力']) assert.equal(batchLabel(name+': '+id+'：0'),id+':0');
  assert.equal(batchLabel('out:'+id+'#1'),'out:'+id+'#1');
  assert.equal(batchLabel('vin:'+id+'#01'),'vin:'+id+'#01');
  assert.equal(batchLabel(id+' ：2'),id+':2');
});
test('preserve address case, never interpret number as labelled address', () => {
  assert.equal(batchLabel('アドレス：1AbCz'),'1AbCz');
  assert.equal(batchLabel('地址：123'),'地址：123');
  assert.equal(batchLabel('address:'+id),'address:'+id);
  assert.equal(batchLabel('block:４４９,１７０'),'449,170');
  assert.equal(batchLabel('block:'+id),'block:'+id);
});
test('preserve rejected lines, original row numbers and first appearance', () => {
  const {items,batch}=make(['a','b','a','?','a','?','b']);
  assert.deepEqual(items.map(x=>x.sourceRows),[[1,3,5],[2,7]]);
  assert.equal(batch.duplicates,3);
  assert.equal(batch.skipped,2);
  assert.equal(batch.rows[6].duplicateOf,2);
  assert.deepEqual(batch.rows[5].choices,['tx','block']);
});
test('keep same ID with different routes and fragments as separate links', () => {
  const {items}=prepareSheet(['tx','block','vin=0','vout=0','vout=0'], x=>({item:{id,route:x.includes('=')?'tx':x,fragment:x.includes('=')?x:null}}));
  assert.equal(items.length,4);
  assert.deepEqual(items[3].sourceRows,[4,5]);
});
test('bound groups after any changed filter including no matches', () => {
  const {items,batch}=make(Array.from({length:30},(_,i)=>String(i)));
  assert.equal(sheetPage(batch,items,99).batch.first,24);
  assert.equal(sheetPage(batch,items,-1).batch.first,0);
  assert.equal(sheetPage(batch,items.slice(0,7),22).items[0].id,'6');
  assert.equal(sheetPage(batch,[],20).batch.first,0);
  assert.deepEqual([0,6,12,18,24].flatMap(offset=>sheetPage(batch,items,offset).items),items);
});
test('edit only requested rows, keep unrelated issues and duplicates', () => {
  const {batch}=make(['a','b','a','?','b']);
  assert.equal(reviseRows(batch, 'unique'),'a;b;?');
  assert.equal(reviseRows(batch, 'valid'),'a;b;a;b');
  assert.equal(reviseRows(batch, 2),'a;a;?;b');
  assert.equal(batch.rows.length,5);
});
test('preserve a one-item batch locally for any cleanup operation', () => {
  assert.equal(reviseRows(make(['a','a']).batch,'unique'),'a;');
  assert.equal(reviseRows(make(['a','?']).batch,'valid'),'a;');
  assert.equal(reviseRows(make(['a','b']).batch,1),'b;');
});
