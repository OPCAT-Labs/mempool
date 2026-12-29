import test from 'node:test';
import assert from 'node:assert/strict';
import { forelegPose, pawDuration, restingPaw } from '../src/app/dashboard/cat-foreleg.ts';

test('the shoulder takes the weight before the paw opens, then the paw lands flat', () => {
  const start = forelegPose(.08);
  const raised = forelegPose(.65);
  const lowering = forelegPose(1.08);
  assert.ok(start.lean > 0 && start.open === 0 && start.pawY > 74);
  assert.ok(raised.pawX < 11 && raised.pawY < 53 && raised.open === 1);
  assert.ok(lowering.open === 0 && lowering.pawY > raised.pawY && lowering.lean > 0);
  assert.deepEqual(forelegPose(pawDuration), restingPaw);
  assert.deepEqual(forelegPose(pawDuration + 1), restingPaw);
});

test('the paw stays attached through the arc without clipping the ground or jumping', () => {
  let previous = restingPaw;
  for (let frame = 1; frame <= Math.ceil(pawDuration * 120); frame++) {
    const p = forelegPose(frame / 120);
    const length = (a, b) => Math.hypot(p[a+'X'] - p[b+'X'], p[a+'Y'] - p[b+'Y']);
    assert.ok(Math.abs(length('elbow', 'shoulder') - 8.7) < 1e-6);
    assert.ok(Math.abs(length('wrist', 'elbow') - 10.2) < 1e-6);
    assert.ok(Math.abs(length('paw', 'wrist') - 3.6) < 1e-6);
    assert.ok(p.pawY + 4 * (1 + .42 * p.open) < 80 && p.pawX > 5);
    assert.ok(Math.hypot(p.pawX - previous.pawX, p.pawY - previous.pawY) < 1);
    previous = p;
  }
});
