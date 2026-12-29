import test from 'node:test';
import assert from 'node:assert/strict';
import { pageAddresses, findAddresses, selectReferences } from '../src/app/components/block/address-flow.ts';

const out = (scriptpubkey_address, value, scriptpubkey_type = 'p2pkh') => ({scriptpubkey_address, value, scriptpubkey_type});
const row = (id, vin, vout) => ({txid:id, vin:vin.map(prevout=>({prevout})), vout});
const positions = new Map([['system',0],['a',1],['b',7],['c',11]]);
const focus = (...rows) => pageAddresses(rows,positions);
const basic = focus(
  row('system',[null],[out('X',537)]),
  row('a',[out('X',300)],[out('X',60),out('X',0)]),
  row('b',[out('y',750)],[out('X',700)]),
  row('c',[out('x',50),out('X',95)],[out('y',120)]));
test('block focus keeps original records and counts repeated outputs only once per TX',()=>{
  const x = basic.entries[0];
  assert.equal(x.address,'X');
  assert.deepEqual([...x.records],[1,7,11]);
  assert.equal(x.refs.length,5);
  assert.equal(x.vin,395); assert.equal(x.vout,760); assert.equal(x.difference,365);
  assert.equal(basic.missing,0);
});
test('both means the same transaction, including every matching endpoint and genuine zero',()=>{
  const x = basic.entries[0];
  assert.deepEqual(selectReferences(x,'both').map(r=>[r.kind,r.index,r.amount]),[['vin',0,300],['vout',0,60],['vout',1,0]]);
  assert.deepEqual(selectReferences(x,'vin').map(r=>r.record),[1,11]);
  assert.equal(selectReferences(x,'vout').length,3);
  assert.equal(selectReferences(basic.entries[1],'both').length,0);
});
test('omitted, malformed and non-address outputs cannot become address links',()=>{
  const result=focus(row('a',[null],[out('invalid/path',1),out('',0,'op_return'),out('xy',8,'contract'),out('ok',0)]));
  assert.equal(result.missing,3);
  assert.deepEqual(result.entries.map(x=>x.address),['ok']);
});
test('contract hashes ignore letter case while ordinary addresses preserve it',()=>{
  const hash='a1'.repeat(32);
  const f=focus(row('a',[out(hash,1,'contract')],[out(hash.toUpperCase(),3,'contract'),out('a1X',4),out('a1x',8)]));
  assert.equal(f.entries.length,3);
  assert.equal(findAddresses(f.entries,' A1 ')[0].difference,2);
  assert.deepEqual(findAddresses(f.entries,'a1X').map(e=>e.address),['a1X']);
});
test('exact address beats a longer address containing it',()=>{
  const f=focus(row('a',[],[out('ax',2),out('axx',3)]));
  assert.equal(findAddresses(f.entries,'a').length,2);
  assert.deepEqual(findAddresses(f.entries,'ax').map(x=>x.address),['ax']);
});
test('unknown inputs and data payloads are distinct from unknown amounts',()=>{
  const f=focus(row('a',[null,out('B',2)],[out('B',null),out('',0,'op_return')]));
  assert.equal(f.missing,1);
  assert.equal(f.entries[0].difference,null);assert.equal(f.entries[0].vin,2);
});
test('unsafe totals and invalid amounts stay unknown even after valid later references',()=>{
  for(const value of [Number.MAX_SAFE_INTEGER,1.5,-1,Infinity,undefined,'2']){
    const x=focus(row('b',[out('X',value),out('X',1)],[out('X',10)])).entries[0];
    assert.equal(x.vin,null);assert.equal(x.vout,10);assert.equal(x.difference,null);
  }
});
test('only positioned user rows contribute to the selected address list',()=>{
  assert.deepEqual(focus(row('nonmember',[null],[out('X',300)]),row('system',[null],[out('Y',75)])),{entries:[],missing:0});
});
