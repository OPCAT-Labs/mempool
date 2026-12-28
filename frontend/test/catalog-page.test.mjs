import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogAsset, catalogHoldings, catalogId, catalogSuggestions, checkCatalogPage, InvalidCatalogPage, isAssetId,
} from '../src/app/components/native-assets/catalog-page.ts';

const prefix = 'ac'.repeat(32);
const record = n => ({ tokenId: prefix + '_' + n, name: 'OP', symbol: 'OP' });
const rows = [record(1), record(10)];

const match = n => ({ ...record(n), decimals: 2 });
const search = (...tokens) => ({ code: 0, data: { tokens } });

for (const collections of [false, true]) {
  const kind = collections ? 'collection' : 'token';
  const other = collections ? 'token' : 'collection';
  const id = prefix + '_4294967295';
  const script = 'f1'.repeat(32);
  const row = { [kind+'Id']: id, [kind+'ScriptHash']: script, name: 'CAT',
    genesisTxid: 'b'.repeat(64), deployTxid: null, deployHeight: null };

  test(kind + ' lookup verifies the requested ID or script and normalizes both without mutation', () => {
    const upper = { ...row, [kind+'Id']: id.toUpperCase(), [kind+'ScriptHash']: script.toUpperCase() };
    for (const key of [id, script, id.toUpperCase(), script.toUpperCase()]) {
      assert.deepEqual(catalogAsset(upper, key, collections), row);
    }
    assert.equal(upper[kind+'Id'], id.toUpperCase());
    assert.equal(upper[kind+'ScriptHash'], script.toUpperCase());
  });

  test(kind + ' lookup accepts only explicit null as absent and allows sparse ID records', () => {
    assert.equal(catalogAsset(null, id, collections), null);
    const sparse = { [kind+'Id']: id };
    assert.deepEqual(catalogAsset(sparse, id, collections), sparse);
    assert.throws(() => catalogAsset(sparse, script, collections), InvalidCatalogPage);
    for (const missing of [undefined, false, 0, '', [], {}]) {
      assert.throws(() => catalogAsset(missing, id, collections), InvalidCatalogPage);
    }
  });

  test(kind + ' lookup rejects a different outpoint, minter, protocol or malformed script', () => {
    for (const key of [prefix+'_0', prefix+'_4294967296', prefix, row.genesisTxid, 'abc']) {
      assert.throws(() => catalogAsset({ ...row, minterScriptHash: prefix }, key, collections), InvalidCatalogPage);
    }
    for (const change of [
      { [other+'Id']: id }, { [other+'ScriptHash']: script }, { [kind+'Id']: prefix+'_01' },
      { protocol: collections ? 'CAT20' : 'CAT721' }, { [kind+'ScriptHash']: [script] },
      { [kind+'ScriptHash']: script.slice(1) }, { [kind+'Id']: [id] },
    ]) {
      assert.throws(() => catalogAsset({ ...row, ...change }, script, collections), InvalidCatalogPage);
    }
  });
}

test('CAT20 search distinguishes an empty match list from a failed or absent source', () => {
  assert.deepEqual(catalogSuggestions(search()), []);
  const failures = [503, '0', false, null].map(code => ({ ...search(match(1)), code }));
  for (const bad of [null, {}, { code: 0 }, { code: 0, data: null }, { code: 0, data: {} },
    { code: 0, data: { tokens: {} } }, { data: { tokens: [] } }, ...failures]) {
    assert.throws(() => catalogSuggestions(bad), InvalidCatalogPage);
  }
});

test('CAT20 search keeps distinct IDs sharing a ticker and permits a missing testnet deployment', () => {
  const a = { ...match(1), tokenId: prefix.toUpperCase() + '_1', deployTxid: null, deployHeight: null };
  const b = { ...match(4294967295), deployTxid: 'f1'.repeat(32), decimals: 0 };
  assert.deepEqual(catalogSuggestions(search(a, b)), [{ ...a, tokenId: record(1).tokenId }, b]);
  assert.equal(a.tokenId, prefix.toUpperCase() + '_1');
});

