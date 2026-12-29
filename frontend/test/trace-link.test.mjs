import assert from 'node:assert/strict';
import test from 'node:test';
import {traceLink, validEndpoint} from '../src/app/shared/trace-link.ts';

const a='a1'.repeat(32), b='b2'.repeat(32);
const output={value:20,scriptpubkey:'4c',data:'1abc'};
const parent={txid:a,vin:[{is_coinbase:true}],vout:[output],status:{confirmed:true,block_height:100}};
const child={txid:b,vin:[{txid:a,vout:0,prevout:output}],vout:[output],status:{confirmed:true,block_height:101}};
const down=tx=>traceLink(parent,false,0,b,0,tx);
const up=tx=>traceLink(child,true,0,a,0,tx);

test('trace accepts both directions and canonicalizes case without changing source data',()=>{
  assert.equal(down(child),child);
  assert.equal(up(parent),parent);
  const upper={...child,txid:b.toUpperCase(),vin:[{...child.vin[0], txid:a.toUpperCase()}]};
  assert.equal(down(upper).txid,b);
  assert.equal(upper.txid,b.toUpperCase());
  const same={...output,scriptpubkey:'4C',data:'1ABC'};
  assert.equal(up({...parent,vout:[same]}).txid,a);
});

test('rejects self reference, non-string ids and indexes that cannot be located',()=>{
  assert.ok(validEndpoint(b,0,a));
  assert.ok(!validEndpoint(a.toUpperCase(),0,a));
  assert.ok(!validEndpoint([b],0,a));
  assert.ok(!validEndpoint('invalid',0,a));
  for(const index of [-1,0.2,undefined,null,'0',1e9]) assert.ok(!validEndpoint(b,index,a));
});

test('malformed linked transactions cannot replace the selected transaction',()=>{
  for(const bad of [{status:{}},{status:null},{status:{confirmed:true}},{status:{confirmed:'false'}},
    {vin:null},{vin:[]},{vin:[null]},{vin:[{}]},{vout:null},{vout:[]},{vout:[null]},{vout:[{}]},
    {vout:[{...output,value:-1}]},{vout:[{...output,scriptpubkey_address:42}]}]) {
    assert.equal(down({...child,...bad}),'unavailable');
    assert.equal(up({...parent,...bad}),'unavailable');
  }
  assert.equal(down(null),'unavailable');
  assert.equal(up(null),'unavailable');
});

test('conflicting value, data, script, creation height and non-spendable outputs stop the trace',()=>{
  for(const change of [{value:21},{scriptpubkey:'51'},{data:'1aba'}]) {
    assert.equal(up({...parent,vout:[{...output,...change}]}),'conflict');
    assert.equal(down({...child,vin:[{...child.vin[0],prevout:{...output,...change}}]}),'conflict');
  }
  assert.equal(up({...parent,status:{confirmed:false}}),'conflict');
  assert.equal(down({...child,status:{confirmed:true,block_height:99}}),'conflict');
  assert.equal(up({...parent,vout:[{...output,scriptpubkey_type:'op_return'}]}),'unavailable');
});

test('wrong transaction, wrong output or wrong input cannot add a step',()=>{
  assert.equal(down({...child,txid:'c3'.repeat(32)}),'unavailable');
  assert.equal(down({...child,vin:[{...child.vin[0],vout:1}]}),'unavailable');
  assert.equal(down({...child,vin:[{...child.vin[0],txid:'c3'.repeat(32)}]}),'unavailable');
  assert.equal(traceLink(parent,false,0,b,1,child),'unavailable');
  assert.equal(traceLink(child,true,0,a,1,parent),'unavailable');
});
