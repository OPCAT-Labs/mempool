import {test} from 'node:test';
import assert from 'node:assert/strict';
import {intervalReadings, replayCsv, replayExtremes, replayStart, replayNext, feeKnown} from '../src/app/dashboard/replay-range.ts';
import {meteorShower,flightProgress,launchSpacing} from '../src/app/dashboard/meteor-route.ts';
const rows = [0,17,null,17,0].map((avgFees,i) => ({avgFees,avgHeight:50+i,timestamp:1000+12*i}));
test('fee extrema include known zero, prefer later ties, never include unknown samples',()=>{
  assert.deepEqual(replayExtremes(rows),[4,3]);
  assert.deepEqual(replayExtremes([rows[2]]),[-1,-1]);
  for(const avgFees of [null,-1,NaN,Infinity,2**54,1.2])assert.equal(feeKnown({avgFees}),false);
});
test('window includes current, stays full where possible and clamps at both edges',()=>{
  for(let i=0;i<47;i++)for(const cols of [4,6,8,17]){
    const start=replayStart(47,i,cols);
    assert.ok(start>=0 && start+cols<=47 && start<=i && i<start+cols);
  }
  assert.equal(replayStart(1,0,7),0);
});
test('replay advances in either direction without leaving a marked interval',()=>{
  assert.equal(replayNext(13,10,13,false),10);
  assert.equal(replayNext(10,10,13,true),13);
  assert.equal(replayNext(12,10,13,true),11);
  assert.equal(replayNext(17,10,13,false),10);
});
test('CSV keeps exact UTC network, chronologically ordered heights and unpriced gaps',()=>{
  const csv = replayCsv(rows,4,0,true).split('\r\n');
  assert.equal(csv.length,6);
  assert.match(csv[1],/^testnet,50,.*Z,0,,$/);
  assert.match(csv[3],/Z,,12,$/);
  assert.match(csv[4],/Z,17,12,$/);
  assert.match(csv[5],/Z,0,12,-17$/);
  assert.equal(replayCsv(rows,-1,0,false),'');
});
test('no spurious height-to-height difference across missing heights',()=>{
  assert.match(replayCsv([rows[0],rows[3]],0,1,false),/Z,17,,$/);
});
test('all nine curves are continuous, positive speed and reach the port exactly on time',()=>{
 const seen=new Set();
 for(const width of [156,280,680])for(const n of [18,40,150]){
  const [s]=meteorShower(Array(n).fill('9'.repeat(64)),0,launchSpacing(n),width);
  seen.add(s.pace);
  let last=0;
  for(let tick=1;tick<=1440;tick++){
   const at=flightProgress(tick,1440,s.pace);
   const speed=(at-last)*1440;
   assert.ok(speed>=.4599 && speed<=1.8901);
   last=at;
  }
  assert.equal(last,1);
  assert.equal(flightProgress(-1,1440,s.pace),0);
  assert.equal(flightProgress(1600,1440,s.pace),1);
 }
 assert.equal(seen.size,9);
});
test('one incoming transaction preserves its own slower path near the port',()=>{
 const [star]=meteorShower(['1'.repeat(64)],0,90,193);
 assert.equal(star.pace,-1);
 assert.equal(flightProgress(700,1440,star.pace),flightProgress(700,1440));
});
test('the interval view uses adjacent timestamps without inferring fee data',()=>{
 const r=[30,30,19,52,70].map((t,i)=>({avgHeight:i===4?99:10+i,avgFees:null,timestamp:t}));
 const seconds=intervalReadings(r);
 assert.deepEqual([...seconds],[[11,0],[13,33]]);
 assert.deepEqual(replayExtremes(r,seconds),[1,3]);
 assert.deepEqual(replayExtremes(r),[-1,-1]);
});
