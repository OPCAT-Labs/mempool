import test from 'node:test';
import assert from 'node:assert/strict';
import {payloadLength, portQuery, validSat} from '../src/app/components/transaction/trace-values.ts';

test('Missing, malformed and valid data stay distinct', () => {
  for (const input of [undefined, null, '']) assert.equal(payloadLength(input), 0);
  for (const input of [12, ['ab'], 'az', 'ff0', 'abc\n']) assert.equal(payloadLength(input), null);
  assert.equal(payloadLength('Aa00ff'), 3);
});
test('Trace port labels round trip with fullwidth and localized numbers', () => {
  for (const label of ['入力 #2', 'vin-2', '输入＃２', 'VIN:02', 'vin=2']) assert.equal(portQuery(label),'vin:2');
  for (const label of ['出力 ０', 'vout：０', '输出 #0']) assert.equal(portQuery(label),'vout:0');
  assert.equal(portQuery('vout:-1'),'vout:-1');
});
test('Trace point canonicalization preserves address case', () => {
  const id='AF'.repeat(32);
  assert.equal(portQuery(id+' ： ００４'),id.toLowerCase()+':4');
  assert.equal(portQuery(' 1mSaJs '),'1mSaJs');
});
test('Zero and invalid sats have different display and export states', () => {
  assert.equal(validSat(0),0);
  for (const v of [null,undefined,1.9,'2',-1,NaN,Infinity,2**53]) assert.equal(validSat(v),null);
});
