import test from 'node:test';
import assert from 'node:assert/strict';
import { Subject, of, timer, map } from 'rxjs';
import { TestScheduler } from 'rxjs/testing';
import { visibleSnapshot } from '../src/app/shared/visible-snapshot.ts';

function browser(t) {
  const clock = new TestScheduler(assert.deepEqual);
  t.mock.method(Date, 'now', () => clock.now());
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = new EventTarget();
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const at = (ms, action) => clock.schedule(action, ms);
  const hide = (ms, hidden) => at(ms, () => {
    document.hidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const signal = (ms, name) => at(ms, () => window.dispatchEvent(new Event(name)));
  return { clock, at, hide, signal };
}

test('SSR reads once without document, navigator or timers', () => {
  const values = [];
  visibleSnapshot(false, () => of(1)).subscribe(value => values.push(value));
  assert.deepEqual(values, [1]);
});

test('a hidden first load waits for visibility and keeps the original expiry through brief focus changes', t => {
  const { clock, at, hide, signal } = browser(t);
  const times = [];
  clock.run(() => {
    document.hidden = true;
    const stream = visibleSnapshot(true, () => { times.push(Date.now()); return of(0); });
    const first = stream.subscribe();
    const second = stream.subscribe();
    hide(20000, false);
    hide(30000, true);
    hide(40000, false);
    signal(50000, 'online');
    at(110000, () => first.unsubscribe());
    hide(330000, true);
    hide(690000, false);
    at(700000, () => second.unsubscribe());
    signal(710000, 'online');
  });
  assert.deepEqual(times, [20000, 320000, 690000]);
});

test('a request survives a brief tab switch, cancels offline, then retries just once', t => {
  const { clock, at, hide, signal } = browser(t);
  const times = [], values = [];
  clock.run(() => {
    const sub = visibleSnapshot(true, () => {
      const started = Date.now();
      times.push(started);
      return timer(150).pipe(map(() => started));
    }).subscribe(value => values.push(value));
    hide(5, true);
    hide(30, false);
    signal(60, 'offline');
    signal(75, 'online');
    signal(80, 'online');
    at(300, () => sub.unsubscribe());
  });
  assert.deepEqual(times, [0, 75]);
  assert.deepEqual(values, [75]);
});

test('failed reads respect a focus cooldown while online recovery and manual refresh can bypass it', t => {
  const { clock, at, hide, signal } = browser(t);
  const times = [], refresh = new Subject();
  clock.run(() => {
    const sub = visibleSnapshot(true, () => {
      times.push(Date.now());
      return of(times.length < 3 ? null : 1);
    }, refresh).subscribe();
    hide(10, true);
    hide(100, false);
    signal(19000, 'online');
    signal(20000, 'online');
    at(21000, () => refresh.next());
    at(23000, () => sub.unsubscribe());
  });
  assert.deepEqual(times, [0, 15000, 19000, 21000]);
});

test('one delayed follow-up then normal cadence even during a prolonged outage', t => {
  const { clock, at, hide } = browser(t);
  const times = [];
  clock.run(() => {
    const stream = visibleSnapshot(true,
      () => { times.push(['read', Date.now()]); return of(null); },
      undefined, undefined,
      () => { times.push(['check', Date.now()]); return of(null); }
    );
    const sub = stream.subscribe();
    hide(2000, true);
    hide(9000, false);
    hide(18000, true);
    hide(27000, false);
    at(320000, () => sub.unsubscribe());
  });
  assert.deepEqual(times, [['read', 0], ['check', 15000], ['read', 315000]]);
});

test('a missed follow-up runs when visible and a real zero starts a full refresh interval', t => {
  const { clock, at, hide, signal } = browser(t);
  const times = [];
  clock.run(() => {
    const sub = visibleSnapshot(true,
      () => { times.push(['read', Date.now()]); return of(null); },
      undefined, undefined,
      () => { times.push(['check', Date.now()]); return of(0); }
    ).subscribe();
    hide(100, true);
    signal(17000, 'online');
    hide(30000, false);
    signal(41000, 'online');
    at(335000, () => sub.unsubscribe());
  });
  assert.deepEqual(times, [['read', 0], ['check', 30000], ['read', 330000]]);
});

test('connection recovery consumes the pending follow-up instead of doubling it', t => {
  const { clock, at, signal } = browser(t);
  const times = [];
  clock.run(() => {
    const sub = visibleSnapshot(true,
      () => { times.push(['read', Date.now()]); return of(null); },
      undefined, undefined,
      () => { times.push(['check', Date.now()]); return of(42); }
    ).subscribe();
    signal(5000, 'online');
    signal(5001, 'online');
    at(35000, () => sub.unsubscribe());
  });
  assert.deepEqual(times, [['read', 0], ['check', 5000]]);
});
