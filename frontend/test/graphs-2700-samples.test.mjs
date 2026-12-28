import assert from 'node:assert/strict';
import test from 'node:test';
import { BlockSamples, sizeSamples } from '../src/app/components/graphs/block-samples.ts';

const fee = (timestamp, avgHeight, avgFees, USD = 60000) => ({timestamp, avgHeight, avgFees, USD});
const size = (timestamp, avgHeight, avgSize) => ({timestamp, avgHeight, avgSize});
const wt = (timestamp, avgHeight, avgWeight) => ({timestamp, avgHeight, avgWeight});

test('Chart reader pairs weights on timestamp and height, and quarantines contradictions', () => {
  const samples = sizeSamples([size(1, 60, 2), size(1, 61, 7), size(2, 60, 6), size(3, 63, 10)], [
    wt(1, 60, 9), wt(1, 61, 28), wt(2,60,24), wt(1,60,8), wt(1,61,28), wt(3,63,0),
  ]);
  assert.equal(samples.rows.length, 4);
  assert.deepEqual(samples.rows.map(s => s.extra), [null,28,24,null]);
  assert.equal(samples.rows[0].conflict, true);
  assert.ok(samples.csv().includes('60,2,,,1'));
  assert.ok(samples.csv().includes('61,7,28,0.25,0'));
});

test('Chart reader drops exact repeats without merging distinct heights or unlabelled points', () => {
  const actual = new BlockSamples('fees', [
    fee(2,2,3),fee(1,1,2),fee(2,2,3),fee(2,5,3),fee(2,5,4),fee(3,null,3),fee(3,null,3),
  ]);
  assert.deepEqual(actual.rows.map(r=>r.height), [1,2,5,5,null,null]);
  assert.equal(actual.skipped,1);
  assert.equal(actual.rows.at(-1).value,3);
});

test('Chart reader rejects invalid samples and keeps zero amounts and unquoted fees', () => {
  const actual = new BlockSamples('fees', [null,fee(0,0,3),fee(1,2,-1),fee(5,12,0),fee(9,2,0.125,null),
    fee(11,12,'8'),fee(1700000000000,1,12), fee(15,14,1,0)]);
  assert.equal(actual.skipped,5);
  assert.deepEqual(actual.rows.map(r=>r.value),[0,0.125,1]);
  assert.deepEqual(actual.rows.map(r=>r.extra), [0,null,null]);
  assert.ok(actual.csv().includes('2,0.125,\r\n'));
  assert.equal(actual.high,2);
  assert.equal(actual.low,0);
});

test('Chart reader nearest sample follows actual timestamps, resolving ties forward', () => {
  const actual = new BlockSamples('fees',[fee(5,4,1),fee(1,1,2),fee(2,3,4),fee(2,2,5),fee(22,21,0)]);
  assert.deepEqual([0,2,4.99,6,13.5,50].map(t=>actual.nearest(t)),[0,1,3,3,4,4]);
});

test('Chart reader searches only exact normalized average heights, not approximate matches', () => {
  const s = sizeSamples([size(2,2002,0),size(4,2000,2),size(1,2003,3)],[]);
  assert.deepEqual(['＃２，０００','# 2,000','2003','2001','2,00','1e3','0x7D0','','9'.repeat(30)].map(h=>s.byHeight(h)),[2,2,0,-1,-1,-1,-1,-1,-1]);
});

test('Chart reader exports the selected interval chronologically, including each endpoint', () => {
  const actual = new BlockSamples('fees',[fee(3,3,3),fee(2,2,2),fee(1,1,1)]);
  actual.ref = 2;
  actual.index = 1;
  const csv = actual.csv();
  actual.ref = 1;
  actual.index = 2;
  assert.equal(actual.csv(),csv);
  assert.equal(actual.count,2);
  assert.equal(csv.split('\r\n').length,3);
  assert.ok(csv.split('\r\n')[1].startsWith('1970-01-01T00:00:02.000Z,2,2,2,'));
  actual.ref = 2;
  assert.equal(actual.count,1);
  actual.ref = null;
  assert.equal(actual.count,3);
});

test('Chart reader skips empty periods and chooses most recent tied high and low', () => {
  const empty = sizeSamples([],[]);
  assert.equal(empty.count,0);
  assert.equal(empty.point,undefined);
  const values = sizeSamples([size(1,1,0),size(2,2,9),size(3,3,9),size(4,4,0)],undefined);
  assert.deepEqual([values.low,values.high,values.last],[3,2,3]);
});

test('Fractional satoshi CSV export avoids floating point noise in the dollar quote', () => {
  const s = new BlockSamples('fees', [fee(12,9,0.125),fee(13,10,1)]);
  assert.deepEqual(s.csv().split('\r\n').slice(1).map(row => row.split(',').at(-1)), ['0.000075','0.0006']);
});
