import assert from 'node:assert/strict';
import test from 'node:test';
import { compareFile } from '../src/app/dashboard/file-compare.ts';

test('comparison reads bytes rather than names or the hex case', () => {
  assert.equal(compareFile(Uint8Array.of(255, 0, 13, 0xd9), 'ff000DD9'), null);
});
test('non-hex, incomplete and empty references cannot give a match', () => {
  for (const value of ['', 'F', '00X0', '0000', 'GG']) {
    assert.throws(() => compareFile(Uint8Array.of(0), value));
  }
});
test('first change and range endpoints agree on an uneven 12,364 byte reference', () => {
  const local = new Uint8Array(12364);
  const changes = [0, 386, 387, 6182, 12363];
  for (const i of changes) local[i] = 254;
  const row = compareFile(local, '00'.repeat(local.length));
  assert.equal(row.offset, 0);
  assert.equal(row.count, 5);
  assert.equal(row.counts[0], 2);
  assert.equal(row.points[1].offset, 387);
  assert.equal(row.points[16].offset, 6182);
  assert.deepEqual(row.points[31], { offset:12363, chain:0, local:254 });
  local.fill(0);
  assert.equal(row.points[31].local, 254);
});
test('every changed byte belongs to exactly one section and at most 32 samples are kept', () => {
  const source = new Uint8Array(12364);
  const result = compareFile(source, 'ff'.repeat(source.length));
  assert.equal(result.count, source.length);
  assert.equal(result.points.length, 32);
  assert.equal(result.counts.reduce((a,b) => a+b, 0), source.length);
  for (let i=0;i<32;i++) assert.equal(result.points[i].offset, Math.ceil(source.length*i/32));
});
