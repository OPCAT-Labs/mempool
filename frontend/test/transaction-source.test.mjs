import assert from 'node:assert/strict';
import test from 'node:test';
import { Subject, of, throwError } from 'rxjs';
import { cachedTransaction, matchesTransaction, transactionSource } from '../src/app/shared/transaction-source.ts';

const id = 'ac'.repeat(32);
const other = '31'.repeat(32);
const row = { txid: id, vin: [], vout: [], fee: 0, status: { confirmed: false } };
const invalid = [null, {}, { ...row, txid: other }, { ...row, txid: [id] }, { ...row, status: {} },
  { ...row, vin: null }, { ...row, vout: {} }, { ...row, status: { confirmed: 'false' } }];

function play(cached = null, key = id) {
  const http = new Subject();
  const socket = new Subject();
  const data = [], errors = [];
  const sub = transactionSource(key, cached, () => http, socket, error => {
    errors.push(error);
    return of(null);
  }).subscribe(tx => data.push(tx));
  return { http, socket, data, errors, sub };
}

test('tx identity is case-insensitive but never coerces arrays or accepts non-hashes', () => {
  assert.ok(matchesTransaction(row, id.toUpperCase()));
  for (const bad of [null, {}, {txid: other}, {txid: [id]}]) assert.ok(!matchesTransaction(bad, id));
  assert.ok(!matchesTransaction({txid: 'xyz'}, 'xyz'));
  const { http, socket, errors } = play(null, 'bad');
  assert.equal(errors.length, 1);
  assert.equal(http.observed || socket.observed, false);
});

test('missing, mismatched or partial cache records fall through to the requested transaction', () => {
  for (const bad of [...invalid, {...row,fee:-1}]) {
    const {data,http,sub} = play(bad);
    assert.ok(http.observed);
    http.next(row);
    assert.deepEqual(data,[row]);
    sub.unsubscribe();
  }
  const {data,http,sub} = play(row);
  assert.deepEqual(data,[row]);
  assert.ok(!http.observed);
  sub.unsubscribe();
});

test('only a complete matching push supersedes HTTP and the socket remains usable', () => {
  const {data,http,socket,errors,sub} = play();
  for (const bad of invalid) socket.next(bad);
  assert.ok(http.observed);
  assert.equal(data.length,0);
  const uppercase = {...row, txid: id.toUpperCase()};
  socket.next(uppercase);
  assert.ok(!http.observed);
  http.error(new Error('late failure'));
  assert.deepEqual(errors,[]);
  socket.next({...row,txid:other});
  socket.next({...row,firstSeen:123});
  assert.deepEqual(data,[row,{...row,firstSeen:123}]);
  assert.equal(uppercase.txid,id.toUpperCase());
  sub.unsubscribe();
  assert.ok(!socket.observed);
});

test('bad HTTP data never becomes a detail record and a matching push can repair it', () => {
  for (const bad of invalid) {
    const {data,http,socket,errors,sub} = play();
    http.next(bad);
    assert.equal(errors.length,1);
    socket.next(row);
    assert.deepEqual(data,[null,row]);
    sub.unsubscribe();
  }
});

test('404 keeps its original status and waits for the requested transaction', () => {
  const {data,http,socket,errors,sub} = play();
  http.error({status:404});
  socket.next({...row,txid:other});
  socket.next(row);
  assert.deepEqual(errors,[{status:404}]);
  assert.deepEqual(data,[null,row]);
  sub.unsubscribe();
});

test('leaving the page releases both sources without publishing a late result', () => {
  const {data,http,socket,sub} = play();
  sub.unsubscribe();
  assert.ok(!http.observed && !socket.observed);
  http.next(row);
  socket.next(row);
  assert.deepEqual(data,[]);
});

test('RBF cache errors and wrong IDs fail locally, and reset cancels pending responses', () => {
  const reset = new Subject(), pending = new Subject(), data = [];
  for (const request of [throwError(() => new Error()), of({...row,txid:other}), of(row), pending]) {
    cachedTransaction(id,request,reset).subscribe(tx => data.push(tx));
  }
  assert.ok(pending.observed);
  reset.next();
  pending.next(row);
  assert.deepEqual(data,[null,null,row]);
  assert.ok(!pending.observed);
});

test('invalid URL IDs never open the fallback transaction request', () => {
  const request = new Subject(), data = [];
  cachedTransaction('bad-id', request, new Subject()).subscribe(tx => data.push(tx));
  assert.ok(!request.observed);
  assert.deepEqual(data, [null]);
});
