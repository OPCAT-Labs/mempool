import test from 'node:test';
import assert from 'node:assert/strict';
import {EMPTY, Subject, of, throwError} from 'rxjs';
import {followOutputs, readOutputBatches} from '../src/app/shared/spend-reference.ts';

const id = 'a1'.repeat(32);
const txid = 'b2'.repeat(32);
const output = {scriptpubkey_type:'p2pkh'};
const tx = {txid:id, status:{confirmed:true,block_height:20}, vout:[output]};
const free = {spent:false};
const linked = {spent:true, txid, vin:0, status:{confirmed:false}};

function rows(batch, response) {
  let result;
  readOutputBatches(batch, () => of(response)).subscribe(r => result=r);
  return result;
}

test('only an explicit unspent response without a reference is green', () => {
  for (const row of [null, {}, false, [free], {spent:'false'}, {...free, txid}, {...free, vin:0}]) {
    assert.equal(rows([tx], [[row]]).get(id)[0], undefined);
  }
  assert.deepEqual(rows([tx], [[{spent:false, txid:null, vin:null}]]).get(id), [free]);
});

test('only usable spending inputs can become links, including zero', () => {
  for (const change of [{txid:id.toUpperCase()}, {txid:[txid]}, {txid:'invalid'}, {spent:1},
    ...[undefined,null,false,-1,'0',1.5,1e9,0xffffffff].map(vin => ({vin})),
    {status:{confirmed:true}}, {status:{confirmed:true,block_height:19}}, {status:{confirmed:'true'}}]) {
    assert.equal(rows([tx], [[{...linked,...change}]]).get(id)[0],undefined);
  }
  assert.deepEqual(rows([tx], [[{...linked,txid:txid.toUpperCase()}]]).get(id),[linked]);
  const confirmed = {...linked,status:{confirmed:true,block_height:20}};
  assert.deepEqual(rows([tx], [[confirmed]]).get(id), [confirmed]);
  assert.equal(rows([{...tx,status:{confirmed:false}}], [[confirmed]]).get(id)[0],undefined);
});

test('OP_RETURN and fee rows cannot have a spending link', () => {
  const outputs = [output,{scriptpubkey_type:'op_return'}, {scriptpubkey_type:'fee'}];
  assert.deepEqual(rows([{...tx, vout:outputs}], [[linked,linked,free]]).get(id), [linked,undefined,undefined]);
});

test('mismatched outer and inner lengths cannot shift a positional reply', () => {
  for (const response of [null,{},[],[null],[[]],[[free,linked]],[[free],[linked]]]) {
    assert.equal(rows([tx],response).size,0);
  }
  const second = {...tx,txid:'c3'.repeat(32)};
  assert.equal(rows([tx,second],[[free]]).size,0);
  assert.deepEqual(rows([tx,second],[[free],[]]), new Map([[id,[free]]]));
});

test('batched lookup isolates failures and preserves identities across completion order', () => {
  const list=Array.from({length:152},(_,i)=>({...tx,txid:String(i).padStart(64,'0')}));
  const requests=[], seen=new Map();
  readOutputBatches(list,ids=>{
    const stream=new Subject();
    requests.push({ids,stream});
    return stream;
  }).subscribe(result=>result.forEach((value,key)=>seen.set(key,value)));
  assert.deepEqual(requests.map(r=>r.ids.length),[50,50,50]);
  requests[1].stream.error(new Error('503'));
  assert.equal(requests[3].ids.length,2);
  requests[3].stream.next([[linked],[free]]);
  requests[3].stream.complete();
  requests[2].stream.next([[free]]);
  requests[2].stream.complete();
  requests[0].stream.next(Array.from({length:50},()=>[free]));
  requests[0].stream.complete();
  assert.equal(seen.size,52);
  assert.deepEqual(seen.get(list[150].txid),[linked]);
  assert.equal(seen.has(list[100].txid),false);
});

test('an early push wins while the snapshot fills the remaining rows', () => {
  const stream=new Subject(), push=new Subject(), seen=[];
  const sub=followOutputs({...tx,vout:[output,output]},()=>stream,EMPTY,push).subscribe(r=>seen.push(r.rows));
  push.next({'1':{txid,vin:0}});
  assert.equal(seen.at(-1)[1].txid,txid);
  stream.next([[free,free]]);
  stream.complete();
  assert.deepEqual(seen.at(-1)[0],free);
  assert.equal(seen.at(-1)[1].vin,0);
  push.next({0:{txid,vin:8}});
  assert.equal(seen.at(-1)[0].vin,8);
  assert.deepEqual(seen.at(-2)[0],free);
  sub.unsubscribe();
  assert.equal(push.observed,false);
});

test('unusable notifications cannot overwrite a known output or create arbitrary indexes', () => {
  const push=new Subject();
  let result;
  const sub=followOutputs(tx,()=>of([[free]]),EMPTY,push).subscribe(r=>result=r.rows);
  for (const changes of [null, [linked], {0:null}, {0:{...linked,spent:false}}, {0:{...linked,vin:-1}},
    {0:{...linked,txid:id}}, {1:linked},{'01':linked},{'00':linked},{length:linked},{4294967294:linked}]) {
    push.next(changes);
    assert.deepEqual(result,[free]);
  }
  sub.unsubscribe();
});

test('failed and empty requests can recover, and switching cancels outdated reads', () => {
  const retry=new Subject(), late=new Subject(), seen=[];
  const responses=[throwError(()=>new Error('503')),EMPTY,of(null),late,of([[linked]])];
  const sub=followOutputs(tx,()=>responses.shift(),retry,EMPTY).subscribe(r=>seen.push(r));
  retry.next();retry.next();retry.next();
  assert.equal(late.observed,true);
  retry.next();
  assert.equal(late.observed,false);
  late.next([[free]]);
  assert.deepEqual(seen.filter(r=>!r.loading).map(r=>r.rows),[[],[],[],[linked]]);
  assert.equal(seen.filter(r=>r.loading).length,5);
  sub.unsubscribe();
});

test('trace can distinguish checking from unavailable and retain notifications before the read finishes', () => {
  const response=new Subject(), pushes=new Subject(), states=[];
  const sub=followOutputs({...tx,vout:[output,output]},()=>response,EMPTY,pushes).subscribe(s=>states.push(s));
  assert.deepEqual(states,[{rows:[],loading:true}]);
  pushes.next({'0':null});
  assert.equal(states.length,1);
  pushes.next({'0':{txid,vin:0}});
  assert.equal(states.at(-1).loading,true);
  assert.equal(states.at(-1).rows[0].txid,txid);
  response.error(new Error('503'));
  assert.equal(states.at(-1).loading,false);
  assert.equal(states.at(-1).rows[0].vin,0);
  assert.equal(states.at(-1).rows[1],undefined);
  sub.unsubscribe();
});
