import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { holdingReview, linkSerial, pastedIds } from '../src/app/components/native-assets/art-serials.ts';
const ids = ['0','2','4','7','10','9007199254740991'];
test('mixed display IDs, punctuation and overlapping runs count each local ID once', () => {
  const selected=holdingReview(ids,'NFT ＃０，#２–４、4–7;10');
  assert.deepEqual(selected,{ids:['0','2','4','7','10'],requested:'8',repeated:'1',omitted:'3',gaps:['#3','#5–#6']});
  assert.deepEqual(holdingReview(ids,'0,0,0').repeated,'2');
});
test('normalizes multi-row clipboard values while preserving adjacent plain digits',()=>{
  assert.equal(pastedIds(' #0\r\n#2\t４～７ \n'),'#0, #2, ４～７');
  assert.equal(holdingReview(ids,pastedIds('2\n4')).requested,'2');
  assert.equal(holdingReview(ids,'2 4').error,'format');
});
test('a bad token stops the entire inspection and points to the offending position',()=>{
  assert.deepEqual(holdingReview(ids,'1,7–4,10'),{ids:null,error:'order',position:2});
  for(const txt of ['1,2,,3','1,2,-3','1,2,00','1,2,9007199254740992','1,2,1e2','1,2,3-4-5']){
    assert.deepEqual(holdingReview(ids,txt),{ids:null,error:'format',position:3});
  }
  assert.deepEqual(holdingReview(ids,'1,'.repeat(1024)+'2'),{ids:null,error:'long'});
});
test('ranges include MAX_SAFE_INTEGER and gaps are calculated without enumeration',()=>{
  const result=holdingReview(ids,'0-9007199254740991,0-9007199254740991');
  assert.equal(result.requested,'9007199254740992');
  assert.equal(result.repeated,'9007199254740992');
  assert.equal(result.omitted,'9007199254740986');
  assert.equal(result.gaps.at(-1),'#11–#9007199254740990');
  assert.deepEqual(holdingReview([],'9007199254740991').gaps,['#9007199254740991']);
});
test('largest-first works for all or intersected ranges without mutating the snapshot',()=>{
  assert.deepEqual(holdingReview(ids,'',true).ids,ids.slice().reverse());
  assert.deepEqual(holdingReview(ids,'0,10,7',true).ids,['10','7','0']);
  assert.equal(ids[0],'0');
});
test('only one canonical record and the queried collection resolve in a pasted link',()=>{
  const collection='c'.repeat(64)+'_0';
  const url=query=>new URL('https://mempool.opcatlabs.io/zh/collections?id='+collection+'&'+query);
  assert.equal(linkSerial(url('nft=0'),collection),'0');
  assert.equal(linkSerial(url('nft=7'),collection+'0'),null);
  for(const params of ['nft=7&nft=8','nft=7&id='+collection,'nft=01','nft=7&gallery=0','nft=7&peer=0','nft=9007199254740992','origin=1']){
    assert.equal(linkSerial(url(params),collection),null);
  }
});
test('range union and omissions agree with independent enumeration on small inputs',()=>{
  for (let seed=0;seed<250;seed++){
    const actual=Array.from({length:48},(_,i)=>i).filter(i=>(7*i+seed)%11<4);
    const intervals=Array.from({length:8},(_,i)=>[(seed*3+i*9)%38, (3*seed+i*11)%10]);
    const expanded=intervals.flatMap(([a,len])=>Array.from({length:len+1},(_,i)=>a+i));
    const expected=[...new Set(expanded)].sort((a,b)=>a-b);
    const plan=holdingReview(actual.map(String),intervals.map(([a,len])=>a+'-'+(a+len)).join(','));
    assert.equal(plan.requested,String(expected.length));
    assert.equal(plan.repeated,String(expanded.length-expected.length));
    assert.deepEqual(plan.ids,expected.filter(x=>actual.includes(x)).map(String));
    assert.equal(plan.omitted,String(expected.filter(x=>!actual.includes(x)).length));
  }
});