test('CAT20 search rejects duplicates, mismatched protocols, malformed IDs and labels', () => {
  const a = { ...match(1), tokenScriptHash: 'ab'.repeat(32) };
  const invalid = [
    a, { tokenId: a.tokenId.toUpperCase() }, { tokenScriptHash: 'AB'.repeat(32) },
    { tokenId: [record(2).tokenId] }, { tokenId: prefix + '_01' }, { tokenId: prefix + '_4294967296' },
    { collectionId: null }, { collectionScriptHash: 'a'.repeat(64) }, { protocol: 'CAT721' },
    { name: [] }, { symbol: null }, { name: ' ', symbol: '' },
    ...[false, 2.1, -1, 256, null, '2'].map(decimals => ({ decimals })),
  ];
  for (const bad of [null, [], 'bad', ...invalid.map(patch => ({ ...match(2), ...patch }))]) {
    assert.throws(() => catalogSuggestions(search(a, bad)), InvalidCatalogPage);
  }
});

test('CAT20 search cannot coerce malformed hashes into links', () => {
  for (const key of ['tokenScriptHash', 'minterScriptHash', 'adminScriptHash', 'deployTxid', 'genesisTxid']) {
    for (const value of [1, '', ['a'.repeat(64)], 'b'.repeat(63), 'g'.repeat(64)]) {
      assert.throws(() => catalogSuggestions(search({ ...match(1), [key]: value })), InvalidCatalogPage);
    }
  }
});

test('CAT20 search checks the requested slice and optional tracker metadata', () => {
  const page = data => ({ code: 0, data: { tokens: [match(1)], total: 9, trackerBlockHeight: 100, ...data } });
  assert.equal(catalogSuggestions(page({}), 8, 8).length, 1);
  assert.equal(catalogSuggestions(page({})).length, 1);
  assert.deepEqual(catalogSuggestions(page({ tokens: [] }), 12, 4), []);
  for (const change of [{total: 8}, {total: 10}, {total: '9'}, {total: -1}, {trackerBlockHeight: null},
    {trackerBlockHeight: '1'}, {trackerBlockHeight: -1}, {trackerBlockHeight: 1.5}]) {
    assert.throws(() => catalogSuggestions(page(change), 8, 8), InvalidCatalogPage);
  }
  assert.throws(() => catalogSuggestions(search(match(1), match(2)), 0, 1), InvalidCatalogPage);
});

test('catalogue keeps the output index and normalizes only hex casing', () => {
  assert.equal(catalogId(record(1), false), prefix + '_1');
  assert.equal(catalogId({collectionId: prefix.toUpperCase() + '_10'}, true), prefix + '_10');
  assert.ok(isAssetId(prefix + '_4294967295'));
  for (const bad of [null, '', prefix, prefix + '_01', prefix + '_4294967296', [prefix + '_1']]) {
    assert.equal(isAssetId(bad), false);
  }
});

test('catalogue rejects a protocol mix, repeated IDs and broken rows, but not reused names', () => {
  checkCatalogPage({ list: rows, total: 2 }, false, 0, 6);
  for (const entry of [record(1), {tokenId: prefix.toUpperCase() + '_1'}, {collectionId: prefix + '_2'},
    { ...record(2), collectionId: null }, ['data'], null, { tokenId: [prefix + '_2'] }]) {
    assert.throws(() => checkCatalogPage({ list: [rows[0], entry], total: 2 }, false, 0, 6), InvalidCatalogPage);
  }
  assert.throws(() => checkCatalogPage({ list: rows, total: 2 }, true, 0, 12), InvalidCatalogPage);
});

test('catalogue counts, pages past the end and complete final slices are valid', () => {
  checkCatalogPage({ total: 0 }, true, 0, 0);
  checkCatalogPage({ total: 81 }, false, 0, 0);
  checkCatalogPage({ list: [], total: 0 }, false, 0, 6);
  checkCatalogPage({ list: [], total: 8 }, false, 12, 6);
  checkCatalogPage({ list: rows, total: 8 }, false, 6, 6);
  for (const bad of [null, {}, { total: 8 }, { total: 7, list: rows }, { total: 9, list: rows },
    { total: 2, list: rows }, { total: 8, list: [] }, { total: 8.01, list: rows }]) {
    assert.throws(() => checkCatalogPage(bad, false, 6, 6), InvalidCatalogPage);
  }
  for (const total of ['0', -1, 4.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => checkCatalogPage({total}, true, 0, 0), InvalidCatalogPage);
  }
});

