import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SampleReader } from '../src/app/components/graphs/sample-reader.ts';

const sample=(added,size,count,flow)=>({added,count,vsizes:size,vbytes_per_second:flow});
const stream = [
  sample(14,[0,4],6,.125),
  sample(10,[30,5],2.5,6.25),
  sample(8,[0],0,12),
  sample(5,[1,5],2,0)
];
function read() {
  const viewer = new SampleReader();
  viewer.update(stream,0,3);
  return viewer;
}
test('A sample picker starts at the latest point and retains chronological order', () => {
  const v = read();
  assert.equal(v.following,true);
  assert.equal(v.selected.at,14);
  assert.deepEqual(v.points.map(p=>p.at),[5,8,10,14]);
  assert.deepEqual(stream.map(p=>p.added),[14,10,8,5]);
});
test('Picking a time uses the actual nearest sample and breaks ties in favour of the more recent one', () => {
  const v = read();
  for (const [t,at] of [[-10,5],[7,8],[9,10],[12,14],[250,14],[NaN,14]]) {
    v.nearest(t);
    assert.equal(v.selected.at,at);
  }
});
test('Only full trailing windows are eligible for the displayed moving average', () => {
  const v = read();
  assert.deepEqual(v.points.map(p=>p.average),[null,null,18.25/3,18.375/3]);
});
test('Cursor and anchor use timestamps across newer samples, including corrections', () => {
  const v = read();
  v.pin();v.select(1);
  v.update([sample(20,[3],1,40),...stream],0,3);
  assert.equal(v.anchor.at,14);
  assert.equal(v.selected.at,8);
  v.update([sample(20,[3],1,42),sample(14,[10],4,1),...stream.slice(1)],0,3);
  assert.equal(v.anchor.size,10);
  assert.equal(v.selected.at,8);
});
test('Filtering fees recomputes both sides of a comparison while all transaction counts remain unfiltered', () => {
  const v = read();v.select(2);v.pin();v.select(1);
  v.update(stream,1,3);
  assert.deepEqual([v.selected.size,v.selected.total,v.anchor.size,v.anchor.total,v.anchor.count],[0,0,5,35,2.5]);
});
test('Minima and maxima track the active metric, picking the latest tied result', () => {
  const v = read();
  assert.deepEqual([v.low,v.high],[1,2]);
  v.setMetric('count');assert.deepEqual([v.low,v.high],[1,3]);
  v.setMetric('flow');assert.deepEqual([v.low,v.high],[0,1]);
  v.setMetric('size');v.update(stream,1,3);
  assert.deepEqual([v.low,v.high],[1,2]);
});
test('Expired selections never silently bind to a different point', () => {
  const v=read();v.select(1);v.pin();v.update(stream.slice(0,2),0,3);
  assert.equal(v.expired,true);assert.equal(v.anchor,null);assert.equal(v.selected.at,14);
  v.select(v.last,true);assert.equal(v.expired,false);
});
test('CSV export is chronological, exact, interval-inclusive and works backwards', () => {
  const v=read();v.select(2);v.pin();v.select(0);v.update(stream,1,3);
  const data=v.exportRows(2);
  assert.deepEqual(data.slice(1).map(x=>x[1]),[5,8,10]);
  assert.deepEqual(data.at(-1),['1970-01-01T00:00:10.000Z',10,2,5,35,2.5,6.25,18.25/3]);
  assert.equal(data[1].at(-1),null);
  v.pin();assert.equal(v.exportRows(2).length,5);
});
test('The selector ignores invalid input and handles one point', () => {
  const v=read();v.update([stream[2]],0,10);
  for (const n of [-1,1,Infinity,NaN,3.2]) v.select(n);
  assert.deepEqual([v.last,v.high,v.low,v.index],[0,0,0,0]);
  assert.equal(v.selected.size,0);
});
