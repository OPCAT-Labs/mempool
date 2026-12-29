import test from 'node:test';
import assert from 'node:assert/strict';
import { dayCsv, extremePeriod, heightPosition, periodFee, splitDay } from '../src/app/dashboard/day-grid.ts';
import { meteorShower, launchSpacing } from '../src/app/dashboard/meteor-route.ts';

const sample = (avgHeight, avgFees, timestamp = 100000) => ({ avgHeight, avgFees, timestamp });
const cells = splitDay([sample(1, 0, 95500), sample(2, 1, 96400), sample(3, null, 97300),
  sample(4, 0, 98200), sample(5, 1, 99100), sample(449167, 0, 99999), sample(449168, 3)]);
test('24h map has no duplicated boundary blocks', () => {
  const parts = splitDay([sample(1, 0, 13600), sample(2, 0, 13601), sample(3, 0, 99100), sample(4, 0, 99101), sample(5, 0)]);
  assert.equal(parts.length, 96);
  assert.deepEqual([0, 94, 95].map(i => parts[i].samples.map(s => s.avgHeight)), [[2], [3], [4, 5]]);
});
test('a real zero is a fee reading but missing, fractional or unsafe values cannot become totals', () => {
  assert.equal(periodFee([sample(0, 0)]), 0);
  for (const row of [sample(-1, 1), sample(2.5, 1), sample(2, null), sample(2, undefined), sample(2, -1),
    sample(2, .2), sample(2, NaN), sample(2, Infinity), sample(2, Number.MAX_SAFE_INTEGER)]) {
    assert.equal(periodFee([sample(1, 1), row]), null);
  }
  assert.equal(periodFee([]), null);
});
test('height search accepts full-width pasted values and maps to the exact row', () => {
  assert.deepEqual(heightPosition(cells,' ＃ ４４９，１６８ '), [95, 1]);
  assert.deepEqual(heightPosition(cells,'#449167'), [95, 0]);
  for (const value of ['44,9167', '4491,67', '449167.0', '449167e0', '-449167', '', '#', '6', '9007199254740992']) {
    assert.equal(heightPosition(cells,value), null);
  }
});
test('extrema ignore gaps and prefer the latest tie even for zero fees', () => {
  assert.equal(extremePeriod(cells, true, true), 93);
  assert.equal(extremePeriod(cells, true, false), 95);
  assert.equal(extremePeriod(cells, false, true), 94);
  assert.equal(extremePeriod(splitDay([sample(0, null)]), true, false), -1);
});
test('CSV keeps network, UTC times, true zeros and blank estimates separate', () => {
  const rows = dayCsv(splitDay([sample(3.5, 5), sample(4, null), sample(5, 0)]), true).split('\r\n');
  assert.equal(rows.length, 4);
  assert.match(rows[1], /^testnet,.*Z,.*Z,3\.5,false,$/);
  assert.match(rows[2], /,4,true,$/);
  assert.match(rows[3], /,5,true,0$/);
  assert.equal(dayCsv(splitDay([]), false).split('\n').length, 1);
});
test('1000 transactions keep one star per ID, a visible size floor and ordered impact times', () => {
  const ids = Array.from({ length: 1000 }, (_, i) => (i % 2 ? '0' : 'f').repeat(60) + i.toString(16).padStart(4, '0'));
  const stars = meteorShower(ids);
  assert.deepEqual(stars.map(star => star.id), ids);
  for (const [i, star] of stars.entries()) {
    assert.ok(star.size >= .64 * .48 && star.spread > 0 && star.spread < 1);
    if (i) {
      const last = stars[i - 1];
      assert.ok((star.delay + star.duration) - (last.delay + last.duration) >= 6);
    }
  }
});
test('separate pushes continue lane assignment even with identical transaction suffixes', () => {
  const id = 'a'.repeat(64);
  assert.equal(launchSpacing(1), 90);
  assert.equal(launchSpacing(10000), 10);
  assert.equal(meteorShower([id], 1, 40)[0].spread, meteorShower([id, id], 0, 40)[1].spread);
  assert.equal(meteorShower([id])[0].size, 1);
  assert.equal(new Set(meteorShower(Array(192).fill(id)).map(star => star.spread)).size, 192);
});