const token = { ...record(1), confirmed: '2076230923347101', tokenScriptHash: 'af'.repeat(32), decimals: 8 };
const collection = { name: 'Cat', symbol: 'CAT', collectionId: prefix + '_5',
  collectionScriptHash: 'ed'.repeat(32), confirmed: '12' };
const tokens = (...balances) => ({ balances, trackerBlockHeight: 123 });
const nfts = (...collections) => ({ collections, trackerBlockHeight: 123 });

test('holdings keep exact base units and normalize only asset keys and label whitespace', () => {
  const raw = '90071992547409930123456789';
  const input = { ...token, confirmed: raw, tokenId: token.tokenId.toUpperCase(),
    name: '  ABC  ', tokenScriptHash: token.tokenScriptHash.toUpperCase() };
  assert.deepEqual(catalogHoldings(tokens(input), false), [
    { name: 'ABC', symbol: 'OP', raw, hash: token.tokenScriptHash, id: token.tokenId, decimals: 8 },
  ]);
  assert.equal(input.name, '  ABC  ');
  assert.equal(catalogHoldings(nfts(collection), true)[0].decimals, 0);
  assert.deepEqual(catalogHoldings(nfts(), true), []);
  assert.deepEqual(catalogHoldings(tokens(), false), []);
});

test('holdings refuse missing and invalid index heights and mixed protocols', () => {
  for (const height of [undefined, null, '2', 0.1, -1, 2147483647, Infinity]) {
    assert.throws(() => catalogHoldings({ ...tokens(token), trackerBlockHeight: height }, false), InvalidCatalogPage);
  }
  for (const input of [null, {}, { trackerBlockHeight: 0 }, { ...tokens(token), collections: [] },
    nfts(collection), tokens(collection), tokens(null), tokens({ ...token, collectionId: '' })]) {
    assert.throws(() => catalogHoldings(input, false), InvalidCatalogPage);
  }
  assert.throws(() => catalogHoldings(tokens(token), true), InvalidCatalogPage);
});

test('an invalid precision cannot turn a base unit count into a displayed balance', () => {
  for (const decimals of [false, true, '8', undefined, null, [], -1, 256, 1.5]) {
    assert.throws(() => catalogHoldings(tokens({ ...token, decimals }), false), InvalidCatalogPage);
  }
  for (const decimals of [0, 8, 255]) {
    assert.equal(catalogHoldings(tokens({ ...token, decimals }), false)[0].decimals, decimals);
  }
});

test('a malformed value invalidates the entire snapshot for both protocols', () => {
  for (const confirmed of [1, -1, '1e8', '-3', '01', '2.8', ['1'], null, '']) {
    assert.throws(() => catalogHoldings(tokens({ ...token, confirmed }), false), InvalidCatalogPage);
    assert.throws(() => catalogHoldings(nfts({ ...collection, confirmed }), true), InvalidCatalogPage);
  }
  assert.equal(catalogHoldings(tokens({ ...token, confirmed: '0' }), false)[0].raw, '0');
});

test('case aliases and repeated contracts fail but identical labels on different assets are allowed', () => {
  const second = { ...token, tokenId: prefix + '_20', tokenScriptHash: 'ba'.repeat(32) };
  assert.equal(catalogHoldings(tokens(token, second), false).length, 2);
  for (const change of [{ tokenId: token.tokenId.toUpperCase() }, { tokenScriptHash: token.tokenScriptHash.toUpperCase() },
    { name: {} }, { symbol: 12 }, { tokenScriptHash: 'g'.repeat(64) }, { tokenId: [second.tokenId] },
    { collectionScriptHash: collection.collectionScriptHash }]) {
    assert.throws(() => catalogHoldings(tokens(token, { ...second, ...change }), false), InvalidCatalogPage);
  }
});
