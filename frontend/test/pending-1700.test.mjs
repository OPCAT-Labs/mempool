import test from 'node:test';
import assert from 'node:assert/strict';
import { feeGroup, PendingWindow } from '../src/app/components/mempool-block/pending-window.ts';

const row = (i, fee=i, vsize=1000) => ({txid: i.toString(16).padStart(64,'a'), fee, vsize, time: 3000 - i});
const make = rows => { const list = new PendingWindow(); list.update(rows); return list; };

test('exact band boundaries and zero remain disjoint even for large integer sizes', () => {
  for (const n of [1,2,999,1000,1001,3000000,Number.MAX_SAFE_INTEGER]) {
    for (const m of [0,1,10,100,1000]) {
      for (const d of [-1,0,1]) {
        const f = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(n/Math.max(m,1))+d));
        const expected = !f ? 0 : 1+[1000,100,10,1].filter(k => BigInt(k)*BigInt(f) >= BigInt(n)).length;
        assert.equal(feeGroup(row(1,f,n)), expected);
      }
    }
  }
  assert.deepEqual([0,1,9,10,99,100,999,1000].map(f=>feeGroup(row(1,f))),[0,2,2,3,3,4,4,5]);
});
test('bands use alternative measures, and retain the denominator across multi-select', () => {
  const list=make([row(0,0,100),row(1,1,2100),row(2,9,800)]);
  list.toggleBand(0);list.toggleBand(1);
  assert.equal(list.total,2);
  assert.deepEqual(list.population,{count:3,fees:10,bytes:3000});
  assert.equal(list.measure(1,'bytes').part,70);
  assert.equal(list.measure(1,'fees').part,10);
  list.toggleBand(0);assert.equal(list.bytes,2100);
  list.minimum('２，１０１');assert.equal(list.total,0);
  assert.deepEqual(list.measure(5,'count'),{total:0,part:0,value:0});
  list.minimum('1.2');assert.ok(list.invalidSize);
  list.reset();assert.equal(list.total,3);
});
test('change lists compare identities across equivalent counts, casing, reentry and an empty projection', () => {
  const a=row(5), b=row(6), c=row(7);
  const list=make([a,b]);list.mark(1000);
  a.fee=12;
  list.update([{...b,txid:b.txid.toUpperCase()},c]);
  list.show('added');assert.deepEqual(list.visible,[c]);
  list.show('kept');assert.equal(list.total,1);
  list.show('left');assert.equal(list.visible[0].fee,5);
  assert.match(list.csv(),/,left,1970-01-01T00:00:01.000Z$/);
  list.update([]);assert.equal(list.total,2);
  list.update([b,a]);assert.equal(list.total,0);
  list.mark(2000);assert.equal(list.original.fees,18);
  list.release();assert.equal(list.baselineAt,null);
  assert.equal(list.groups.left.length,0);
  assert.doesNotMatch(list.csv(),/baseline_utc/);
});
test('a pasted link never retains URL parameters and malformed hashes fail closed', () => {
  const tx=row(12),list=make([tx]);
  list.filter('https://example.org/zh/testnet/tx/'+tx.txid+'?extra=private#anchor');
  assert.equal(list.query,tx.txid); assert.equal(list.total,1);
  list.filter('ＴＸＩＤ：ＡＡＡＡ…ＡＡＣ'); assert.equal(list.total,1);
  list.filter('/tx/'+tx.txid+'b');assert.ok(list.invalid);assert.equal(list.total,0);
});
test('last page, saved filters and sort remain coherent through navigation', () => {
  const rows=Array.from({length:210},(_,i)=>row(i));
  const l=make(rows);
  l.last();assert.deepEqual(l.visible,rows.slice(200));
  assert.ok(l.resume({selected:rows[15].txid,query:'',bands:[3],order:'fee',descending:false,minSize:'1,000'}));
  assert.equal(l.total,90);
  assert.equal(l.visible[0].fee,10);
  l.last();assert.equal(l.start,0);
  l.update([]);l.last();assert.equal(l.start,0);
});
