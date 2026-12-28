import test from 'node:test';
import assert from 'node:assert/strict';
import { defer, delay, NEVER, of, throwError, TimeoutError } from 'rxjs';
import { TestScheduler } from 'rxjs/testing';
import { AssetNotIndexed, readAsset } from '../src/app/shared/asset-read.ts';

function simulate(...responses) {
  const clock = new TestScheduler(assert.deepEqual);
  const attempts = [], values = [], errors = [];
  clock.run(() => {
    readAsset(defer(() => {
      const index = attempts.length;
      attempts.push(clock.now());
      return responses[index] ?? NEVER;
    })).subscribe({ next: v => values.push(v), error: e => errors.push(e) });
  });
  return { attempts, values, errors };
}

test('only an explicit null response means the requested asset is not indexed', () => {
  const missing = simulate(of(null));
  assert.ok(missing.errors[0] instanceof AssetNotIndexed);
  assert.deepEqual(missing.attempts, [0]);
  for (const value of [undefined, [], 0, false, '']) {
    const result = simulate(of(value));
    assert.equal(result.values.length, 0);
    assert.equal(result.attempts.length, 1);
    assert.ok(result.errors[0] instanceof Error && !(result.errors[0] instanceof AssetNotIndexed));
  }
});

test('transient failures retry once, without retrying a bad ID, a missing endpoint or a rate limit', () => {
  const record = { collectionId: 'collection' };
  for (const status of [0, 408, 502, 503, 504]) {
    assert.deepEqual(simulate(throwError(() => ({status})), of(record)),
      {attempts: [0, 500], values: [record], errors: []});
  }
  for (const status of [400, 404, 429]) {
    assert.deepEqual(simulate(throwError(() => ({status})), of(record)),
      {attempts: [0], values: [], errors: [{status}]});
  }
});

test('a hung first lookup gets another attempt within the 20 second budget', () => {
  const record = { localId: '0' };
  assert.deepEqual(simulate(NEVER, of(record)), { attempts: [0, 10000], values: [record], errors: [] });
  const expired = simulate(NEVER, NEVER);
  assert.deepEqual(expired.attempts, [0, 10000]);
  assert.ok(expired.errors[0] instanceof TimeoutError);
});

test('a quick gateway error leaves its unused time for the second read', () => {
  const record = { tokenId: 'test-token' };
  const gateway = throwError(() => ({status:502}));
  for (const wait of [11000, 18999]) {
    assert.deepEqual(simulate(gateway, of(record).pipe(delay(wait))),
      {attempts: [0, 500], values: [record], errors: []});
  }
  const late = simulate(gateway, of(record).pipe(delay(19001)));
  assert.deepEqual(late.attempts, [0, 500]);
  assert.deepEqual(late.values, []);
  assert.ok(late.errors[0] instanceof TimeoutError);
});

test('navigation cancels both the backoff and a slow retry without a third attempt', () => {
  for (const leaveAt of [250, 600]) {
    const clock = new TestScheduler(assert.deepEqual);
    const attempts = [], events = [];
    clock.run(() => {
      const sub = readAsset(defer(() => {
        attempts.push(clock.now());
        return attempts.length === 1 ? throwError(() => ({status:504})) : of({}).pipe(delay(11000));
      })).subscribe({ next: v => events.push(v), error: e => events.push(e) });
      clock.schedule(() => sub.unsubscribe(), leaveAt);
    });
    assert.deepEqual(attempts, leaveAt < 500 ? [0] : [0,500]);
    assert.deepEqual(events, []);
  }
});
