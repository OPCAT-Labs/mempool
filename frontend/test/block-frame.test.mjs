import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentStart, nftMarker } from '../src/app/components/block/block-data.ts';

const prefix = '03636174535501a0510a696d6167652f6a706567004d4c30';
const body = 'ffd8' + '00'.repeat(12360) + 'ffd9';

test('Block data markers select CAT NFT tags but exclude token and collection tags', () => {
  assert.equal(nftMarker(prefix + body), true);
  assert.equal(nftMarker(prefix.toUpperCase()), true);
  for (const value of [false, undefined, '0363617453', '036361745200', '036361745100', prefix + 'a', prefix + 'gg']) {
    assert.equal(nftMarker(value), false);
  }
});

test('The envelope size cap includes its marker and metadata', () => {
  const cap = prefix.padEnd(2 * 1024 * 1024, '0');
  assert.equal(nftMarker(cap), true);
  assert.equal(nftMarker(cap + '00'), false);
});

test('A contiguous original file begins after the envelope and its final byte is included', () => {
  const start = contentStart(prefix + body, body, 190);
  assert.equal(start, 214);
  assert.equal(start + body.length / 2 - 1, 12577);
});

test('Do not link noncontiguous, malformed, ambiguous or unsafe ranges', () => {
  for (const base of [-1, 1.25, null, Number.MAX_SAFE_INTEGER, NaN]) {
    assert.equal(contentStart(prefix + body, body, base), null);
  }
  for (const data of [body, prefix + body + '00', prefix + body.slice(0, 16) + '4d4c30' + body.slice(16)]) {
    assert.equal(contentStart(data, body, 190), null);
  }
  for (const file of ['', '9', prefix + body]) {
    assert.equal(contentStart(prefix + body, file, 190), null);
  }
});
