import test from 'node:test';
import assert from 'node:assert/strict';
import { imageSlices, commitmentStart } from '../src/app/components/transaction/packet-lens.ts';

const intro = '03636174535501a0510a696d6167652f6a70656700';
const packet = intro + '4d4c30' + 'ab'.repeat(12364);
const digest = '661ff993cddc2f822ec78e1d3456474074a0bebabe9b90741d747584352a1ff8';
const state = '00002000' + digest + '1f084efcc8a2a14e26d77423592b4e4497ebe41c';

test('the CAT JPEG fixture starts after a single metadata byte, MIME and length prefix', () => {
  assert.deepEqual(imageSlices(packet.toUpperCase()), {
    meta: { start: 7, size: 1 }, mime: { start: 10, size: 10 },
    body: { start: 24, size: 12364 }, type: 'image/jpeg',
  });
});

test('the WebP example has 279 bytes of metadata, so its body begins at 304', () => {
  const webp = '0363617453554d1701' + 'ee'.repeat(279) + '510a696d6167652f77656270004dda1a' + '01'.repeat(6874);
  const slices = imageSlices(webp);
  assert.equal(slices.type, 'image/webp');
  assert.deepEqual(slices.body, { start: 304, size: 6874 });
  assert.deepEqual(slices.meta, { start: 9, size: 279 });
});

test('push lengths are unsigned little endian and end exactly at the field boundary', () => {
  for (const [length, push] of [[3, '03'], [76, '4c4c'], [256, '4d0001'], [65536, '4e00000100']]) {
    const hex = intro + push + '00'.repeat(length);
    const { body } = imageSlices(hex);
    assert.equal(body.start + body.size, hex.length / 2);
    assert.equal(body.size, length);
    assert.equal(imageSlices(hex.slice(0, -2)), null);
    assert.equal(imageSlices(hex + '0100'), null);
  }
});

test('a segmented, oversized or incomplete field never implies a linear file-to-transaction offset', () => {
  for (const value of ['', null, packet + 'e', packet + '01ab', intro + '01ab01cd', intro + '4effffffff',
    intro + '00', intro + '4c', intro + '4d1e', intro + '4e0000', intro + '4e01001000' + '00'.repeat(1048577),
    packet.replace('7453', '7452'), packet.replace('7453', '7451'), packet.replace('55', '59'),
    packet.replace('55', '63'), packet.replace('a0', 'zz')]) {
    assert.equal(imageSlices(value), null);
  }
});

test('SVG, HTML and unsupported formats are excluded before any image decode', () => {
  for (const mime of ['image/svg+xml', 'image/gif', 'text/html', 'application/javascript', 'image/jpeg\0']) {
    const type = mime.length.toString(16).padStart(2, '0') + Buffer.from(mime).toString('hex');
    assert.equal(imageSlices('03636174535501a051' + type + '0001ff'), null);
  }
});

test('commitment location follows the variable-length serial and the exact expected digest', () => {
  assert.equal(commitmentStart(state, digest), 4);
  assert.equal(commitmentStart('010001' + state.slice(4), digest), 5);
  assert.equal(commitmentStart('0100' + state.slice(4), digest), null);
  assert.equal(commitmentStart(state, '00'.repeat(32)), null);
  assert.equal(commitmentStart(state.replace('2000', '2100'), digest), null);
  assert.equal(commitmentStart(state.slice(0, -2), digest), null);
});
