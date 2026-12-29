import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { enteredSerial, holdingIds, serial } from '../src/app/components/native-assets/art-serials.ts';

test('pasted display IDs are accepted only by input fields', () => {
  for (const label of ['#7', '＃７', ' NFT #7 ', 'nft ＃ ７']) {
    assert.equal(enteredSerial(label), 7);
    assert.equal(serial(label), null);
  }
  assert.equal(enteredSerial('#０'), 0);
  assert.equal(enteredSerial('＃９００７１９９２５４７４０９９１'), Number.MAX_SAFE_INTEGER);
});
test('display normalization keeps the safe integer and canonical digit checks', () => {
  for (const value of ['00', '＃００', '＃１e2', '##7', '-0', '7 8', '²', 'NFT 7', '+7', '0xffff',
    '#9007199254740992', '7.0', '#9\u202e', '']) {
    assert.equal(enteredSerial(value), null, value);
  }
});
test('inclusive ranges intersect the holding list without inventing missing IDs', () => {
  const ids = ['0', '4', '7', '12', '9007199254740991'];
  assert.equal(holdingIds(ids, '  '), ids);
  for (const query of ['4-9', '＃４～#９', '4 至 9', '4–9', '4—9', '４－９']) {
    assert.deepEqual(holdingIds(ids, query), ['4','7']);
  }
  assert.deepEqual(holdingIds(ids, 'NFT #7'), ['7']);
  assert.deepEqual(holdingIds(ids, '#0–#0'), ['0']);
  assert.deepEqual(holdingIds(ids, '0-9007199254740991'), ids);
  assert.deepEqual(holdingIds(ids, '8-11'), []);
});
test('invalid ranges stay distinct from an empty result', () => {
  for (const bad of ['-1', '3-', '#5-4', '8--9', '1-2-3', '0-9007199254740992', '1e3', '0-02']) {
    assert.equal(holdingIds(['1','2'], bad), null, bad);
  }
});
