import test from 'node:test';
import assert from 'node:assert/strict';
import { dimensions } from '../src/app/components/native-assets/bitmap.ts';

// Only header layout is under test. Browser decoding is covered in the integration suite.
const png = '89504e470d0a1a0a0000000d494844520000000100000002080600000000000000';
const end = '000000014944415400000000000000000049454e44ae426082';
const jpeg = 'ffd8ffe000040000ffc0000b08004000c801011100ffd9';

test('CAT721 recognizes static PNG dimensions and rejects animation or a truncated chunk', () => {
  assert.deepEqual(dimensions('image/png', png + end), { width: 1, height: 2 });
  assert.equal(dimensions('image/png', png + '000000086163544c000000020000000000000000' + end), null);
  assert.equal(dimensions('image/png', png + 'ffffffff' + end.slice(8)), null);
  assert.equal(dimensions('image/png', png + end.slice(0,-2)), null);
});

test('CAT721 reads JPEG width and height after an application segment', () => {
  for (const marker of ['ffc0', 'ffc1', 'ffc2']) {
    assert.deepEqual(dimensions('image/jpeg', jpeg.replace('ffc0', marker)), { width: 200, height: 64 });
  }
  assert.equal(dimensions('image/jpeg', jpeg.replace('ffe00004', 'ffe00001')), null);
  assert.equal(dimensions('image/jpeg', jpeg.slice(0, -4)), null);
});

test('CAT721 preview requires both a supported media type and a valid signature', () => {
  for (const mime of ['image/svg+xml', 'text/html', 'image/gif', 'image/webp', 'image/png']) {
    assert.equal(dimensions(mime, jpeg), null);
  }
  assert.equal(dimensions('image/jpeg', png + end), null);
  assert.equal(dimensions('image/jpeg', '0' + jpeg), null);
  assert.equal(dimensions('image/jpeg', jpeg.replace('0040', '00xx')), null);
});

test('CAT721 caps the file at 1 MiB and each dimension at 2048 pixels', () => {
  assert.deepEqual(dimensions('image/jpeg', jpeg.replace('004000c8', '08000800')), { width: 2048, height: 2048 });
  for (const shape of ['080100c8', '00400801', '000000c8', '00400000']) {
    assert.equal(dimensions('image/jpeg', jpeg.replace('004000c8', shape)), null);
  }
  assert.equal(dimensions('image/png', png.replace('00000002','00000801') + end), null);
  assert.equal(dimensions('image/jpeg', jpeg.slice(0,-4) + '00'.repeat(1024 * 1024) + 'ffd9'), null);
});
