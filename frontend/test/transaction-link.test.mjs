import assert from 'node:assert/strict';
import test from 'node:test';
import { transactionLink, transactionPosition } from '../src/app/shared/transaction-link.ts';

const id = 'ab12'.repeat(16);
const position = hash => transactionPosition(new URLSearchParams(hash));

test('normalize either legacy endpoint once, including uppercase IDs and index zero', () => {
  for (const [raw, fragment] of [['0:' + id.toUpperCase(), 'vin=0'], [id + ':18', 'vout=18']]) {
    const link = transactionLink(raw);
    assert.deepEqual(link, { id, fragment });
    assert.deepEqual(transactionLink(link.id, link.fragment), link);
  }
});

test('legacy position supersedes old selectors but keeps the graph and unrelated keys', () => {
  const link = transactionLink(id + ':20', 'flow=&vin=3&vout=2&vin=1&other=on');
  assert.equal(link.fragment, 'flow=&other=on&vout=20');
  assert.deepEqual(position(link.fragment), { side: 'vout', index: 20 });
});

test('canonical links keep fragments and cannot turn an ambiguous path into a transaction', () => {
  for (const fragment of [null, 'flow', 'vin=0', 'flow=&vout=5', 'accelerate']) {
    assert.deepEqual(transactionLink(id.toUpperCase(), fragment), { id, fragment });
  }
  for (const path of ['0:' + id + ':1', id + ':' + id, '2:ab12', 'z'.repeat(64)]) {
    assert.equal(transactionLink(path).id, path);
  }
});

test('accept one full decimal position using the same grammar as search', () => {
  assert.equal(position('flow'), null);
  assert.deepEqual(position('vin=0'), { side: 'vin', index: 0 });
  assert.deepEqual(position('flow=&vout=999999999'), { side: 'vout', index: 999999999 });
  for (const key of ['vin', 'vout']) {
    for (const value of ['', '00', '1e2', '1.5', '3x', '-1', '+2', '0003', '1000000000', '1&vin=0', '1&vout=0']) {
      assert.equal(position(key + '=' + value), 'invalid');
      const link = transactionLink(key === 'vin' ? value + ':' + id : id + ':' + value);
      assert.equal(position(link.fragment), 'invalid');
    }
  }
});
