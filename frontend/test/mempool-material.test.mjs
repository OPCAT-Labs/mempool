import test from 'node:test';
import assert from 'node:assert/strict';
import { assemblyDuration, MaterialFeed, settledAmount, towerProfile } from '../src/app/dashboard/mempool-material.ts';

const ids = Array.from({length: 100}, (_, i) => (i + 1).toString(16).padStart(64, '0'));
const delta = (sequence, added, removed = []) => ({sequence, added, removed, mined: [], replaced: []});

test('a large intake keeps every unique transaction and ignores replayed updates', () => {
  const feed = new MaterialFeed();
  assert.deepEqual(feed.accept(delta(12, [...ids, ids[0], 'bad'])).added, ids);
  assert.equal(feed.accept(delta(12, ids)), null);
  assert.equal(feed.accept(delta(11, ids)), null);
  assert.equal(feed.accept(delta(13, ids)), null);
});

test('a replacement operates the crane once, and a mined transaction may return', () => {
  const feed = new MaterialFeed();
  const [a, b] = ids;
  feed.accept(delta(10,[a]));
  assert.deepEqual(feed.accept({...delta(11,[b]),replaced:[{replaced:a,by:b}]}), {added:[b],removed:[a]});
  assert.deepEqual(feed.accept({...delta(12,[]),mined:[b]}), {added:[],removed:[b]});
  assert.deepEqual(feed.accept(delta(13,[b])).added,[b]);
});

test('volume, count and removals affect the static tower independently', () => {
  assert.deepEqual(towerProfile(0, 0), {rise:0, windows:0});
  assert.equal(towerProfile(23, 50000).windows, 23);
  assert.equal(towerProfile(95, 50000).windows, 48);
  assert.ok(towerProfile(12, 50000).rise > towerProfile(12, 3000).rise);
  assert.ok(towerProfile(52, 50000).rise > towerProfile(51, 50000).rise);
  assert.ok(towerProfile(1000000, 1e9).rise <= 48);
});

test('both intake count and data volume influence the finite cycle', () => {
  assert.equal(assemblyDuration(0, 100), 0);
  assert.ok(assemblyDuration(8, 10000) > assemblyDuration(2, 10000));
  assert.ok(assemblyDuration(1, 50000) > assemblyDuration(1, 500));
  assert.ok(assemblyDuration(100000, 1e9) <= 2800);
});

test('replacement IDs are counted once, with or without a separate added list', () => {
  const [a, b, c] = ids;
  const feed = new MaterialFeed();
  feed.accept(delta(1, [a]));
  assert.deepEqual(feed.accept({...delta(2, []), replaced: [{replaced: a, by: b}]}), {added:[b], removed:[a]});
  assert.equal(feed.accept(delta(3, [b])), null);
  assert.deepEqual(feed.accept({...delta(4, [c]), replaced: [{replaced: b, by: c}]}), {added:[c], removed:[b]});
});

test('bad pushes do not consume the next usable sequence or poison later IDs', () => {
  const feed = new MaterialFeed();
  assert.equal(feed.accept({...delta(1, [ids[0]]), replaced: 'unknown'}), null);
  assert.equal(feed.accept({...delta(1, []), added: {}}), null);
  assert.deepEqual(feed.accept({...delta(1, [ids[0]], ['bad']), replaced: [null]}), {added:[ids[0]], removed:[]});
  assert.deepEqual(feed.accept(delta(2, [ids[1]])), {added:[ids[1]], removed:[]});
});

const [a, b, c, d, e] = ['ab', 'cd', 'de', 'ef', 'fa'].map(pair => pair.repeat(32));

test('a transaction launches only once across hex spellings and returns after removal', () => {
  const feed = new MaterialFeed();
  const mixed = 'Ab'.repeat(32);
  assert.deepEqual(feed.accept(delta(0, [mixed, b, a, b.toUpperCase(), c.toUpperCase()])),
    {added:[a,b,c], removed:[]});
  assert.equal(feed.accept(delta(1, [a.toUpperCase(), mixed])), null);
  assert.deepEqual(feed.accept({...delta(2, [], [mixed, a]), mined:[b.toUpperCase()],
    replaced:[{replaced:c.toUpperCase(), by:d.toUpperCase()}]}), {added:[d], removed:[a,b,c]});
  assert.deepEqual(feed.accept(delta(3, [a, b, c, d])), {added:[a,b,c], removed:[]});
});

