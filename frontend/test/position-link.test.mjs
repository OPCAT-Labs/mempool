import test from 'node:test';
import assert from 'node:assert/strict';
import { positionLink } from '../src/app/components/search-form/position-link.ts';

const hash = 'ab'.repeat(32);
const asset = hash + '_0';
const tx = '/tx/' + hash;
const block = '/block/' + hash;
const nft = '/collections?id=' + asset + '&nft=0';
const address = '15vqdQUQczkxE9knRBkzggwsDgq8U6FxAB';

function read(path, addressAllowed) {
  const url = new URL(path, 'https://mempool.opcatlabs.io');
  return positionLink(url.pathname, url.searchParams, url.hash, addressAllowed);
}

test('ordinary search retains its own route parser', () => {
  for (const url of [tx, tx + '?showFlow=true&trace=vin-1#flow', block, nft, '/?view=fees&at=1&band=mid']) {
    assert.equal(read(url), undefined, url);
  }
});

test('byte offsets and independent OP_CAT data fields start at zero', () => {
  assert.deepEqual(read(tx + '?byte=0#bytes').query, { byte: '0' });
  assert.equal(read(tx + '?byte=data-0').kind, 'payload');
  for (const suffix of ['byte=00', 'byte=-1', 'byte=2e3', 'byte=1#flow', 'byte=data-00', 'byte=1&byte=2', 'Byte=1']) {
    assert.equal(read(tx + '?' + suffix), null, suffix);
  }
});

test('block positions distinguish ordinary transaction 1 from output 0', () => {
  assert.equal(read(block + '?data=all').kind, 'blockData');
  assert.deepEqual(read(block + '?data=4%3A0').query, { data: '4:0' });
  assert.equal(read(block + '?spend=10').kind, 'spend');
  for (const suffix of ['data=0:2', 'spend=0', 'data=4&spend=4', 'data=1&extra=1', 'spend=2&page=1']) {
    assert.equal(read(block + '?' + suffix), null, suffix);
  }
});

test('address source positions require a current network match and a complete outpoint', () => {
  const url = '/address/' + address + '?sources=' + hash + ':0';
  assert.equal(read(url), null);
  assert.equal(read(url, id => id === address).query.sources, hash + ':0');
  assert.equal(read(url + '0', () => true), null);
});

test('CAT20 direction and complete hash are both required for a scoped fold', () => {
  const base = '/cat20/' + asset + '?fold=';
  assert.equal(read(base + '1').kind, 'fold');
  for (const direction of ['up-', 'down-', 'single-']) {
    assert.equal(read(base + direction + hash).query.fold, direction + hash);
    assert.equal(read(base + direction + hash.slice(1)), null);
  }
});

test('CAT721 identifiers keep collection and serial number independent', () => {
  const peer = 'cd'.repeat(32) + '_0.0';
  assert.equal(read(nft + '&origin=1').kind, 'origin');
  assert.deepEqual(read(nft + '&pair=' + peer).query, { id: asset, nft: '0', pair: peer });
  for (const suffix of ['pair=0', 'pair=' + asset + '.0', 'pair=1&origin=1', 'pair=9007199254740992', 'pair=1.2.3']) {
    assert.equal(read(nft + '&' + suffix), null, suffix);
  }
});

test('a pinned block-space slot retains reorg detection when available', () => {
  const path = '/?view=split&at=449165&slot=4';
  assert.equal(read(path).query.slot, '4');
  assert.equal(read(path + '&block=' + hash).query.block, hash);
  for (const suffix of ['&slot=1', '&block=unknown', '&view=fees', '&compare=1']) {
    assert.equal(read(path + suffix), null);
  }
});

test('mobile transaction layout is stripped only for valid byte links', () => {
  assert.deepEqual(read(tx + '?byte=22963&mode=details#bytes'), read(tx + '?byte=22963#bytes'));
  assert.deepEqual(read(tx + '?mode=details&byte=data-3#bytes'), read(tx + '?byte=data-3#bytes'));
  for (const suffix of ['&mode=other', '&mode=details&mode=details', '&mode=details&x=1']) {
    assert.equal(read(tx + '?byte=214' + suffix), null);
  }
});

