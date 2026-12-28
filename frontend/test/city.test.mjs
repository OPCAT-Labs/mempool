import test from 'node:test';
import assert from 'node:assert/strict';
import { cityWindow } from '../src/app/dashboard/city-window.ts';
import { splitDay } from '../src/app/dashboard/day-grid.ts';

const id = height => height.toString(16).padStart(64, '0');
function blocks(height) {
  return Array.from({ length: height + 1 }, (_, n) => ({
    height: height - n,
    id: id(height - n),
    previousblockhash: n < height ? id(height - n - 1) : null,
  }));
}

test('history returns the newest six linked blocks without changing the API response', () => {
  const source = blocks(14);
  assert.deepEqual(cityWindow(source, 14).map(b => b.height), [14, 13, 12, 11, 10, 9]);
  assert.equal(source.length, 15);
  assert.deepEqual(cityWindow(source, 15), []);
  assert.deepEqual(cityWindow(source.slice(0, 5), 14), []);
});

test('history stops at genesis and rejects gaps, malformed ids and broken links', () => {
  for (let height = 0; height < 6; height++) {
    const page = blocks(height);
    assert.deepEqual(cityWindow(page, height), page);
  }
  const gap = blocks(9);
  gap.splice(2, 1);
  assert.deepEqual(cityWindow(gap, 9), []);
  const bad = blocks(9);
  bad[4].previousblockhash = id(2);
  assert.deepEqual(cityWindow(bad, 9), []);
  bad[5].id = bad[4].previousblockhash = 'invalid';
  assert.deepEqual(cityWindow(bad, 9), []);
  for (const anchor of [-1, Infinity, 1.25, NaN]) {
    assert.deepEqual(cityWindow(blocks(2), anchor), []);
  }
});

test('history accepts mixed case, but repeated hashes and cycles leave the selection empty', () => {
  const raw = blocks(17);
  raw[0].id = raw[0].id.toUpperCase();
  raw[2].previousblockhash = raw[2].previousblockhash.toUpperCase();
  assert.deepEqual(cityWindow(raw, 17), blocks(17).slice(0,6));
  assert.equal(raw[2].previousblockhash, id(14).toUpperCase());
  const duplicate = blocks(17);
  duplicate[0].id = duplicate[2].id.toUpperCase();
  assert.deepEqual(cityWindow(duplicate,17), []);
  const cyclic = blocks(17);
  cyclic[5].previousblockhash = cyclic[1].id;
  assert.deepEqual(cityWindow(cyclic,17), []);
});

test('a full day has 96 separate quarter hours with a closed upper boundary', () => {
  const end = 1_800_000_000;
  const values = [900, 86399, 899, 86400, 0, 1800, 10, 0];
  const source = values.map((age, avgHeight) => Object.freeze({ timestamp: end - age, avgFees: 0, avgHeight }));
  const grid = splitDay(Object.freeze(source));
  assert.equal(grid.length, 96);
  assert.equal(grid[0].end, end - 95 * 900);
  assert.equal(grid[95].end, end);
  const rows = i => grid[i].samples.map(r => r.avgHeight);
  assert.deepEqual(rows(0), [1]);
  assert.deepEqual(rows(93), [5]);
  assert.deepEqual(rows(94), [0]);
  assert.deepEqual(rows(95), [2, 4, 6, 7]);
  assert.equal(grid.flatMap(c => c.samples).length, source.length - 1);
});

test('missing activity produces empty, independent cells, never a synthetic fee sample', () => {
  const cells = splitDay([]);
  assert.equal(cells.length, 96);
  assert.ok(cells.every(c => c.samples.length === 0));
  assert.notEqual(cells[0].samples, cells[1].samples);
});
