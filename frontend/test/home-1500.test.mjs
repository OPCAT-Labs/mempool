import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retryAt, poolTrend, readIssue } from '../src/app/dashboard/home-health.ts';
import { TransactionPage, feeRate, validAmount } from '../src/app/dashboard/transaction-page.ts';

const t = Date.UTC(2026, 0, 1);
const rows = Array.from({length: 32}, (_, i) => ({txid: i.toString(16).padStart(64, '0'), fee: i, vsize: 80 - i, value: 32 - i}));

test('429 delta and 503 HTTP dates both delay fallback reads', () => {
  assert.equal(retryAt(' 20 ',t), t+20000);
  assert.equal(retryAt(new Date(t+1000).toUTCString(),t), t+1000);
  for (const v of [null,'','-3','30s','1.4','GMT',new Date(t-1000).toUTCString(),'9'.repeat(42)]) assert.equal(retryAt(v,t),0);
});
test('separate busy, timeout, rate limit, and ordinary failures', () => {
  assert.deepEqual([429,503,408,504,502,0].map(status => readIssue({status})), ['limit','busy','timeout','timeout','unavailable','unavailable']);
  assert.equal(readIssue({name:'TimeoutError'}),'timeout');
});
test('chronological trend preserves zero, deduplicates, rejects malformed samples', () => {
  assert.deepEqual(poolTrend([null,{added:3,count:0},{added:1,count:8},{added:3,count:30},{added:4,count:-1},{added:0,count:1},{added:4,count:1.25}]), [8,0]);
  assert.deepEqual(poolTrend(null), []);
  assert.deepEqual(poolTrend(Array.from({length:37},(_,n)=>({added:n+1,count:n}))),Array.from({length:32},(_,n)=>n+5));
});
test('safe display never turns missing or malformed amounts into zero', () => {
  for (const value of [null,undefined,-4,Infinity,NaN,2.1,'4',2**53]) {
    assert.equal(validAmount(value), null);
    assert.equal(feeRate({fee:value,vsize:2}), null);
    assert.equal(feeRate({fee:2,vsize:value}), null);
  }
  assert.equal(feeRate({fee:0,vsize:2}),0);
  assert.equal(feeRate({fee:2,vsize:0}),null);
});
test('page and sort operate on the filtered block and preserve the source', () => {
  const page=new TransactionPage(rows);
  page.sort('fee');page.move(200);assert.equal(page.page,3);assert.equal(page.rows.length,2);
  page.find(' 1F ');assert.equal(page.rows[0].fee,31);assert.equal(page.page,0);
  page.find('xyz');assert.equal(page.rows.length,0);assert.equal(page.last,0);
  page.find('');assert.equal(page.rows[0].fee,31);
  page.sort('size');assert.equal(page.rows[0].fee,0);
  page.sort('other');assert.equal(page.txs,rows);assert.equal(rows[0].fee,0);
});
test('only unmodified paging keys are handled, within page limits', () => {
  const page=new TransactionPage(rows);
  const keys=[];const press=(key,ctrlKey=false)=>page.navigate({key,ctrlKey,preventDefault:()=>keys.push(key)});
  press('End');press('ArrowRight');assert.equal(page.page,3);
  press('ArrowLeft');press('Home',true);assert.equal(page.page,2);
  press('Home');press('Tab');assert.equal(page.page,0);
  assert.deepEqual(keys,['End','ArrowRight','ArrowLeft','Home']);
});
