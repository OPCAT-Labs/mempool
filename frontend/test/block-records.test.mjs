import test from 'node:test';
import assert from 'node:assert/strict';
import { blockOrder, blockRecords, checkBlockPage } from '../src/app/shared/block-records.ts';

const hash = n => n.toString(16).padStart(64, 'a');
const block = {id: hash(1000), height: 1200, tx_count: 24};
const row = i => ({txid:hash(i), status:{confirmed:true, block_hash:block.id, block_height:block.height},
  vin:[{is_coinbase:i===0, txid:i ? hash(i-1) : ''}], vout:[]});
const all = Array.from({length:block.tx_count}, (_, i) => row(i));
const batch = all.slice(10,20);
const check = (rows, order=all, start=10, limit=10) =>
  checkBlockPage(blockRecords(rows), blockOrder(order, block.tx_count), block, start, limit);

test('case differences in IDs, inputs and block references do not change the stored response', () => {
  const tx = Object.freeze({...row(10), txid:hash(10).toUpperCase(),
    status:Object.freeze({...row(10).status, block_hash:block.id.toUpperCase()}),
    vin:[Object.freeze({txid:hash(9).toUpperCase(), is_coinbase:false})]});
  const raw = Object.freeze([tx,...batch.slice(1)]);
  assert.deepEqual(blockRecords(raw),batch);
  assert.equal(check(raw),'verified');
  assert.equal(tx.txid,hash(10).toUpperCase());
  assert.equal(tx.vin[0].txid,hash(9).toUpperCase());
});

test('complete normalized summary includes position zero and rejects repeated IDs across pages', () => {
  const rows = [{...row(0),txid:hash(0).toUpperCase()},...all.slice(1)];
  assert.deepEqual(blockOrder(rows,24),all);
  for (const bad of [all.slice(1), null, [null,...all.slice(1)], [...all.slice(0,-1),rows[0]]]) {
    assert.deepEqual(blockOrder(bad,24),[]);
  }
});

test('a page cannot move across offsets, reorder rows, reuse an ID or include a second system record', () => {
  for (const rows of [all.slice(0,10),all.slice(9,19),[...batch].reverse(),batch.slice(1),[...batch,row(20)],
    [...batch.slice(0,-1), {...row(19), txid:hash(10).toUpperCase()}],
    [{...row(10),vin:row(0).vin},...batch.slice(1)]]) {
    assert.equal(check(rows),'invalid');
  }
  assert.equal(check(all.slice(0,10),all,0),'verified');
  assert.equal(check(all.slice(20),all,20),'verified');
  assert.equal(check(all.slice(20,23),all,20),'invalid');
  assert.equal(check([...all.slice(20),row(24)],all,20),'invalid');
});

test('wrong status with exact summary can expose only summary IDs, never unverified details', () => {
  for (const status of [null, undefined, {confirmed:false}, {...row(10).status, block_height:100},
    {...row(10).status, block_hash:hash(999)}, {...row(10).status, confirmed:1}]) {
    const page = [{...row(10),status},...batch.slice(1)];
    assert.equal(check(page),'conflict');
    assert.equal(check(page,[]),'invalid');
    assert.equal(check([...page.slice(0,-1),row(20)]),'invalid');
  }
  const partial = [{...row(10),status:{confirmed:true}},...batch.slice(1)];
  assert.equal(check(partial),'incomplete');
  assert.equal(check(partial,[]),'invalid');
});

test('a missing summary still allows rows with complete matching block references including genesis', () => {
  assert.equal(check(batch, []),'verified');
  const genesis = {...block,height:0,tx_count:1};
  const first = {...row(0),status:{...row(0).status,block_height:0}};
  assert.equal(checkBlockPage(blockRecords([first]),[],genesis,0,10),'verified');
  assert.equal(checkBlockPage([],[],genesis,0,10),'invalid');
});

test('invalid batches and malformed I/O cannot reach a transaction inspector', () => {
  for (const input of [{},null,[null],[row(1),row(1)], [row(1),,row(3)], [{txid:'z'.repeat(64)}],
    [{...row(1),vin:null}],[{...row(1),vout:[null]}],[{...row(1),vin:[2]}]]) {
    assert.deepEqual(blockRecords(input),[]);
  }
  for(const start of [NaN,-1,10.5,24]) {assert.equal(check(batch,all,start),'invalid');}
  assert.equal(check(batch,all,10,0),'invalid');
});

test('null block references are incomplete, while empty text and mismatched zero are conflicts', () => {
  for (const [field, bad] of [['block_hash',''],['block_height',0]]) {
    const page = value => [{...row(10),status:{...row(10).status,[field]:value}},...batch.slice(1)];
    assert.equal(check(page(null)), 'incomplete');
    assert.equal(check(page(bad)), 'conflict');
    assert.equal(check(page(null),[]), 'invalid');
  }
});
