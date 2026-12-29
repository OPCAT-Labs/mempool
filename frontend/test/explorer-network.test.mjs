import test from 'node:test';
import assert from 'node:assert/strict';
import { networkDestination, networkPrefix, previewPeer } from '../src/app/shared/explorer-network.ts';

test('switch networks within the active origin, keeping only the selected language', () => {
  for (const [root, origin] of [['mainnet', 'http://127.0.0.1:4320'], ['testnet', 'http://127.0.0.1:4321']]) {
    for (const lang of ['/zh', '', '/pt-BR']) {
      const other = root === 'testnet' ? 'mainnet' : 'testnet';
      const detail = origin + lang + '/tx/123?q=mine#vout=1';
      const next = new URL(networkDestination(root === 'testnet', lang, root), detail);
      assert.equal(next.href, origin + lang + '/' + other + '/');
      assert.equal(new URL(networkDestination(other === 'testnet', lang, root), next).href, origin + lang + '/');
      assert.equal(networkPrefix(other, root), '/' + other);
      assert.equal(networkPrefix(root, root), '');
    }
  }
  assert.equal(networkPrefix('testnet'), '');
});

test('production switches to the official origin and preserves only the language', () => {
  assert.equal(networkDestination(false, '/ja'), 'https://testnet.opcatlabs.io/ja/');
  assert.equal(networkDestination(true, ''), 'https://mempool.opcatlabs.io/');
  for (const port of [undefined, -1, 0, 4320, 65536, 1.5]) {
    assert.equal(previewPeer('http://localhost:4320', port), null);
  }
  assert.equal(previewPeer('https://localhost.example:4320', 4321), null);
});