test('same-frame conflicts cancel before launch and replacement chains emit only the survivor', () => {
  const feed = new MaterialFeed();
  assert.deepEqual(feed.accept({...delta(1, [a,b,c,d,e], [a.toUpperCase()]), mined:[b.toUpperCase()],
    replaced:[{replaced:c.toUpperCase(), by:d}, {replaced:d.toUpperCase(), by:e.toUpperCase()}]}),
    {added:[e], removed:[a,b,c,d]});
  assert.deepEqual(feed.accept(delta(2, [a,b,c,d,e])), {added:[a,b,c,d], removed:[]});
});

test('unusable nonempty frames allow correction without changing membership', () => {
  const feed = new MaterialFeed();
  feed.accept(delta(1, [a]));
  for (const change of [
    {added:[a + ' ', null, {}, 'g'.repeat(64), 4]},
    {removed:[[]]}, {mined:[a.slice(1)]}, {replaced:[null, {replaced:a, by:'bad'}]},
    {replaced:[{replaced:'bad', by:b}]}, {replaced:[{replaced:a, by:a.toUpperCase()}]},
  ]) {
    assert.equal(feed.accept({...delta(2, []), ...change}), null);
  }
  assert.deepEqual(feed.accept(delta(2, [a,b])), {added:[b], removed:[]});
  assert.equal(feed.accept(delta(2, [c])), null);
});

test('a self-replacement cannot remove an existing transaction or silence a valid addition', () => {
  const feed = new MaterialFeed();
  feed.accept(delta(1, [a]));
  assert.deepEqual(feed.accept({...delta(2, [b]), replaced:[{replaced:a, by:a}]}), {added:[b], removed:[]});
  assert.equal(feed.accept(delta(3, [a,b])), null);
  assert.deepEqual(feed.accept({...delta(4, [c]), replaced:[{replaced:c, by:c.toUpperCase()}]}),
    {added:[c], removed:[]});
});

test('empty frames, duplicates and partially valid changes still advance the sequence', () => {
  const feed = new MaterialFeed();
  assert.equal(feed.accept(delta(3, [])), null);
  assert.equal(feed.accept(delta(3, [a])), null);
  assert.deepEqual(feed.accept({sequence:4, added:[a, null]}), {added:[a], removed:[]});
  assert.equal(feed.accept(delta(4, [b])), null);
  assert.equal(feed.accept(delta(5, [a])), null);
  assert.equal(feed.accept(delta(5, [c])), null);
  assert.equal(feed.accept(delta(1, [d])), null);
});

test('delayed totals can complete sequence zero once without replaying the transaction', () => {
  const feed = new MaterialFeed();
  const first = delta(0, [a]);
  assert.deepEqual(feed.accept(first), {added:[a], removed:[]});
  assert.equal(feed.accept(first), null);
  assert.equal(feed.acceptTotals(first), true);
  assert.equal(feed.acceptTotals(first), false);
  const newer = delta(2, [a]);
  assert.equal(feed.accept(newer), null);
  assert.equal(feed.acceptTotals(delta(1,[b])), false);
  assert.equal(feed.acceptTotals(newer), true);
  assert.equal(feed.acceptTotals(first), false);
});

test('independent pool counters close gaps and never consume a future correction', () => {
  const feed = new MaterialFeed();
  const empty = delta(1, []);
  assert.equal(feed.acceptTotals(), true);
  assert.equal(feed.accept(empty), null);
  assert.equal(feed.acceptTotals(), true);
  assert.equal(feed.acceptTotals(empty), false);
  const damaged = delta(2, [undefined]);
  assert.equal(feed.accept(damaged), null);
  assert.equal(feed.acceptTotals(damaged), false);
  const fixed = delta(2, [a]);
  assert.deepEqual(feed.accept(fixed), {added:[a], removed:[]});
  assert.equal(feed.acceptTotals(fixed), true);
  assert.equal(feed.acceptTotals(), true);
  assert.equal(feed.acceptTotals(), true);
});

test('out-of-order totals and IDs never tear down installed windows on an addition', () => {
  let shown = settledAmount(10, 0, 0);
  assert.equal(shown, 10);
  for (const [count, flight, expected] of [[10,4,10], [14,4,10], [14,2,12], [14,0,14], [5,0,5]]) {
    shown = settledAmount(count, flight, shown);
    assert.equal(shown, expected);
  }
  assert.equal(settledAmount(14, 4, 14), 14);
  assert.equal(settledAmount(0, 0, 4), 0);
  assert.equal(settledAmount(null, 0, 4), 0);
  assert.equal(settledAmount(12, 1.25, 10), 10.75);
});
