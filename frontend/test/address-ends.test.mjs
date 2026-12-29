import assert from 'node:assert/strict';
import test from 'node:test';
import { compareAddressEnds } from '../src/app/shared/address-ends.ts';

function verify(a, b) {
  const parts = compareAddressEnds(a, b);
  const { prefix, postfix } = parts;
  for (const key of [a,b]) {
    const middle = key.slice(prefix.length, key.length - postfix.length);
    assert.equal(prefix + middle + postfix, key);
  }
  return parts;
}

test('a one-character difference must not print the address twice', () => {
  assert.deepEqual(verify('ABCDXYZ','ABCEXYZ'), { score: 12, prefix: 'ABC', postfix: 'XYZ' });
});

test('similarity across skipped letters does not move the highlighted boundaries', () => {
  assert.deepEqual(verify('ABCDXYZ','ABXYZZZ').prefix, 'AB');
  assert.deepEqual(verify('ABC0DEF','ABCDEF'), { score: 12, prefix: 'ABC', postfix: 'DEF' });
  assert.deepEqual(verify('ABCDEF','ABC0DEF'), { score: 12, prefix: 'ABC', postfix: 'DEF' });
});

test('overlapping runs on different lengths stay inside both originals', () => {
  assert.deepEqual(verify('AAAA','AAAAA'), { score: 8, prefix: 'AAAA', postfix: '' });
  for (const a of ['','A','B','AA','AB','AC','ABAB','ABCABC','ABABAB']) {
    for (const b of ['','A','AB','ABC','CABC','BABAB','ABABC']) { verify(a,b); }
  }
});
