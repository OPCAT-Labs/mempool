import test from 'node:test';
import assert from 'node:assert/strict';
import { filterHoldings } from '../src/app/components/address/address-filters.ts';
import { readHoldingsView } from '../src/app/components/address/holdings-navigation.ts';
import { collectibleCount, compareQuantity, reviewHoldings, similarHoldings } from '../src/app/components/address/holding-review.ts';

const asset = (letter, raw, decimals, name = '', symbol = '') => ({
  id: letter.repeat(64) + '_0', hash: 'ff' + letter.repeat(62), raw, decimals, name, symbol,
});
const x = asset('a', '900719925474099301', 8, 'Cloud 10', 'SUN');
const y = asset('b', '9007199254740993', 6, 'Cloud 2', 'ＳＵＮ');
const z = asset('c', '0', 0, '', '');
const w = asset('d', '1', 255);
const rows = [x, y, z, w];
const duplicates = similarHoldings(rows);

test('same-symbol warnings compare the entire snapshot and ignore empty fields', () => {
  assert.deepEqual([...duplicates], [x.id, y.id]);
  assert.deepEqual(reviewHoldings([x], 'similar', 'index', duplicates), [x]);
  assert.deepEqual([...similarHoldings([x, { ...w, name: 'Ｃｌｏｕｄ １０' }])], [x.id, w.id]);
});

test('quantity sorting handles extreme precision, mixed scales and tiny residuals', () => {
  assert.deepEqual(reviewHoldings(rows, 'all', 'smallest', duplicates), [z, w, y, x]);
  assert.deepEqual(reviewHoldings(rows, 'all', 'largest', duplicates), [x, y, w, z]);
  assert.equal(compareQuantity(x, { ...x, raw: x.raw+'0', decimals: 9 }), 0);
  assert.equal(compareQuantity(z, z), 0);
  assert.deepEqual(rows, [x, y, z, w]);
});

test('stable matching and ordering keep zero balances distinct from very small units', () => {
  assert.deepEqual(reviewHoldings(rows, 'positive', 'index', duplicates), [x, y, w]);
  assert.deepEqual(reviewHoldings(rows, 'zero', 'index', duplicates), [z]);
  assert.deepEqual(reviewHoldings(rows, 'all', 'name', duplicates), [y, x, z, w]);
});

test('collectible count keeps all digits across matched collections', () => {
  assert.equal(collectibleCount([{ raw:'9007199254740992' }, { raw: '3' }]), '9,007,199,254,740,995');
  assert.equal(collectibleCount([]), '0');
});

test('pasted asset IDs and script hashes cannot be spoofed by names', () => {
  const tricky = { ...w, name: x.id, symbol: x.hash };
  for (const input of ['Token ID: '+x.id, '资产 ID：'+x.id, x.id.toUpperCase()]) {
    assert.deepEqual(filterHoldings([tricky,x],input),[x]);
  }
  for (const input of ['Script hash: '+x.hash, '0x'+x.hash.toUpperCase(), x.hash]) {
    assert.deepEqual(filterHoldings([tricky,x],input),[x]);
  }
  assert.deepEqual(filterHoldings([x, {...z,name:'$SUN coin'}], '$sun'),[x]);
});

test('short IDs require both ends on the same field and keep collisions visible', () => {
  const short = x.id.slice(0, 8)+'…'+x.id.slice(-8);
  const collision = { ...w, id: 'a'.repeat(8)+'0'.repeat(50)+'a'.repeat(6)+'_0' };
  assert.deepEqual(filterHoldings([x,y,collision],short),[x,collision]);
  assert.deepEqual(filterHoldings(rows,'aaaaaaaa...bbbbbb_0'),[]);
  assert.deepEqual(filterHoldings(rows,x.hash.slice(0,9)+'...'+x.hash.slice(-9)),[x]);
});

test('history restores review preferences but ignores unsupported sort and filter fields', () => {
  const view = { network: '', owner:'A', tab:'cat20', page:2, query:'Cloud', selected:x.id, baseUnits:true, contract:false };
  const read = value => readHoldingsView(value, '', 'A', 'cat20');
  const sorted = { ...view, order:'name', scope:'similar' };
  assert.deepEqual(read(sorted),sorted);
  assert.deepEqual(read({ ...view, order:'malformed', scope:42 }),view);
});
