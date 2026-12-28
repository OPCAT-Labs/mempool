import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { imageSlices } from '../src/app/components/transaction/packet-lens.ts';
import { bodyPush, compareDigest, edgeBytes, flipLowBit, sliceEnvelope } from '../src/app/components/transaction/byte-splice.ts';

const hex = buffer => buffer.toString('hex');
const sha256 = value => createHash('sha256').update(Buffer.from(value, 'hex')).digest('hex');
const prefix = '03636174535501a0510a696d6167652f6a706567004d4c30';
const jpeg = prefix + 'ffd8ffe00010' + '00'.repeat(12356) + 'ffd9';
const webp = '0363617453554d1701' + 'ee'.repeat(279) + '510a696d6167652f77656270004dda1a'
  + hex(Buffer.from('RIFF')) + '00'.repeat(6870);

test('file byte zero, data offset, absolute TX address and header tail are distinct', () => {
  const { body } = imageSlices(jpeg);
  const { header, file, boundary } = sliceEnvelope(jpeg.toUpperCase(), 190, body);
  assert.equal(header, prefix);
  assert.equal(boundary, 214);
  assert.equal(file.length / 2, 12364);
  assert.equal(sha256(header + file), sha256(jpeg));
  assert.notEqual(sha256(file), sha256(jpeg));
  assert.deepEqual(edgeBytes(header, 190, true, 3), [
    { tx: 211, offset: 21, hex: '4d' }, { tx: 212, offset: 22, hex: '4c' }, { tx: 213, offset: 23, hex: '30' }
  ]);
  assert.deepEqual(edgeBytes(file, boundary, false, 3)[0], { tx: 214, offset: 0, hex: 'ff' });
});

test('a variable metadata length changes the boundary and the little-endian file length', () => {
  const { body, mime } = imageSlices(webp);
  const { header, file, boundary } = sliceEnvelope(webp, 190, body);
  assert.equal(boundary, 494);
  assert.deepEqual(bodyPush(header, mime.start + mime.size, body.size),
    { op: 'PUSHDATA2', bytes: ['da', '1a'], length: 6874, offset: 301 });
  assert.equal(edgeBytes(file, 494, false, 6).slice(0, 4).map(b => b.hex).join(''), '52494646');
  assert.equal(header + file, webp);
});

test('do not use a fixed offset for another push, trailing data, a missing byte or a bogus address', () => {
  const { body } = imageSlices(jpeg);
  const twoPushes = prefix.slice(0, -4) + '4a30' + jpeg.slice(prefix.length, -4) + '01d9';
  assert.equal(twoPushes.length, jpeg.length);
  assert.equal(imageSlices(twoPushes), null);
  for (const [raw, start, slice] of [
    [jpeg + '01ab', 0, body], [jpeg.slice(2), 0, body], [jpeg, 0, null],
    [jpeg, -1, body], [jpeg, 1.1, body], [jpeg, Number.MAX_SAFE_INTEGER, body],
    [jpeg, 0, { start: 24.5, size: body.size - .5 }], ['zz00', 0, { start: 1, size: 1 }],
    ['00'.repeat(1048577), 0, { start: 1, size: 1048576 }]
  ]) { assert.equal(sliceEnvelope(raw, start, slice), null); }
});

test('the visible window never pads, duplicates, wraps or reads beyond its field', () => {
  assert.deepEqual(edgeBytes('02', 0, true, 6), [{ tx: 0, offset: 0, hex: '02' }]);
  assert.deepEqual(edgeBytes('aa00bb', 0, false, 2).map(b => b.hex), ['aa', '00']);
  for (const width of [0, -1, 7, 1.5, Infinity]) { assert.deepEqual(edgeBytes('ff', 900, true, width), []); }
  assert.deepEqual(edgeBytes('abc', 0, true, 2), []);
  assert.deepEqual(edgeBytes('abcd', Number.MAX_SAFE_INTEGER, false, 2), []);
});

test('display a push only when the zero tag, length width and exact content length all agree', () => {
  for (const [raw, length, op] of [['0002', 2, 'PUSHBYTES'], ['004c4c', 76, 'PUSHDATA1'],
    ['004d0001', 256, 'PUSHDATA2'], ['004e00000100', 65536, 'PUSHDATA4']]) {
    assert.equal(bodyPush('a5' + raw, 1, length).op, op);
    assert.equal(bodyPush('a5' + raw, 1, length - 1), null);
    assert.equal(bodyPush(raw + '00', 0, length), null);
    assert.equal(bodyPush(raw.slice(0, -2), 0, length), null);
  }
  for (const raw of ['0000', 'ff01', '004dff', '004f00', '0001ab', '00xy', '']) {
    assert.equal(bodyPush(raw, 0, 1), null);
  }
});

test('one local change preserves the original byte, leading zeroes and the rest of the envelope', () => {
  for (const [at, before, after] of [[23, '30', '31'], [24, 'ff', 'fe'], [28, '00', '01']]) {
    const trial = flipLowBit(jpeg, at);
    assert.equal(trial.before, before);
    assert.equal(trial.after, after);
    assert.equal(jpeg.slice(at * 2, at * 2 + 2), before);
    assert.equal(flipLowBit(trial.hex, at).hex, jpeg);
    assert.equal(trial.hex.length, jpeg.length);
  }
  for (const at of [-1, 1.5, jpeg.length / 2, NaN]) { assert.equal(flipLowBit(jpeg, at), null); }
  assert.equal(flipLowBit('gg', 0), null);
});

test('compare 32 complete digest bytes and preserve the order of computed and recorded values', () => {
  const computed = 'aa' + '00'.repeat(30) + 'bb';
  const expected = 'ac' + '00'.repeat(30) + 'ba';
  const pairs = compareDigest(computed, expected);
  assert.equal(pairs.length, 32);
  assert.deepEqual(pairs[31], { computed: 'bb', recorded: 'ba', same: false });
  assert.equal(pairs.filter(item => !item.same).length, 2);
  assert.ok(compareDigest(expected, expected).every(byte => byte.same));
  assert.deepEqual(compareDigest('g'.repeat(64), expected), []);
  assert.deepEqual(compareDigest(computed, expected.slice(1)), []);
});
