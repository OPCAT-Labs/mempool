import assert from 'node:assert/strict';
import test from 'node:test';
import { assemble, jointBytes } from '../src/app/dashboard/join-strip.ts';

const header = '03636174535501a0510a696d6167652f6a706567004d4c30';
const image = 'ffd8ffe0abcd1234ec04ffd9';
const envelope = header + image;
test('local join preserves both inputs and the whole length in all four modes', () => {
  for (const changed of [true, false]) {
    const body = changed ? 'fe' + image.slice(2) : image;
    assert.equal(assemble(envelope,image,false,changed), header + body);
    assert.equal(assemble(envelope,image,true,changed), body + header);
  }
  assert.equal(assemble(envelope,image,false), envelope);
});
test('joint window uses bytes and respects the current order', () => {
  assert.deepEqual(jointBytes(envelope,24), ['00 4D 4C 30','FF D8 FF E0']);
  assert.deepEqual(jointBytes(assemble(envelope,image,true),image.length/2), ['EC 04 FF D9','03 63 61 74']);
  assert.deepEqual(jointBytes(assemble(envelope,image,false,true),24), ['00 4D 4C 30','FE D8 FF E0']);
});
test('join rejects a mismatched file, an incomplete byte and a missing prefix', () => {
  for (const [a,b] of [[header,''],[image,image],[header+'f'+image,image],[header,'ffaa'],['zz'+image,image],['abab','bab']]) {
    assert.throws(() => assemble(a,b,true),RangeError);
  }
  assert.throws(() => assemble(header+'aabb','aabb',false,true), RangeError);
});
test('a boundary needs four complete bytes on both sides', () => {
  assert.deepEqual(jointBytes('0000010203040506',4), ['00 00 01 02','03 04 05 06']);
  for (const n of [0, 2, 3, 3.5, -5, NaN, Infinity, 33, 36]) {
    assert.throws(() => jointBytes(envelope,n),RangeError);
  }
  assert.throws(() => jointBytes(envelope+'0',24),RangeError);
  assert.throws(() => jointBytes('zz'+envelope,24),RangeError);
});
