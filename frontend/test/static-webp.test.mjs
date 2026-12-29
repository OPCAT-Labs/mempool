import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dimensions } from '../src/app/components/native-assets/bitmap.ts';

function header(width = 512, height = 512) {
  // Header check only. Browser preview still requires successful decoding.
  const data = Buffer.alloc(58);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WEBPVP8X', 8);
  data.writeUInt32LE(10, 16);
  data[20] = 16;
  data.writeUIntLE(width - 1, 24, 3);
  data.writeUIntLE(height - 1, 27, 3);
  data.write('ALPH', 30);
  data.writeUInt32LE(2, 34);
  data.write('VP8 ', 40);
  data.writeUInt32LE(10, 44);
  data.writeUIntBE(0x9d012a, 51, 3);
  data.writeUInt16LE(width, 54);
  data.writeUInt16LE(height, 56);
  return data;
}

const read = data => dimensions('image/webp', data.toString('hex'));

test('Static WebP accepts bounded matching alpha canvas and keyframe headers', () => {
  assert.deepEqual(read(header()), { width: 512, height: 512 });
  assert.deepEqual(read(header(2048, 8)), { width: 2048, height: 8 });
  assert.equal(read(header(2049, 8)), null);
  assert.equal(read(header(32, 2049)), null);
});

test('Animated, truncated, inconsistent or foreign WebP headers never reach preview', () => {
  for (const offset of [0, 4, 8, 16, 20, 21, 24, 27, 30, 34, 40, 44, 48, 51, 54, 56]) {
    const data = header();
    data[offset] ^= offset === 20 ? 2 : 1;
    assert.equal(read(data), null, 'offset ' + offset);
  }
  assert.equal(read(header().subarray(0, 57)), null);
  assert.equal(read(Buffer.concat([header(), Buffer.of(0)])), null);
  assert.equal(dimensions('image/svg+xml', header().toString('hex')), null);
  assert.equal(read(Buffer.from('<svg onload="alert(1)"/>')), null);
});
