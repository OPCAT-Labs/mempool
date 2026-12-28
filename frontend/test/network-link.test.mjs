import test from 'node:test';
import assert from 'node:assert/strict';
import { networkLink } from '../src/app/components/search-form/network-link.ts';
import { mainExplorer, testExplorer, previewPeer } from '../src/app/shared/explorer-network.ts';

const current = 'http://127.0.0.1:4320';
const peer = previewPeer(current, 4321);
const origins = { mainnet: mainExplorer, testnet: testExplorer, current, peer, root: 'mainnet' };
const tx = '/tx/' + '1'.repeat(64);

test('origin defaults are stable after switching networks, while relative links follow the active network', () => {
  for (const config of [origins, { ...origins, current: peer, peer: current, root: 'testnet' }]) {
    for (const active of ['mainnet', 'testnet']) {
      for (const path of [tx, '/zh' + tx, '/en-US' + tx]) {
        assert.equal(networkLink(path, active, config).network, active);
        for (const origin of [current, mainExplorer]) {
          assert.equal(networkLink(origin + path, active, config).network, 'mainnet');
        }
        for (const origin of [peer, testExplorer]) {
          assert.equal(networkLink(origin + path, active, config).network, 'testnet');
        }
      }
    }
  }
});

test('an explicit network overrides a trusted origin without discarding the record position', () => {
  for (const origin of ['', current, peer, mainExplorer, testExplorer]) {
    for (const locale of ['', '/zh', '/en-US']) {
      for (const name of ['testnet', 'mainnet']) {
        const url = origin + locale + '/' + name + tx + '?byte=123#bytes';
        const result = networkLink(url, name === 'testnet' ? 'mainnet' : 'testnet', origins);
        assert.equal(result.network, name);
        assert.equal(result.path, tx);
        assert.equal(result.link.search, '?byte=123');
        assert.equal(result.link.hash, '#bytes');
      }
    }
  }
  assert.equal(networkLink('/zh/testnet?compare=latest', 'mainnet', origins).path, '/');
  assert.equal(networkLink('/zh/mainnet/collections?id=1', 'testnet', origins).path, '/collections');
});

test('a network prefix cannot authorize an untrusted host, credentials or path traversal', () => {
  for (const text of ['//127.0.0.1:4320/testnet', 'http://127.0.0.1:4322/mainnet',
      'https://example.org/testnet', 'https://user@testnet.opcatlabs.io/mainnet',
      '/testnet/../mainnet', '/zh/testnet/%2E%2e/mainnet', '/zh/mainnet /testnet', '/zh\\testnet']) {
    assert.equal(networkLink(text + tx, 'testnet', origins), null, text);
  }
});
