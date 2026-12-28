import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as tick } from 'node:timers/promises';
import { of, Subject } from 'rxjs';
import { AddressLabels } from '../src/app/components/address/address-labels.ts';

const row = n => ({txid: n, vin: [], vout: [{data:'aa'}]});
function fixture() {
  const requests = [];
  const labels = new AddressLabels({ labelTransactions(rows) {
    const stream = new Subject();
    requests.push({rows, stream});
    return stream;
  }});
  return {requests, labels};
}

test('native-only transactions do not need the CAT runtime or a label placeholder', async () => {
  const {requests, labels} = fixture();
  labels.add([{vin:[{prevout:null}],vout:[{data:''}]}]);
  await tick(5);
  assert.equal(requests.length,0);
  assert.deepEqual(labels.state,{pending:false, failed:false, cacheable:true});
});

test('page completion cannot cache a list if the previous page is still waiting', async () => {
  const {requests, labels} = fixture();
  labels.add([row(1)]);
  labels.add([row(2)]);
  assert.equal(labels.state.cacheable, false);
  await tick(5);
  assert.equal(requests.length,2);
  requests[0].stream.next('pending');
  requests[1].stream.next('complete');
  requests[1].stream.complete();
  const pending = labels.state;
  assert.deepEqual(pending,{pending:true, failed:false, cacheable:false});
  requests[0].stream.next('updated');
  assert.notEqual(labels.state,pending);
  requests[0].stream.next('complete');
  requests[0].stream.complete();
  assert.deepEqual(labels.state,{pending:false, failed:false, cacheable:true});
});

test('retry only the failed batch once and let a new address abort it', async () => {
  const {requests, labels} = fixture();
  labels.add([row(1)]);
  labels.add([row(2)]);
  await tick(5);
  requests[0].stream.error(new Error('offline'));
  requests[1].stream.next('complete');
  requests[1].stream.complete();
  assert.equal(labels.state.failed,true);
  assert.equal(labels.state.cacheable,false);
  labels.retry();
  labels.retry();
  await tick(5);
  assert.equal(requests.length,3);
  assert.equal(requests[2].rows[0].txid,1);
  labels.clear();
  assert.equal(requests[2].stream.observed,false);
  requests[2].stream.next('failed');
  assert.deepEqual(labels.state,{pending:false, failed:false, cacheable:true});
});

test('leaving before the deferred read starts and finishing from cache are both safe', async () => {
  let starts = 0;
  const labels = new AddressLabels({labelTransactions: () => {starts++;return of('complete');}});
  labels.add([row(1)]);
  labels.clear();
  labels.add([{vin:[{prevout:{data:'bb'}}],vout:[]}]);
  await tick(5);
  assert.equal(starts,1);
  assert.equal(labels.state.cacheable,true);
});

test('an OnPush page sees the updated state at each event, including a label-only retry', async () => {
  const {requests, labels} = fixture();
  const changes = [];
  labels.progress$.subscribe(status => changes.push([status, labels.state.pending, labels.state.failed, labels.state.cacheable]));
  labels.add([row(1)]);
  await tick(5);
  requests[0].stream.next('pending');
  requests[0].stream.next('updated');
  requests[0].stream.error(new Error('offline'));
  labels.retry();
  await tick(5);
  requests[1].stream.next('complete');
  requests[1].stream.complete();
  assert.deepEqual(changes, [
    ['pending', true, false, false],
    ['updated', true, false, false],
    ['failed', false, true, false],
    ['complete', false, false, true],
  ]);
});

test('turning the page discards late events and cache permission from the old page', async () => {
  const {requests, labels} = fixture();
  const changes = [];
  labels.progress$.subscribe(status => changes.push(status));
  labels.add([row(1)]);
  await tick(5);
  requests[0].stream.next('pending');
  labels.clear();
  labels.add([row(2)]);
  await tick(5);
  requests[0].stream.next('complete');
  assert.equal(labels.state.cacheable, false);
  requests[1].stream.next('failed');
  assert.deepEqual(changes, ['pending', 'failed']);
  labels.clear();
});