test('the retired demo is an ordinary overview link, never a transaction position', () => {
  assert.equal(read('/?view=print'), undefined);
  assert.equal(read(tx + '?view=print'), null);
  for (const suffix of ['&view=print', '&watch=1', '&slot=9', '#other']) {
    assert.equal(read('/?view=print' + suffix), null);
  }
});

test('shared inputs and pairs of block positions have distinct anchors', () => {
  assert.deepEqual(read(tx + '?join=0&mode=details#join').query, { join: '0' });
  assert.equal(read(tx + '?join=2#join').kind, 'jointInput');
  assert.deepEqual(read(block + '?join=9%3A10').query, { join: '9:10' });
  assert.equal(read(block + '?join=9:10').kind, 'jointBlock');
  for (const param of ['01', '-1', '9:10', '0&join=1', '1#bytes', '1&byte=data-0', '100000000']) {
    assert.equal(read(tx + '?join=' + param), null);
  }
  for (const param of ['1', '0:1', '1:1', '10:9', '2:3#join', '1:2&data=2:1', '01:2']) {
    assert.equal(read(block + '?join=' + param), null);
  }
});

test('gallery positions are safe integers and peer identity uses the entire collection ID', () => {
  const path = '/collections?id=' + asset + '&gallery=';
  const peer = hash + '_1';
  assert.deepEqual(read(path + '0').query, { id: asset, gallery: '0' });
  assert.deepEqual(read(path + '2&peer=' + peer).query, { id: asset, gallery: '2', peer });
  for (const param of ['00', '9007199254740992', '1.0', '0#join', '0&nft=2', '1&peer=',
    '0&peer=' + asset.toUpperCase(), '0&peer=' + peer + '&peer=' + peer]) {
    assert.equal(read(path + param), null);
  }
});

test('block visualization links retain ordinary transaction positions on the detail route', () => {
  const link = read(block + '?view=split&slot=10');
  assert.equal(link.route, '/block');
  assert.equal(link.id, hash);
  assert.equal(link.kind, 'split');
  assert.deepEqual(link.query, { view: 'split', slot: '10' });
  assert.deepEqual(read('/block/449165?view=split').query, { view: 'split' });
  for (const bad of ['&slot=0', '&slot=1&slot=2', '&slot=01', '&slot=-1', '&join=2:3', '&spend=4', '&view=split', '#other']) {
    assert.equal(read(block + '?view=split' + bad), null, bad);
  }
  assert.equal(read('/block/nope?view=split'), null);
  assert.equal(read(block + '?slot=2'), null);
});

test('a block comparison keeps the requested six-block window, focus and metric', () => {
  for (const metric of ['regular', 'records', 'fees', 'bytes']) {
    const position = read('/?compare=0&metric=' + metric + '&at=5');
    assert.equal(position.kind, 'compare');
    assert.equal(position.route, '/');
    assert.equal(position.id, '0');
    assert.deepEqual(position.query, { at: '5', compare: '0', metric });
  }
  assert.deepEqual(read('/?at=0').query, { at: '0' });
  assert.equal(read('/?at=12').kind, 'city');
  assert.deepEqual(read('/?sky=1').query, { compare: 'latest' });
  assert.deepEqual(read('/?sky=10&at=12').query, { at: '12', compare: '10' });
  assert.deepEqual(read('/?compare=latest&metric=fees').query, { compare: 'latest', metric: 'fees' });
  assert.equal(read('/?compare=latest&at=0').id, '0');
});

test('ambiguous, malformed and out-of-window comparison links fail closed', () => {
  for (const query of ['at=5&compare=6', 'at=6&compare=0', 'at=0&compare=-1', 'compare=0&sky=1',
    'compare=0&compare=1', 'at=0&at=0', 'at=1&compare=01', 'at=1&compare=1&metric=other',
    'compare=latest&metric=fees&metric=bytes', 'compare=latest&view=fees', 'compare=latest&watch=1',
    'compare=1&link=other', 'compare=1234567890', 'at=', 'compare=', 'at=00', 'compare=1#other']) {
    assert.equal(read('/?' + query), null, query);
  }
});
