import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TransactionPage } from '../src/app/dashboard/transaction-page.ts';

const rows = Array.from({ length: 24 }, (_, n) => ({
  txid: String(n),
  value: n * 3,
  fee: 2,
  vsize: 400 - n,
}));

test('all rows remain accessible across pages, including a short last page', () => {
  const data = new TransactionPage(rows);
  const seen = [];
  for (data.page = 0; data.page <= 2; data.page++) seen.push(...data.rows);
  assert.deepEqual(seen, rows);
  assert.equal(data.rows.length, 0);
});

test('sort the whole block, reset pagination and preserve the original order', () => {
  const data = new TransactionPage(rows);
  data.page = 2;
  data.sort('value');
  assert.equal(data.rows[0].txid, '23');
  assert.equal(data.start, 0);
  data.sort('');
  assert.equal(data.rows[0].txid, '0');
  assert.equal(rows.at(-1).txid, '23');
});

test('rate sorting uses full precision and puts unavailable sizes last', () => {
  const data = new TransactionPage([
    { fee: 12, vsize: 0 },
    { fee: 1, vsize: 3001 },
    { fee: 1, vsize: 3000 },
    { fee: 0, vsize: 270 },
  ]);
  data.sort('rate');
  assert.deepEqual(data.rows.map(tx => tx.vsize), [3000, 3001, 270, 0]);
});

test('empty, failed, and valid pages are independent', () => {
  const empty = new TransactionPage([]);
  const failed = new TransactionPage([], { height: 123 }, true);
  assert.equal(empty.error, false);
  assert.equal(failed.error, true);
  assert.equal(failed.block.height, 123);
  assert.deepEqual(failed.rows, []);
});
