import { strict as assert } from 'node:assert';
import test from 'node:test';
import { compareHolders } from '../src/app/components/cat20-token/holder-watch.ts';
import { holderSlice } from '../src/app/components/cat20-token/holder-slice.ts';

const rows = Array.from({length: 27}, (_, i) => ({
  address: 'deaf' + (i + 1).toString(16).padStart(60, '0'), rank: i + 1,
  balance: String(10n ** 27n - BigInt(i)), percentage: 1,
}));
const group = query => holderSlice(rows, query, 1, 10, false);
const base = { height: 11, rows: rows.slice(0, 5) };
const changed = base.rows.map((row, i) => ({
  ...row,
  rank: [5,2,1,4,3][i],
  balance: String(BigInt(row.balance) + [3n,-1n,0n,0n,-3n][i]),
}));
test('out-of-order and overlapping rank ranges form the sorted union, with no duplicate funds', () => {
  const range = group('＃８－９、#2–4, 4；#2; 8');
  assert.deepEqual(range.selected.map(r=>r.rank), [2,3,4,8,9]);
  assert.equal(range.share, 5);
  assert.equal(range.repeated, 3);
  assert.equal(range.raw, (5n*10n**27n - 21n).toString());
});
test('invalid mixed ranks reject the entire subtotal', () => {
  for (const text of ['1,#30', '#2,0', '1-4,,8', '1;#8–5', '1,#3.2', '1,2,', '#4,#5a', '1,2-99999999999999999999999']) {
    const groupResult=group(text);
    assert.equal(groupResult.invalid, true, text);
    assert.equal(groupResult.visible.length, 0, text);
    assert.equal(groupResult.share, null, text);
  }
});
test('full-width punctuation and nested ranges count all repeated occurrences only once in balances', () => {
  const a=group('3-5，2-6、#4;8');
  assert.equal(a.repeated,4);
  assert.equal(a.visible.length,6);
});
test('new balances match owner identity, independent of list order', () => {
  const s = compareHolders(base,changed.slice().reverse(),12);
  assert.equal(s.matched,5);
  assert.equal(s.changed,3);
  assert.equal(s.moved,3);
  assert.deepEqual(s.rows.map(r=>r.status), ['up','down','same','same','down']);
});
test('one-unit precision survives totals far beyond safe integers', () => {
  const s=compareHolders(base,changed,12);
  assert.equal(s.increase,'3');
  assert.equal(s.decrease,'4');
  assert.equal(s.net,'-1');
});
test('missing ranks are excluded with no implicit zero or presumed transfer', () => {
  const partial = compareHolders(base,changed.slice(0,2),12);
  assert.equal(partial.matched,2);
  assert.equal(partial.net,'2');
  assert.equal(partial.rows[2].current,null);
  assert.equal(partial.rows[2].to,null);
  assert.equal(partial.rows[2].delta,null);
  assert.equal(partial.rows[2].status,'unseen');
});
test('empty new sample differs from a net zero', () => {
  assert.equal(compareHolders(base,[],12).net,null);
  assert.equal(compareHolders(base,base.rows,12).net,'0');
});
test('do not invent a trend at an unchanged, unknown or earlier index height', () => {
  for (const n of [10,11,null,undefined,-1,11.5,NaN,Infinity]) {
    const s=compareHolders(base,changed,n);
    assert.equal(s.net,null);
    assert.equal(s.advanced,false);
    assert.equal(s.conflict,n===11);
  }
});
test('case in hex hashes is ignored, while different Base58 spellings stay distinct', () => {
  const r={...rows[0],address:'1BoatSLRHtKNngkdXEeobR76b53LETtpyT'};
  const pair=[r,rows[1]];
  const a=compareHolders({height:3,rows:pair},pair.map(row=>({...row,address:row.address.toUpperCase()})),4);
  assert.equal(a.matched,1);
  assert.equal(a.rows[0].status,'unseen');
  assert.equal(a.rows[1].status,'same');
});
