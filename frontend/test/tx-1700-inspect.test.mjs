import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownerLedger, inspectPayloads, indexPayloads, payloadWindow } from '../src/app/components/transaction/inspect-states.ts';

const id = 'de'.repeat(32) + '_0';
const owner = 'af'.repeat(32);
const other = 'mnB'.repeat(10);
function output(address, amount, decimals = 2, tokenId = id) {
  return { catInfo: { type: 'cat20', tokenInfo: { info: { tokenId, decimals }, cat20State: { amount, address } } } };
}
function tx(ins, outs) {
  return { vin: ins.map((prevout, vout) => ({ txid: 'a'.repeat(64), vout, prevout })), vout: outs };
}
test('Net by owner includes repeated inputs and repeated output positions without crossing token IDs', () => {
  const record = tx([output(owner, '1200'), output(owner.toUpperCase(), 40)], [
    output(owner, '130'), output(other, 1000), output(owner, '110'), output(owner, '300', 3, id + '0')]);
  const ledger = ownerLedger(record, id);
  assert.equal(ledger.total, 0n);
  assert.deepEqual(ledger.rows.map(r => [r.delta, r.inputs, r.outputs]), [[-1000n,[0,1],[0,2]], [1000n,[],[1]]]);
});
test('Large amounts keep the last base unit and address case is significant', () => {
  const n = 2n**71n;
  const ledger = ownerLedger(tx([output(other, String(n))], [output(other,String(n - 1n)), output(other.toLowerCase(),1)]), id);
  assert.deepEqual(ledger.rows.map(r => r.delta), [-1n, 1n]);
});
test('One unattributed state prevents allocating a net to an apparently known owner', () => {
  const ledger = ownerLedger(tx([output('',10)], [output(owner,10)]),id);
  assert.equal(ledger.missing, 1);
  assert.deepEqual(ledger.rows, []);
  assert.equal(ledger.total, null);
});
test('Conflicting precision, unsafe integers and malformed amounts never produce a net', () => {
  for (const out of [output(owner,'8',1),output(owner,'-1'),output(owner,2**53),output(owner,'1.1'),output(owner,'0',256)]) {
    const ledger=ownerLedger(tx([output(owner,1)], [out]),id);
    assert.equal(ledger.invalid,true);
    assert.equal(ledger.total,null);
  }
});
test('A repeated input is not silently added twice', () => {
  const row=tx([output(owner,2),output(owner,2)], [output(owner,4)]);
  row.vin[1].vout=0;
  assert.equal(ownerLedger(row,id).invalid,true);
});
const source=indexPayloads(['aabb','AABB','00aabb','0aabb0','11'.repeat(64)+'e78cab','0aabb0aabb'].map((hex,index)=>({index,hex})));
test('Byte search rejects half-byte offsets and finds the first aligned occurrence',()=>{
  const match=inspectPayloads(source,'hex','0x AA bb',false,false);
  assert.deepEqual(match.rows.map(v=>[v.index,v.offset]),[[0,0],[1,0],[2,1],[5,3]]);
  assert.equal(match.bytes,12);
  assert.equal(inspectPayloads(source,'hex','0x',false,false),null);
  assert.equal(inspectPayloads(source,'hex','ABC',false,false),null);
});
test('Cross-output text search uses UTF-8 and crops the preview around the match',()=>{
  const text=inspectPayloads(source,'text','猫',false,false);
  const view=payloadWindow(text.rows[0],text.matchSize);
  assert.deepEqual([view.start,view.end,view.match],[56,67,'e78cab']);
  assert.equal(inspectPayloads(source,'text',' 猫',false,false).rows.length,0);
});
test('Lookup by vout accepts full-width labels and index zero',()=>{
  for(const q of ['vout=0','＃０','0'])assert.equal(inspectPayloads(source,'index',q,false,false).rows[0].index,0);
  for(const q of ['-1','vin:0','#4-6'])assert.equal(inspectPayloads(source,'index',q,false,false),null);
});
test('Repeated data uses complete bytes, not just the first matching part',()=>{
  assert.deepEqual(inspectPayloads(source,'hex','AA',true,true).rows.map(r=>[r.index,r.copies]),[[0,2],[1,2]]);
  assert.deepEqual(inspectPayloads(source,'hex','',false,true).rows.map(r=>r.index),[4,5,2,3,0,1]);
});
