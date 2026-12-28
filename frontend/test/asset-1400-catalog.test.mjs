import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCatalogText, catalogFilter, catalogHeight, catalogMint } from '../src/app/components/native-assets/catalog-filter.ts';
import { checkCatalogPage, InvalidCatalogPage } from '../src/app/components/native-assets/catalog-page.ts';

const row = { searchable: 'river dawn cat7', height: 12001, mint: 12345 };

test('Catalogue normalizes phone keyboard width without transliterating arbitrary Unicode IDs', () => {
  assert.equal(normalizeCatalogText(' ＡＢ：０ '), 'ab:0');
  assert.equal(normalizeCatalogText('⓪'), '⓪');
});

test('Catalogue search combines words in either order and permits an empty query', () => {
  assert.ok(catalogFilter('ＣＡＴ７  River')(row));
  assert.ok(catalogFilter(' ')(row));
  assert.equal(catalogFilter('river other')(row), false);
});

test('Block filter matches deployment or mint, respecting numeric group boundaries and zero', () => {
  for (const query of ['＃１２，００１', 'river #12,345', '#12345']) {
    assert.ok(catalogFilter(query)(row), query);
  }
  for (const query of ['#1,2001', '#1234', '#12,345 other']) {
    assert.equal(catalogFilter(query)(row), false, query);
  }
  assert.ok(catalogFilter('#0')({ ...row, mint: 0 }));
});

test('Never link to tracker sentinels, heights above tip, or reversed first mints', () => {
  for (const h of [-1, 1.2, null, undefined, 2147483647, 2147483648]) {
    assert.equal(catalogHeight(h, null), null);
  }
  assert.equal(catalogHeight(11, 10), null);
  assert.equal(catalogMint(8, 9, 10), null);
  assert.equal(catalogMint(9, 9, 10), 9);
  assert.equal(catalogMint(0, null, null), 0);
});

for (const nft of [false, true]) {
  test('Reject contradictory protocol or contract in catalogue ' + (nft ? 'CAT721' : 'CAT20'), () => {
    const item = { [nft ? 'collectionId' : 'tokenId']: 'ab'.repeat(32) + '_0' };
    const page = overrides => checkCatalogPage({ total: 1, list: [{ ...item, ...overrides }] }, nft, 0, 6);
    page({});
    page({ protocol: nft ? 'CAT721' : 'CAT20' });
    assert.throws(() => page({ protocol: nft ? 'CAT20' : 'CAT721' }), InvalidCatalogPage);
    assert.throws(() => page({ [nft ? 'tokenScriptHash' : 'collectionScriptHash']: 'cd'.repeat(32) }), InvalidCatalogPage);
  });
}
