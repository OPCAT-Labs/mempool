import assert from 'node:assert/strict';
import test from 'node:test';
import * as feed from '../src/app/shared/block-feed.ts';
import { feedNext, feedSnapshot, feedWindow, usableHeader, usablePool } from '../src/app/shared/block-feed.ts';

const id = n => n.toString(16).padStart(64,'0');
const row = height => ({ height, id: id(height + 1), previousblockhash: id(height), timestamp: 1798010000 - height, size: 320 });
const payload = { blocks: [row(1), row(2)], mempoolInfo: { size: 7, bytes: 997 }, fees: { minimumFee: 0.001 } };

test('live pool counters and snapshots require finite nonnegative integer sizes and bytes', () => {
  assert.equal(usablePool({size:0, bytes:0}), true);
  assert.equal(usablePool(payload.mempoolInfo), true);
  for (const bad of [undefined, null, false, '', '5', 0.4, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    for (const info of [{size:bad, bytes:200}, {size:2, bytes:bad}]) {
      assert.equal(usablePool(info), false);
      assert.equal(feedSnapshot({...payload, mempoolInfo:info}, 0), null);
    }
  }
  assert.equal(usablePool(undefined), false);
  assert.equal(usablePool(null), false);
  assert.ok(feedSnapshot({blocks:payload.blocks}, 0));
});

test('init and REST lists share a descending display order without changing the input', () => {
  const ascending = Object.freeze([row(1), row(2), row(3)]);
  const expected = [...ascending].reverse();
  assert.deepEqual(feedWindow(ascending, 1), expected);
  assert.deepEqual(feedWindow(expected, 3), expected);
  assert.deepEqual(feedWindow([row(0)], -1), [row(0)]);
  assert.equal(feedWindow(expected, 4), null);
  assert.equal(ascending[0].height, 1);
});

test('unusable heights, identifiers, timestamps and sizes cannot mark a socket live', () => {
  for (const height of [-1, 2.3, '2', null, NaN, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(usableHeader({ ...row(2), height }), false);
  }
  for (const bad of [undefined, null, {}, [], { ...row(2), id: 'x'.repeat(64) },
    { ...row(2), timestamp: 1798010000000 }, { ...row(2), size: -1 }]) {
    assert.equal(feedWindow([row(1), bad], -1), null);
  }
  for (const bad of [null, {}, [], 'oops']) { assert.equal(feedWindow(bad, -1), null); }
});

test('holes, duplicate heights, reused IDs and conflicting parent links reject the batch', () => {
  for (const bad of [row(1), row(3), { ...row(2), id: row(1).id }, { ...row(2), previousblockhash: id(99) }]) {
    assert.equal(feedWindow([bad, row(1)], 0), null);
  }
});

test('same-height updates including empty pools and coherent replacement chains remain eligible', () => {
  assert.equal(feedSnapshot(payload, 3), null);
  const replacement = { ...row(2), id: id(66) };
  const snapshot = feedSnapshot({ blocks: [replacement, row(1)], mempoolInfo: { size: 0, bytes: 0 },
    fees: { minimumFee: 0 }, transactions: [] }, 2);
  assert.equal(snapshot.blocks[0].id, id(66));
  assert.equal(snapshot.mempoolInfo.size, 0);
  assert.equal(snapshot.fees.minimumFee, 0);
  assert.deepEqual(snapshot.transactions, []);
});

test('a stale or malformed response cannot overwrite the last usable counters', () => {
  for (const invalid of [null, { blocks: [] }, { ...payload, mempoolInfo: { size: -1, bytes: 20 } },
    { ...payload, mempoolInfo: { size: 4, bytes: '2' } }, { ...payload, fees: { minimumFee: 'NaN' } },
    { ...payload, transactions: {} }]) {
    assert.equal(feedSnapshot(invalid, 0), null);
  }
  assert.deepEqual(feedSnapshot(payload, 2).blocks.map(b => b.height), [2,1]);
});

test('mixed-case identifiers and links become canonical without editing the input', () => {
  const raw = Object.freeze([Object.freeze({...row(12), id:id(13).toUpperCase(), previousblockhash:id(12).toUpperCase()}),
    Object.freeze(row(11))]);
  assert.deepEqual(feedWindow(raw, 12), [row(12),row(11)]);
  assert.equal(raw[0].id, id(13).toUpperCase());
  assert.equal(feedSnapshot({blocks:raw}, 12).blocks[0].previousblockhash, id(12));
});

test('a window cannot reuse a hash in another case or point its oldest block back inside', () => {
  const high = row(12), low = row(10);
  assert.equal(feedWindow([{...high, id:low.id.toUpperCase()}, row(11), low], 0), null);
  assert.equal(feedWindow([high, row(11), {...low, previousblockhash:high.id.toUpperCase()}], 0), null);
  assert.equal(feedWindow([{...low, previousblockhash:low.id.toUpperCase()}], 0), null);
});

test('only genesis can omit a parent, including at the end of a short snapshot', () => {
  for (const previousblockhash of [null, undefined, [], 'not an id', 3]) {
    assert.equal(usableHeader({...row(99), previousblockhash}), false);
  }
  assert.equal(usableHeader({...row(0),previousblockhash:null}), true);
  assert.equal(usableHeader({...row(0),previousblockhash:undefined}), true);
  assert.equal(usableHeader({...row(0),previousblockhash:id(99)}), false);
});

test('a snapshot may replace a branch but cannot move an existing ID or rewrite its parent', () => {
  const known = [row(12), row(11), row(10)];
  assert.equal(feedSnapshot({blocks:[{...row(13),id:id(11).toUpperCase()}]}, 12, known), null);
  assert.equal(feedSnapshot({blocks:[{...row(12),previousblockhash:id(64)}]}, 12, known), null);
  const replacement = {...row(12),id:id(101)};
  assert.deepEqual(feedSnapshot({blocks:[row(11),replacement]}, 12, known).blocks, [replacement,row(11)]);
});

test('a live update can repeat the current tip or supply exactly one new child', () => {
  const known = [row(12), row(11), row(10)];
  assert.deepEqual(feedNext({...row(12),id:id(13).toUpperCase()}, known), row(12));
  assert.deepEqual(feedNext({...row(13),previousblockhash:id(13).toUpperCase()}, known), row(13));
  for (const bad of [row(10), row(14), {...row(12),previousblockhash:id(15)},
    {...row(13),id:id(11).toUpperCase()}, {...row(13),id:id(13)}, {...row(13),previousblockhash:id(12)}]) {
    assert.equal(feedNext(bad, known), null);
  }
  assert.equal(feedNext(row(1), []), null);
  assert.deepEqual(feedNext(row(0), []), row(0));
});

test('sparse snapshots and malformed identifiers cannot throw or change the old head', () => {
  const sparse = [row(10), ,row(12)];
  assert.equal(feedWindow(sparse, 0), null);
  const known = Object.freeze([Object.freeze(row(12))]);
  for (const bad of [{}, [], [id(14)], null, 14, true, 'a'.repeat(63)]) {
    assert.equal(feedNext({...row(13),id:bad},known), null);
    assert.equal(feedNext({...row(13),previousblockhash:bad},known), null);
  }
  assert.deepEqual(known, [row(12)]);
});

test('resolved block IDs are exact hex strings and normalized before building URLs', () => {
  assert.equal(feed.blockId(id(15).toUpperCase()), id(15));
  for (const bad of [null, [], [id(15)], id(15) + ' ', 'x'.repeat(64), '../tx', id(15).slice(1)]) {
    assert.equal(feed.blockId(bad), null);
  }
});

test('a detail requires the requested ID and any independently resolved height, including zero', () => {
  const block = Object.freeze({...row(10), id:id(11).toUpperCase(), previousblockhash:id(10).toUpperCase()});
  assert.deepEqual(feed.requestedBlock(block, id(11).toUpperCase()), row(10));
  assert.deepEqual(feed.requestedBlock(block, id(11), 10), row(10));
  assert.equal(feed.requestedBlock(block, id(11), 0), null);
  assert.equal(feed.requestedBlock(block, id(12), 10), null);
  assert.equal(feed.requestedBlock({...block, timestamp:-1}, id(11)), null);
  assert.equal(feed.requestedBlock({...block, previousblockhash:id(11)}, id(11)), null);
  assert.equal(feed.requestedBlock(undefined, id(11)), null);
  assert.deepEqual(feed.requestedBlock(row(0), id(1), 0), row(0));
});

test('a page needs the right start and a continuous range ending at its limit or genesis', () => {
  const page = Object.freeze([row(12),row(11),row(10)]);
  assert.deepEqual(feed.blockPage(page, 3), page);
  assert.deepEqual(feed.blockPage(page, 3, 12), page);
  assert.deepEqual(feed.blockPage([row(0)], 15, 0), [row(0)]);
  assert.deepEqual(feed.blockPage([row(1),row(0)], 15), [row(1),row(0)]);
  for (const anchor of [0, 11, 13, -1, NaN, '12', null]) {
    assert.equal(feed.blockPage(page, 3, anchor), null);
  }
  for (const data of [[], null, {}, page.slice(1), [...page, row(9)], [...page].reverse(),
    [page[0],page[2],page[1]], [...page.slice(0,2), {...page[2],previousblockhash:page[0].id}]]) {
    assert.equal(feed.blockPage(data, 3), null);
  }
});

test('list and export receive the same lower-case IDs and never change a frozen response', () => {
  const top = Object.freeze({...row(12), id:id(13).toUpperCase(), previousblockhash:id(12).toUpperCase()});
  const raw = Object.freeze([top, row(11)]);
  assert.deepEqual(feed.blockPage(raw, 2), [row(12), row(11)]);
  assert.equal(top.id, id(13).toUpperCase());
  assert.equal(feed.blockPage([top, {...row(11),id:top.id.toLowerCase()}], 2), null);
});
