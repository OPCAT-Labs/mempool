import assert from 'node:assert/strict';
import test from 'node:test';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { poolAmount, poolInfo, poolPage, poolReads, poolSlug } from '../src/app/components/pool/pool-data.ts';

test('reward totals preserve integer strings, including zero, and never round unsafe numbers', () => {
  assert.equal(poolAmount('2100000141655399'), 2100000141655399n);
  assert.equal(poolAmount('9007199254740993'), 9007199254740993n);
  assert.equal(poolAmount(34), 34n);
  assert.equal(poolAmount(0), 0n);
  assert.equal(poolAmount('0'), 0n);
  for (const bad of [null, undefined, true, Infinity, -1, 1.2, 1e17, '1e3', '3.5', '-3', '', ' 3']) {
    assert.equal(poolAmount(bad), null);
  }
});

test('pool metadata accepts parsed and serialized fields without changing the endpoint response', () => {
  const raw = { pool: { name: 'Alpha', slug: 'alpha', addresses: ['abc','abc','def'], regexes: '["tag", ""]' },
    totalReward: '22442488', blockCount: { '24h': 0, '1w': 405 }, blockShare: { '24h': 0, '1w': 1, all: 1.05 } };
  const info = poolInfo(raw, 'alpha');
  assert.deepEqual(info.addresses, ['abc', 'def']);
  assert.deepEqual(info.tags, ['tag']);
  assert.equal(info.total, 22442488n);
  assert.deepEqual(info.distribution, [{ period: '24h', count: 0, share: 0 },
    { period: '1w', count: 405, share: 1 }, { period: 'all', count: null, share: null }]);
  assert.equal(raw.pool.regexes, '["tag", ""]');
  assert.throws(() => poolInfo(raw, 'beta'));
  assert.equal(poolInfo({pool:{name:'Unknown',slug:'unknown',unique_id:0}},'unknown').unknown, true);
  assert.equal(poolSlug('btc.com'), 'btc.com');
  for (const bad of ['', '.', '..', 'a/b', 'abc?x', 'abc#']) { assert.throws(() => poolSlug(bad)); }
});

test('pages sort by height, preserve real gaps, skip the cursor and reject ambiguous identities', () => {
  const row = n => ({ height:n, id:n.toString(16).padStart(64,'0') });
  const data = [row(20),row(26),row(20),row(21),row(25)];
  assert.deepEqual(poolPage(data,25), [row(21),row(20)]);
  assert.deepEqual(poolPage(data,20), []);
  assert.equal(data[0].height,20);
  assert.throws(() => poolPage([{ height:2, id:'bad' }]));
  assert.throws(() => poolPage([row(4),{ ...row(3), height:4 }]));
  assert.throws(() => poolPage([row(4),{ ...row(4), height:3 }]));
  assert.throws(() => poolPage(null));
});

test('a stalled load, retry and reconnection keep the same cursor until the page is accepted', () => {
  const slug = new BehaviorSubject('alpha'), events = new Subject(), online = new Subject();
  const pending = new Subject(), calls = [], results = [];
  const reads = [of([100,99]),pending,throwError(() => new Error('offline')),of([100,99,98])];
  const sub=poolReads(slug,events,online,(name,previous) => {
    calls.push([name, previous?.at(-1)]);
    return reads.shift();
  },previous => previous.length < 3).subscribe(state => results.push(state));
  online.next();
  events.next('more'); events.next('more');
  assert.equal(calls.length,2);
  pending.error(new Error('503'));
  assert.deepEqual(results.at(-1),{ data:[100,99],loading:false,failed:true });
  events.next('more');
  assert.equal(calls.length,2);
  events.next('retry');
  online.next(); online.next(); events.next('more');
  assert.deepEqual(calls.map(c => c[1]),[undefined,99,99,99]);
  assert.deepEqual(results.at(-1),{ data:[100,99,98],loading:false,failed:false });
  sub.unsubscribe();
});

test('switching pools cancels old calls and discards the old data and cursor', () => {
  const slugs = new BehaviorSubject('antpool'), events = new Subject(), online = new Subject();
  const old = new Subject(), calls=[], first=[], second=[];
  const request = poolReads(slugs,events,online,(name,previous) => {
    calls.push([name,previous]);
    return name==='unknown' ? of('test') : previous ? old : of('initial');
  },()=>true);
  const a=request.subscribe(s=>first.push(s)), b=request.subscribe(s=>second.push(s));
  slugs.next('antpool'); events.next('more');
  assert.equal(old.observed,true);
  slugs.next('unknown');
  assert.equal(old.observed,false);
  old.next('late');
  assert.deepEqual(calls,[['antpool',null],['antpool','initial'],['unknown',null]]);
  assert.deepEqual(first.at(-2),{ data:null, loading:true, failed:false });
  assert.equal(second.at(-1).data,'test');
  a.unsubscribe(); b.unsubscribe();
});
