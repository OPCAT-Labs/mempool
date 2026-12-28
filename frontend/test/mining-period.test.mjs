import assert from 'node:assert/strict';
import test from 'node:test';
import { BehaviorSubject, NEVER, of, Subject, throwError } from 'rxjs';
import { TestScheduler } from 'rxjs/testing';
import { miningReads, periodsFrom } from '../src/app/shared/mining-period.ts';

function setup(load, initial = '3m') {
  const fragment = new BehaviorSubject(null);
  const retry = new Subject();
  const tip = new BehaviorSubject(453702);
  const updates = [];
  const calls = [];
  const stream = miningReads({ fragment, initial, retry, tip, ranges: periodsFrom('3m') }, period => {
    calls.push(period);
    return load(period);
  });
  const sub = stream.subscribe(event => updates.push(event));
  return { calls, fragment, retry, sub, tip, updates };
}

test('each graph only accepts its own time ranges and restores the original blank URL', () => {
  assert.deepEqual(periodsFrom('6m'), ['6m', '1y', '2y', '3y', 'all']);
  const { calls, fragment, sub, updates } = setup(period => of(period), '6m');
  for (const p of ['1m', 'junk', '1y', '1y', 'all', '1y', null, '1y']) { fragment.next(p); }
  assert.deepEqual(calls, ['6m', '1y', 'all', '1y', '6m', '1y']);
  assert.deepEqual(updates.filter(event => event.state === 'ready').map(e => e.result), calls);
  sub.unsubscribe();
});

test('one read per new tip, no duplicate initial load, stale requests cannot overwrite another period', () => {
  const pending = new Subject();
  const { calls, fragment, sub, tip, updates } = setup(period => period === '3m' ? pending : of(73));
  tip.next(453702);
  tip.next(453703);
  assert.deepEqual(calls, ['3m']);
  assert.equal(pending.observed, true);
  fragment.next('1y');
  assert.equal(pending.observed, false);
  pending.next(0);
  assert.deepEqual(updates.at(-1), {period: '1y', state: 'ready', result: 73});
  tip.next(453703);
  tip.next(453704);
  assert.deepEqual(calls, ['3m', '1y', '1y']);
  sub.unsubscribe();
  assert.equal(tip.observed, false);
  assert.equal(fragment.observed, false);
});

test('an error or a timeout keeps retry and route controls available', () => {
  const timer = new TestScheduler(assert.deepEqual);
  let attempt = 0;
  const { calls, retry, fragment, sub, updates } = setup(() =>
    [throwError(() => new Error('503')), NEVER, of('ok'), of('changed')][attempt++]);
  assert.equal(updates.at(-1).state, 'error');
  timer.run(() => {
    retry.next();
    assert.equal(updates.at(-1).state, 'loading');
  });
  assert.equal(timer.now(), 20000);
  assert.equal(updates.at(-1).state, 'error');
  retry.next();
  assert.equal(updates.at(-1).result, 'ok');
  fragment.next('all');
  assert.deepEqual(calls, ['3m', '3m', '3m', 'all']);
  assert.equal(updates.at(-1).result, 'changed');
  sub.unsubscribe();
});
