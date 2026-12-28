import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPreviewHistory, previewHistory } from '../src/app/components/address/history-preview.ts';

const rows = Array.from({ length: 50 }, (_, i) => ({
  txid: (i + 255).toString(16).padStart(64, '0'),
  height: 30000 - Math.floor(i / 2),
  get value() { throw new Error('Summary amounts must never be read'); },
}));
const owner = { electrum: true };

test('only ordinary Electrum addresses with bounded, fully confirmed history', () => {
  for (const n of [50, 116, 2489, 5000]) { assert.equal(canPreviewHistory(owner, false, n, 0), true); }
  for (const n of [0, 49, 50.5, '116', NaN, 5001]) { assert.equal(canPreviewHistory(owner, false, n, 0), false); }
  assert.equal(canPreviewHistory(owner, true, 116, 0), false);
  assert.equal(canPreviewHistory({ ...owner, is_pubkey: true }, false, 116, 0), false);
  assert.equal(canPreviewHistory({}, false, 116, 0), false);
  assert.equal(canPreviewHistory(owner, false, 116, 1), false);
});
test('links contain IDs and heights only, respecting same-block order', () => {
  const list = rows.slice();
  list[0] = { height: rows[0].height, txid: rows[0].txid.toUpperCase() };
  assert.deepEqual(previewHistory(list, 50), rows.slice(0, 3).map(({ txid, height }) => ({ txid, height })));
});
test('reject partial, unbounded and malformed snapshots', () => {
  for (const input of [null, false, {}, [], rows.slice(0, 49), rows.concat(rows[0])]) {
    assert.deepEqual(previewHistory(input, 50), []);
  }
  assert.deepEqual(previewHistory(rows, 51), []);
  assert.deepEqual(previewHistory(rows.slice(0, 49), 49), []);
});
test('check uniqueness and IDs to the last row including case aliases', () => {
  for (const txid of [null, [], 'g'.repeat(64), 'ab', rows[0].txid.toUpperCase()]) {
    assert.deepEqual(previewHistory(rows.slice(0, 49).concat({ txid, height: 2 }), 50), []);
  }
});
test('reject invalid heights and out of order tails', () => {
  for (const height of [-1, 0, 1.2, 30000, '3', null, Infinity]) {
    assert.deepEqual(previewHistory(rows.slice(0, 49).concat({ txid: rows[49].txid, height }), 50), []);
  }
});
