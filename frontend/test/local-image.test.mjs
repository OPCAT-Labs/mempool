import { strict as assert } from 'node:assert';
import test from 'node:test';
import { firstDifference, imageHex } from '../src/app/components/native-assets/local-image.ts';

test('current file conversion handles all bytes across internal chunk boundaries', () => {
  const bytes = new Uint8Array(8192 * 2 + 1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
  assert.equal(imageHex(bytes), Buffer.from(bytes).toString('hex'));
});

test('matching files include every leading and trailing zero', () => {
  assert.equal(firstDifference('0011ff00', '0011ff00'), null);
  assert.equal(firstDifference('', ''), null);
});

test('a low or high nibble is reported as the first differing byte', () => {
  assert.deepEqual(firstDifference('b11235', 'b113bb'), { at: 1, local: '12', original: '13' });
  assert.deepEqual(firstDifference('ff1020', 'ef2021'), { at: 0, local: 'ff', original: 'ef' });
});

test('unequal lengths distinguish a missing byte from 00', () => {
  assert.deepEqual(firstDifference('124f', '124f00'), { at: 2, local: '—', original: '00' });
  assert.deepEqual(firstDifference('00a010', '00a0'), { at: 2, local: '10', original: '—' });
});
