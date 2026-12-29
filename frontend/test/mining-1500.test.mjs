import assert from 'node:assert/strict';
import test from 'node:test';
import { rankedPools, poolMatches } from '../src/app/components/pool-ranking/ranking-data.ts';
import { loadedBlocks, poolPage } from '../src/app/components/pool/pool-data.ts';

const row = (height, transactions, feeSat) => ({ id: 'ab'.repeat(31) + height, height, transactions, feeSat });
const blocks = [row(78, 0, '0'), row(77, 5, '9007199254740993'), row(72, 3, '16'), row(64, null, null)];
test('pool filters distinguish unavailable records from empty blocks', () => {
  const all = loadedBlocks(blocks, 'all', '');
  assert.equal(all.fees, null);
  assert.equal(all.transactions, null);
  const active = loadedBlocks(blocks, 'active', '');
  assert.deepEqual(active.rows, blocks.slice(1,3));
  assert.equal(active.fees, 9007199254741009n);
  assert.equal(active.transactions, 8);
  const empty = loadedBlocks(blocks, 'empty', '');
  assert.deepEqual(empty.rows, [blocks[0]]);
  assert.equal(empty.fees, 0n);
  assert.equal(empty.transactions, 0);
});
test('height, partial hash, full-width input, filters and no matches', () => {
  assert.deepEqual(loadedBlocks(blocks, 'all', ' ＃７７  ').rows, [blocks[1]]);
  assert.deepEqual(loadedBlocks(blocks, 'active', 'aBAB72').rows, [blocks[2]]);
  assert.deepEqual(loadedBlocks(blocks, 'empty', 'ab72'), { rows: [], fees: null, transactions: null });
});
test('an ID cannot be paged twice at different heights, even with different casing', () => {
  const repeat = { id: blocks[0].id.toUpperCase(), height: 62 };
  assert.throws(() => poolPage([repeat], 64, blocks), /Conflicting/);
  const next = row(62, 0, '0');
  assert.deepEqual(poolPage([blocks[3], next], 64, blocks), [next]);
  assert.equal(poolPage([next, { ...next, id: next.id.toUpperCase() }]).length, 1);
});
const pool = (slug, blockCount) => ({slug, name: slug+' Ocean', blockCount});
const raw = { blockCount: 100, totalEmptyBlock: 2, pools: [pool('a', 10), pool('b', 30), pool('c', 30), pool('d', 5)] };
test('grouping and tie ranking do not mutate the shared cache', () => {
  const { stats, missing } = rankedPools(raw);
  assert.equal(missing, 25);
  assert.equal(stats.totalEmptyBlock, null);
  assert.equal(raw.totalEmptyBlock, 2);
  assert.deepEqual(stats.pools.map(row => row.rank), [1,1,3,4]);
  assert.deepEqual(raw.pools.map(row => row.slug), ['a','b','c','d']);
  assert.equal(raw.pools[0].rank, undefined);
  assert.equal(rankedPools({ ...raw, blockCount: 75 }).stats.totalEmptyBlock, 2);
});
test('conflicting identities and impossible coverage fail closed', () => {
  assert.throws(() => rankedPools({ ...raw, blockCount: 74 }), /Inconsistent/);
  assert.throws(() => rankedPools({ ...raw, pools:[pool('Alpha', 1), pool('alpha', 1)] }), /Inconsistent/);
});
test('pool ranking search preserves whole-period ranks and denominator', () => {
  const { stats } = rankedPools(raw);
  assert.deepEqual(poolMatches(stats,'Ｄ ＯＣＥＡＮ').map(row => row.rank), [4]);
  assert.deepEqual(poolMatches(stats, 'no match'), []);
  assert.equal(stats.blockCount, 100);
});
