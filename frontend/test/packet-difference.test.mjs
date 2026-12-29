import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fileStart,
  nextChange,
  packetDifference,
  readTrait,
} from '../src/app/components/native-assets/packet-difference.ts';

test('matching bytes have no first or last change and navigation never wraps', () => {
  const raw = '00ff01';
  assert.deepEqual(packetDifference(raw, raw), {
    size: 3, first: -1, last: -1, changed: 0, same: 3,
  });
  for (const step of [1, -1]) assert.equal(nextChange(raw, raw, 1, step), -1);
});

test('tails count once per missing byte in either direction', () => {
  const a = '009a00';
  const b = '009b0000ff';
  for (const [left, right] of [[a, b], [b, a]]) {
    assert.deepEqual(packetDifference(left, right), {
      size: 5, first: 1, last: 4, changed: 3, same: 2,
    });
    assert.equal(nextChange(left, right, 1, 1), 3);
    assert.equal(nextChange(left, right, 3, -1), 1);
    assert.equal(nextChange(left, right, 4, 1), -1);
    assert.equal(nextChange(left, right, 1, -1), -1);
  }
});

test('navigation crosses a large equal region without losing edge bytes', () => {
  const span = '00'.repeat(1048574);
  const a = '00' + span + 'f1';
  const b = '10' + span + 'f0';
  assert.equal(nextChange(a, b, 0, 1), 1048575);
  assert.equal(nextChange(a, b, 1048575, -1), 0);
  assert.equal(packetDifference(a, b).changed, 2);
});

test('file bounds use the actual little-endian terminal push length', () => {
  for (const [size, push] of [
    [1, '01'], [75, '4b'], [76, '4c4c'], [255, '4cff'], [256, '4d0001'],
    [6874, '4dda1a'], [65535, '4dffff'], [65536, '4e00000100'],
  ]) {
    const body = '3f'.repeat(size);
    assert.equal(fileStart('ff00' + push + body, body), 2 + push.length / 2);
  }
});

test('an incomplete, nested or ambiguous file suffix is not labeled a shared boundary', () => {
  for (const [raw, body] of [
    ['00', ''], ['0001aa', 'a'], ['0002aa', 'aa'], ['0001aa00', 'aa'],
    ['0101aa', 'aa'], ['0001aa01bb', 'aabb'], ['0001gg', 'gg'], ['0001aaa', 'aa'],
  ]) assert.equal(fileStart(raw, body), null);
});

const marker = 'a26a74726169745f747970656a547261697420486173686576616c75657840';
const field = value => ({ trait_type: 'Trait Hash', value });
const encode = text => Buffer.from(text, 'ascii').toString('hex');
const left = '164bce7fc092a1eef9d5425c2b4eff4a8779726083df74d5693f8fbcaf3daf6b';
const right = '0996e0675bf23158aee4e4212d08c2528f09ee77d371c3c4a21604838c69dbe4';

test('the Grum Hand trait values are 64 ASCII bytes with 58 changes', () => {
  for (const value of [left, right]) {
    const raw = 'ff' + marker + encode(value);
    assert.deepEqual(readTrait(raw.toUpperCase(), [field(value)]), { at: 32, value });
  }
  assert.deepEqual(packetDifference(encode(left), encode(right)), {
    size: 64, first: 0, last: 63, changed: 58, same: 6,
  });
});

test('an attributed field must be unique, aligned, complete and decoded from metadata', () => {
  const raw = marker + encode(left);
  for (const attrs of [null, [], {}, [null], [field(right)], [field(left), field(left)],
    [field(left.slice(0, 63))], [field('z'.repeat(64))], [{ trait_type: 'name', value: left }]]) {
    assert.equal(readTrait(raw, attrs), undefined);
  }
  for (const value of [raw + raw, '0' + raw + '0', raw.slice(0, -2), encode(left)]) {
    assert.equal(readTrait(value, [field(left)]), undefined);
  }
});
