import test from 'node:test';
import assert from 'node:assert/strict';
import { compareValues, parseHeight, heightPage } from '../src/app/components/blocks-list/blocks-page.ts';

test('archive accepts exact copied heights, including zero, full-width and comma grouping', () => {
  for (const [raw, height] of [['0', 0], [' #0 ', 0], [' ＃４４９，１４０ ', 449140],
    ['# 41,200,000', 41200000], ['1234567', 1234567], ['00001', 1]]) {
    assert.equal(parseHeight(raw), height);
  }
});

test('empty, partial, signed, scientific, hex, fractional and unsafe integers cannot open other blocks', () => {
  for (const raw of ['', ' ', '#', '##4', '4,91', '40,0,100', '1.0', '-1', '1e4', '0x123',
    '+1', '3,', '1 23', '1,223,33', '﹣５', '9007199254740992', '123abcd', '42\n43', '⑴']) {
    assert.equal(parseHeight(raw), null, JSON.stringify(raw));
  }
});

test('archive page boundaries include genesis and both sides of a full page', () => {
  for (const total of [1, 14, 15, 16, 30, 31, 300, 449171]) {
    for (let height = 0; height < total; height++) {
      const page = heightPage(height, total, 15);
      const top = total - 1 - (page - 1) * 15;
      assert.ok(top - height >= 0 && top - height < 15);
      assert.ok(page >= 1 && page <= Math.ceil(total / 15));
    }
  }
});

test('ascending and descending preserve known zeros and keep missing metrics last', () => {
  const values = [null, 3, 0, 0, null, 10];
  const sorted = asc => [...values].sort((a,b) => compareValues(a,b,asc));
  assert.deepEqual(sorted(true), [0,0,3,10,null,null]);
  assert.deepEqual(sorted(false), [10,3,0,0,null,null]);
});

test('missing fees and undefined per-byte rates sort after exact fractions including zero', () => {
  for (const asc of [true,false]) {
    assert.ok(compareValues(0, 123, asc, 42, 0) < 0);
    assert.ok(compareValues(null, 0, asc, 2, 4) > 0);
    assert.equal(compareValues(null, 0, asc, 2, 0), 0);
    assert.equal(Math.abs(compareValues(2, 3, asc, 4, 6)), 0);
  }
});

test('the rate order remains exact even when JavaScript division ties adjacent fractions', () => {
  const n = Number.MAX_SAFE_INTEGER;
  assert.equal(n/(n-1), (n-1)/(n-2));
  assert.ok(compareValues(n,n-1,true,n-1,n-2) < 0);
  assert.ok(compareValues(n,n-1,false,n-1,n-2) > 0);
});
