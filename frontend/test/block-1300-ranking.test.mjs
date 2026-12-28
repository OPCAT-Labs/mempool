import test from 'node:test';
import assert from 'node:assert/strict';
import { rankedRecords, recordSearch, visibleId, recordBytes } from '../src/app/components/block/record-ranking.ts';

const first = '0'.repeat(64);
const rows = [1, 2, 3].map((i) => ({ txid: 'a'.repeat(32) + i.toString(16) + 'f'.repeat(31), vsize: i === 1 ? 50 : 100, fee: i === 3 ? 2 : 1 }));
const ranks = rankedRecords(rows, 'rate');

test('rate ties retain block positions and leave the verified input order alone', () => {
  assert.deepEqual(ranks.map(r => r.position), [1,3,2]);
  assert.deepEqual(rankedRecords(rows, 'size').map(r => r.position), [2,3,1]);
  assert.deepEqual(rankedRecords(rows, 'fee').map(r => r.position), [3,1,2]);
  assert.equal(rows[0].vsize, 50);
});

test('position filters use the original record index, with zero outside user rankings', () => {
  assert.deepEqual(recordSearch(ranks, first, '#2').matches, [ranks[2]]);
  assert.equal(recordSearch(ranks, first, ' #0 ').system, first);
  assert.equal(recordSearch(ranks, first, first).system, first);
  assert.deepEqual(recordSearch(ranks, first, '#4').matches, []);
  assert.equal(recordSearch(ranks, first, '#01').invalid, true);
});

test('ID lookup normalizes a pasted prefix and rejects a valid ID followed by junk', () => {
  assert.deepEqual(recordSearch(ranks, first, ' 0X' + rows[0].txid.toUpperCase() + ' ').matches, [ranks[0]]);
  for (const query of [rows[0].txid+'c',rows[0].txid+'z','0x','0x0xabcdef','-1']) {
    assert.equal(recordSearch(ranks, first, query).invalid, true);
  }
  assert.deepEqual(recordSearch(ranks, first, 'a1F').matches, [ranks[0]]);
  assert.equal(recordSearch(ranks, first, '  ').matches, ranks);
});

test('short hash fragments are visible at the beginning, middle and end of a long ID', () => {
  const id='abc'+'0'.repeat(30)+'beef'+'0'.repeat(24)+'def';
  for (const fragment of ['ab','beef','def','0000beef0000']) {
    const label = visibleId(id,fragment);
    assert.equal(label.match,fragment);
    const visible=(label.start+label.match+label.end).replaceAll('…','');
    assert.equal(visible.length,12);
    assert.ok(id.includes(visible));
  }
});

test('compact byte labels reject malformed, zero and unsafe values', () => {
  for (const n of [-1,0,1.2,null,undefined,'3',{},Infinity,Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(recordBytes(n),null);
  }
  assert.equal(recordBytes(123),123);
});
