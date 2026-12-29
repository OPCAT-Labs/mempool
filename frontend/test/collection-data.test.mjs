import assert from 'node:assert/strict';
import test from 'node:test';
import { defer, EMPTY, NEVER, of, Subject, throwError } from 'rxjs';
import { TestScheduler } from 'rxjs/testing';
import {
  indexField, collectionHistory, collectionLeaders, isAssetOwner, isIndexedHeight, nftAmount, nftSerial,
} from '../src/app/shared/asset-index.ts';

const owner = 'a1'.repeat(32);
const holder = { address: owner, balance: '7', percentage: 50 };
const first = { total: 1, holders: [holder] };

test('collection holders need the selected network or a script hash', () => {
  for (const testnet of [true, false]) {
    assert.ok(isAssetOwner(owner, testnet));
    assert.equal(isAssetOwner('1' + 'a'.repeat(33), testnet), !testnet);
    assert.equal(isAssetOwner('n' + 'b'.repeat(33), testnet), testnet);
    assert.equal(isAssetOwner([owner], testnet), false);
  }
  assert.deepEqual(collectionLeaders(first, true), [holder]);
  assert.deepEqual(collectionLeaders({total:0, holders:[]}, false), []);
  for (const balance of [0, '0', '01', '1.1', ['2'], null, -1]) {
    assert.equal(collectionLeaders({...first, holders: [{...holder, balance}]}, true), null);
  }
  for (const percentage of ['0', Infinity, ['4'], -1, 101]) {
    assert.equal(collectionLeaders({...first, holders:[{...holder, percentage}]}, false)[0].percentage, null);
  }
  assert.equal(collectionLeaders({total:2, holders:[holder, {...holder, address:owner.toUpperCase()}]}, true), null);
});

test('collection activity distinguishes an empty index from missing or ambiguous rows', () => {
  assert.deepEqual(collectionHistory({ total: 0, txs: [] }), []);
  assert.deepEqual(collectionHistory({ total: 1, txs: [owner.toUpperCase()] }), [owner]);
  for (const data of [null, {}, {total:1,txs:[]}, {total:0,txs:[owner]}, {total:1,txs:[[owner]]},
    {total:2,txs:[owner,owner.toUpperCase()]}, {total:1,txs:['invalid']}]) {
    assert.equal(collectionHistory(data), null);
  }
  const txs = Array.from({length:5}, (_, i) => String(i).repeat(64));
  assert.deepEqual(collectionHistory({total:79, txs}), txs);
});

test('decimal amounts remain exact and serials are never coerced or silently rounded', () => {
  assert.equal(nftAmount('9007199254740992'), '9007199254740992');
  assert.equal(nftSerial('9007199254740991'), '9007199254740991');
  assert.equal(nftSerial(0), '0');
  for (const x of [['0'], {}, false, '0.1', ' 1 ', '01', '1e1', '9007199254740992', -1, null]) {
    assert.equal(nftSerial(x), null);
  }
  for (const x of [-1, 3.5, 2147483647, '10', [], null]) { assert.equal(isIndexedHeight(x), false); }
  assert.equal(isIndexedHeight(0), true);
});

test('retrying a field preserves successful data and ignores extra triggers in flight', () => {
  const clock = new TestScheduler(assert.deepEqual);
  const signal = new Subject();
  const times = [], result = [];
  clock.run(() => {
    const responses = [throwError(() => ({status:503})), throwError(() => ({status:503})), of(0)];
    indexField(defer(() => {
      times.push(clock.now());
      return responses.shift();
    }), signal).subscribe(x => result.push(x));
    for (const t of [150, 900, 1200]) {clock.schedule(() => signal.next(), t);}
  });
  assert.deepEqual(times, [0, 500, 900]);
  assert.deepEqual(result, [undefined, null, undefined, 0]);
});

test('field timeout, empty completion, malformed data and rate limiting leave explicit recovery available', () => {
  for (const firstRead of [NEVER, EMPTY, of(null), throwError(() => ({status:429}))]) {
    const clock = new TestScheduler(assert.deepEqual);
    const signal = new Subject();
    const times = [], result = [];
    clock.run(() => {
      indexField(defer(() => {
        times.push(clock.now());
        return times.length === 1 ? firstRead : of('0');
      }), signal).subscribe(x => result.push(x));
      clock.schedule(() => signal.next(), 12001);
    });
    assert.deepEqual(times, [0, 12001]);
    assert.deepEqual(result, [undefined, null, undefined, '0']);
  }
});
