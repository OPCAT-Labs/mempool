import test from 'node:test';
import assert from 'node:assert/strict';
import { foldedHash, calendarSecond, clockFields, dateQuery, hasPrivateData } from '../src/app/components/search-form/search-tools.ts';

test('calendar consumes seconds and leap days without rolling malformed dates', () => {
  const epoch=Date.UTC(2024,1,29,12,45,11)/1000;
  assert.equal(calendarSecond('2024-02-29','12:45:11',false),epoch);
  assert.deepEqual(clockFields(epoch,false),{day:'2024-02-29',clock:'12:45:11'});
  for (const t of ['2023-02-29','2024-24-01','2024-04-31','2024-00-01']) assert.ok(Number.isNaN(calendarSecond(t,'03:00',false)));
  for (const t of ['24:00','23:59:60','23:60','','a']) assert.ok(Number.isNaN(calendarSecond('2024-02-29',t,false)));
});
test('reject daylight-saving clock gaps while preserving a valid wall clock', () => {
  const old=process.env.TZ;
  try {
    process.env.TZ='America/New_York';
    assert.ok(Number.isNaN(calendarSecond('2024-03-10','02:30',true)));
    const epoch=calendarSecond('2024-03-10','03:30',true);
    assert.equal(epoch,Date.UTC(2024,2,10,7,30)/1000);
    assert.deepEqual(clockFields(epoch,true),{day:'2024-03-10',clock:'03:30:00'});
  } finally {
    if (old===undefined) delete process.env.TZ; else process.env.TZ=old;
  }
});
test('Z, UTC, East Asian dates, signed offsets and UNIX seconds agree', () => {
  const epoch=Date.UTC(2024,1,29,22,1,9)/1000;
  for (const text of [epoch.toString(),epoch+'273','2024-02-29T22:01:09.123Z','2024-03-01T06:01:09+08:00','2024-02-29 16:31:09-0530','２０２４年２月２９日 ２２：０１：０９','2024/02/29 22:01:09 UTC']) assert.equal(dateQuery(text),epoch,text);
  for (const text of ['2024-01-01T00:00:00+15:00','2024-02-29 20:00+14:01','2024-02-29T12:00:00+09:60']) assert.ok(Number.isNaN(dateQuery(text)));
  for (const text of ['abcd','449170','99:10','2024231','longterm:3']) assert.equal(dateQuery(text),undefined);
});
test('both hash ends are required and labels scope the candidate set', () => {
  assert.deepEqual(foldedHash('TX: ABCDEF...abcdef'),{scope:'tx',head:'abcdef',tail:'abcdef'});
  assert.deepEqual(foldedHash('block:0000000…BEEF'),{scope:'block',head:'0000000',tail:'beef'});
  assert.deepEqual(foldedHash('C0ffee … 1412'),{scope:'',head:'c0ffee',tail:'1412'});
  for (const value of ['tip..tip-2','aa…ef12','pool:AAAA…BBBB','AAAA…','A'.repeat(60)+'…FFFF']) assert.equal(foldedHash(value),null);
});
test('local input filter covers comma-separated words and invisible separators', () => {
  const sample=Array.from({length:12},(_,i)=>'sample'+String.fromCharCode(65+i));
  for (const sep of [',','，','、',';',' ','；']) assert.equal(hasPrivateData(sample.join(sep)),true);
  assert.equal(hasPrivateData(sample.join(' ').replaceAll('am','a\u200Bm')),true);
  assert.equal(hasPrivateData(sample.slice(1).join(' ')),false);
  assert.equal(hasPrivateData('token:Snow & Ice'),false);
  assert.equal(hasPrivateData('tip;tip-2;tip-4'),false);
});
