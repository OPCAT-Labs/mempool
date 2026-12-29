import test from 'node:test';
import assert from 'node:assert/strict';
import { batchSize, serial, serials, validPeer } from '../src/app/components/native-assets/art-serials.ts';
import { fitArtwork } from '../src/app/components/native-assets/fit-artwork.ts';

test('the gallery admits zero and whole safe decimal IDs only', () => {
  assert.equal(serial('0'), 0);
  assert.equal(serial(String(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER);
  for (const bad of [null, undefined, '', '00', '+8', '1.2', '1e4', '0x8', '-1', ' 2', '9007199254740992']) {
    assert.equal(serial(bad), null);
  }
});

test('a gallery batch never repeats or rounds a serial at the safe integer limit', () => {
  assert.equal(batchSize, 6);
  assert.deepEqual(serials(0), [0, 1, 2, 3, 4, 5]);
  const limit = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(serials(limit - 1), [limit - 1, limit]);
  assert.deepEqual(serials(limit), [limit]);
  for (const n of [NaN, -1, .1, Infinity, limit + 1]) {
    assert.deepEqual(serials(n), []);
  }
});

test('comparing a second collection requires a distinct canonical identifier', () => {
  const id = 'aa'.repeat(32) + '_0';
  const peer = 'b'.repeat(64);
  assert.equal(validPeer(id, peer + '_0'), true);
  assert.equal(validPeer(id, peer + '_62'), true);
  for (const invalid of [id, peer, peer + '_00', peer.slice(1) + '_0', peer + '_1.1']) {
    assert.equal(validPeer(id, invalid), false);
  }
});

test('the artwork transform skips non-square, opaque or undecodable media', () => {
  const blank = new Uint8ClampedArray(160 * 160 * 4);
  const image = { naturalWidth: 512, naturalHeight: 512, ownerDocument: { createElement: () => ({
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: blank }) }),
  }) } };
  assert.equal(fitArtwork('image/jpeg', image), null);
  assert.equal(fitArtwork('image/png', image), null);
  blank.fill(255);
  assert.equal(fitArtwork('image/png', image), null);
  blank.fill(0);
  blank[3] = 255;
  assert.match(fitArtwork('image/webp', image), /^scale\(6\)/);
  assert.equal(fitArtwork('image/webp', { ...image, naturalWidth: 600 }), null);
  assert.equal(fitArtwork('image/png', { ...image, ownerDocument: { createElement: () => ({ getContext: () => null }) } }), null);
});
