import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY, NEVER, Subject, firstValueFrom, of, throwError } from 'rxjs';
import { TestScheduler } from 'rxjs/testing';
import { CatTokenCache, isTokenKey } from '../src/app/services/cat-token-cache.ts';

const script = 'ab'.repeat(32);
const tokenId = 'cd'.repeat(32) + '_0';
const token = { tokenId, tokenScriptHash: script, minterScriptHash: 'ef'.repeat(32),
  decimals: 8, name: 'Test', symbol: 'T' };
const read = (cache, key, lookup, network = '') => firstValueFrom(cache.read(network, key, lookup));

test('only script hashes and canonical uint32 outpoints reach the tracker', async () => {
  for (const key of [script, tokenId, script.toUpperCase() + '_4294967295']) {
    assert.equal(isTokenKey(key), true);
  }
  let lookups = 0;
  const cache = new CatTokenCache();
  for (const key of [null, [script], script.slice(1), script + ' ', script + '_', script + '_01',
    script + '_1.5', script + '_4294967296', tokenId + '_1', script + '_-1', script + '_1e3']) {
    assert.equal(isTokenKey(key), false);
    assert.equal(await read(cache, key, () => { lookups++; return of(token); }), null);
  }
  assert.equal(lookups, 0);
});

test('overlapping subscribers share one lookup and normalize valid identifiers', async () => {
  const cache = new CatTokenCache();
  const response = new Subject();
  const keys = [];
  const lookup = key => { keys.push(key); return response; };
  const first = cache.read('', script.toUpperCase(), lookup);
  assert.deepEqual(keys, []);
  const results = [firstValueFrom(first), read(cache, script, lookup)];
  response.next({ ...token, tokenId: tokenId.toUpperCase(), tokenScriptHash: script.toUpperCase(),
    minterScriptHash: token.minterScriptHash.toUpperCase() });
  assert.deepEqual(await Promise.all(results), [token, token]);
  assert.deepEqual(await firstValueFrom(first), token);
  assert.deepEqual(keys, [script]);
});

test('separate networks and distinct query keys never share in-flight or cached metadata', async () => {
  const cache = new CatTokenCache();
  const slow = new Subject();
  const main = read(cache, script, () => slow);
  const other = { ...token, symbol: 'Other' };
  const lookup = () => of(other);
  assert.deepEqual(await read(cache, script, lookup, 'testnet'), other);
  slow.next(token);
  assert.deepEqual(await main, token);
  assert.deepEqual(await read(cache, script, () => EMPTY, 'testnet'), other);
  assert.deepEqual(await read(cache, script, () => EMPTY), token);
  assert.equal(await read(cache, tokenId, () => of({ ...token, tokenId: script + '_0' })), null);
  assert.deepEqual(await read(cache, tokenId.toUpperCase(), () => of(token)), token);
});

test('reject wrong identities, unsafe decimals and unusable labels without poisoning a retry', async () => {
  const cache = new CatTokenCache();
  for (const invalid of [{ tokenId: null }, { tokenId: script }, { tokenId: [tokenId] },
    { tokenScriptHash: tokenId }, { tokenScriptHash: '00'.repeat(32) }, { name: {}, symbol: 'abc' },
    { name: ' ', symbol: '' }, { symbol: [1] }, { decimals: -1 }, { decimals: 256 },
    { decimals: 1.5 }, { decimals: '0' }, { decimals: [0] }, { decimals: false }]) {
    assert.equal(await read(cache, script, () => of({ ...token, ...invalid })), null);
  }
  assert.deepEqual(await read(cache, script, () => of(token)), token);
});

test('invalid or duplicate minter hashes cannot mislabel a valid token as its own minter', async () => {
  for (const minterScriptHash of [null, 'bad', script.toUpperCase()]) {
    const data = { ...token, name: '', decimals: 0, minterScriptHash };
    assert.deepEqual(await read(new CatTokenCache(), script, () => of(data)), { ...data, minterScriptHash: '' });
  }
});

test('unsubscribing the last listener aborts a lookup, then the same stream can retry', async () => {
  const cache = new CatTokenCache();
  const slow = new Subject();
  let lookups = 0;
  const current = cache.read('', script, () => ++lookups === 1 ? slow : of(token));
  const a = current.subscribe();
  const b = current.subscribe();
  a.unsubscribe();
  assert.equal(slow.observed, true);
  b.unsubscribe();
  assert.equal(slow.observed, false);
  assert.deepEqual(await firstValueFrom(current), token);
  assert.equal(lookups, 2);
});

test('null, silent, failed, and timed-out reads finish without suppressing future attempts', async () => {
  const cache = new CatTokenCache();
  const scheduler = new TestScheduler((actual, expected) => assert.deepEqual(actual, expected));
  scheduler.run(({ expectObservable }) => {
    expectObservable(cache.read('', script, () => NEVER)).toBe('12s (x|)', { x: null });
  });
  for (const lookup of [() => EMPTY, () => of(null), () => { throw Error('offline'); },
    () => throwError(() => Error('unavailable'))]) {
    assert.equal(await read(cache, script, lookup), null);
  }
  assert.deepEqual(await read(cache, script, () => of(token)), token);
});

test('old finalization cannot remove a retry started synchronously by an error handler', async () => {
  const cache = new CatTokenCache();
  const retry = new Subject();
  let pending;
  cache.read('', script, () => EMPTY).subscribe(info => {
    assert.equal(info, null);
    pending = read(cache, script, () => retry);
  });
  const other = read(cache, script, () => EMPTY);
  retry.next(token);
  assert.deepEqual(await Promise.all([pending, other]), [token, token]);
});

test('the cache evicts old metadata on long-running sessions', async () => {
  const cache = new CatTokenCache();
  for (let i = 0; i <= 128; i++) {
    const tokenId = script + '_' + i;
    assert.equal((await read(cache, tokenId, () => of({ ...token, tokenId }))).tokenId, tokenId);
  }
  assert.equal(await read(cache, script + '_0', () => EMPTY), null);
  assert.equal((await read(cache, script + '_128', () => EMPTY)).symbol, 'T');
});
