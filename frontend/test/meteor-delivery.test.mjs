import test from 'node:test';
import assert from 'node:assert/strict';
import { MaterialTransit } from '../src/app/dashboard/mempool-material.ts';
import { meteorSegment, meteorShower, flightProgress, meteorVisibility } from '../src/app/dashboard/meteor-route.ts';

test('overlapping showers keep their IDs when other transactions leave mid-flight', () => {
  const transit = new MaterialTransit();
  const first = transit.update({ added: ['A','B'], removed: [] }, 600);
  const second = transit.update({ added: ['C','D','E'], removed: [] }, 900);
  transit.update({ added: [], removed: ['B','D'] }, 0);
  assert.equal(transit.pending, 3);
  assert.equal(transit.heldBytes, 900);
  transit.land(second);
  assert.deepEqual([...transit.load().keys()], ['C','E']);
  assert.equal(transit.heldBytes, 300);
  transit.land(first);
  assert.deepEqual([...transit.load().keys()], ['A']);
  assert.equal(transit.pending, 0);
  assert.equal(transit.heldBytes, 0);
  transit.land(second);
  assert.equal(transit.load().size, 0);
});

test('a block or disconnect clears unfinished showers', () => {
  const transit = new MaterialTransit();
  const ids = transit.update({ added: ['A','B'], removed: [] }, 650);
  transit.clear();
  assert.equal(transit.pending, 0);
  assert.equal(transit.heldBytes, 0);
  transit.land(ids);
  assert.equal(transit.load().size, 0);
});

const ids = Array.from({length: 1000}, (_,i) => (i+1).toString(16).padStart(64,'0'));
test('large showers render every ID without grouping, with distinct launch times', () => {
  for (const count of [1,8,9,45,100,1000]) {
    const batch = ids.slice(0,count);
    const stars = meteorShower(batch);
    assert.deepEqual(stars.map(s => s.id), batch);
    assert.equal(new Set(stars.map(s => s.delay)).size, count);
    assert.ok(stars[0].delay === 0 && stars.at(-1).delay < 11000);
  }
});

test('each meteor takes a single straight diagonal to the measured crane intake on both layouts', () => {
  for (const compact of [true,false]) {
    const layout = compact
      ? { eyeX:317,eyeY:98,portX:29,portY:650,compact }
      : { eyeX:1148,eyeY:178,portX:126,portY:539,compact };
    const paths = new Set();
    for (const star of meteorShower(ids.slice(0,100))) {
      const {startX, startY, dx, dy, length, angle} = meteorSegment(layout,star);
      paths.add(startX);
      assert.equal(startX + dx, layout.portX);
      assert.equal(startY + dy, layout.portY);
      assert.ok(startX > layout.portX && startX < layout.eyeX && startY < layout.eyeY);
      const radians = angle * Math.PI / 180;
      assert.ok(Math.abs(Math.cos(radians) * length - dx) < 1e-9);
      assert.ok(Math.abs(Math.sin(radians) * length - dy) < 1e-9);
      let p = 0;
      for (let time=0;time<star.duration;time+=16) {
        const f = flightProgress(time,star.duration);
        assert.ok(f>=p && f<1);
        p=f;
      }
      assert.equal(flightProgress(star.duration,star.duration),1);
    }
    assert.equal(paths.size,100);
  }
});

test('crossing search and statistics gently attenuates the trail without hiding a transaction', () => {
  const layout = {titleTop: 25, titleRight: 210, searchRight: 650, searchTop: 100, searchBottom: 250, dashboardTop: 310, portY: 540};
  assert.ok(meteorVisibility(layout, 132, 55) < .5);
  assert.equal(meteorVisibility(layout, 330, 55), 1);
  assert.equal(meteorVisibility(layout, 800, 160), 1);
  for (const y of [160, 350, 475]) {
    const visibility = meteorVisibility(layout, 360, y);
    assert.ok(visibility > 0 && visibility < .5);
  }
  assert.ok(meteorVisibility(layout, 350, 315) > meteorVisibility(layout, 350, 350));
  assert.equal(meteorVisibility(layout, 122, 540), 1);
});

test('IDs ahead of a pool snapshot wait, cancel and launch exactly once', () => {
  const t = new MaterialTransit();
  const noChange = { added: [], removed: [] };
  assert.deepEqual(t.update({ added: ['a','b','c'], removed:[] }, 0, false), []);
  assert.deepEqual(t.update({ added: ['c','d'], removed:['a','b'] }, 0, false), []);
  assert.equal(t.pending, 0);
  assert.deepEqual(t.update(noChange, 900), ['c','d']);
  assert.equal(t.pending, 2);
  t.land(['c']);
  assert.deepEqual([...t.load()], [['c',450]]);
  assert.equal(t.heldBytes, 450);
  assert.deepEqual(t.update(noChange, 900), []);
  t.land(['d']);
  assert.deepEqual([...t.load()], [['d',450]]);
  assert.equal(t.heldBytes, 0);
});

test('disconnect drops staged IDs and totals alone never create a shooting star', () => {
  const t = new MaterialTransit();
  t.update({ added: ['a'], removed: [] }, 0, false);
  t.clear();
  assert.deepEqual(t.update({ added: [], removed: [] }, 10400), []);
  assert.deepEqual(t.update({ added: ['b'], removed: [] }, 200), ['b']);
  assert.equal(t.pending, 1);
});

test('only installed loads change the roof, and cancelled arrivals never reach the hook', () => {
  const transit = new MaterialTransit();
  transit.update({added:['A','B','C','D'],removed:[]}, 800);
  transit.land(['A']);
  assert.deepEqual([...transit.load()], [['A', 200]]);
  transit.land(['B','C','C','X']);
  assert.equal(transit.staged, 2);
  assert.equal(transit.flying, 1);
  assert.equal(transit.pending, 3);
  assert.equal(transit.heldBytes, 600);
  transit.update({added:[],removed:['B']}, 0);
  assert.equal(transit.staged, 1);
  assert.equal(transit.flying, 1);
  assert.deepEqual([...transit.load()], [['C', 200]]);
  assert.equal(transit.heldBytes, 200);
  transit.land(['D']);
  transit.clear();
  assert.equal(transit.staged, 0);
  assert.equal(transit.load().size, 0);
  assert.equal(transit.flying, 0);
});
