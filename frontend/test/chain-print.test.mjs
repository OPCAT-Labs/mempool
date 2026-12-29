import test from 'node:test';
import assert from 'node:assert/strict';
import { avatarTx, avatarMint, avatarBlock, avatarOutput, prefixBytes, spendsBoth } from '../src/app/dashboard/chain-print.ts';

const status = { confirmed: true, block_hash: avatarBlock, block_height: 445019, block_time: 1797771861 };
const data = Buffer.from(prefixBytes).toString('hex') + 'ff'.repeat(12364);
const source = {
  status, txid: avatarTx,
  vout: [{ scriptpubkey: '51', value: 1, data }, { scriptpubkey: '52', data: 'ff', value: 9026 }],
};
const mint = {
  status, txid: avatarMint,
  vin: [{ is_coinbase: false, prevout: { value: 1 } }, ...source.vout.map((prevout, vout) => ({ is_coinbase: false, txid: avatarTx, vout, prevout: { ...prevout } }))],
};

test('envelope prefix marks the protocol and content type', () => {
  const header = Buffer.from(prefixBytes);
  assert.equal(header.length, 24);
  assert.equal(header.toString('ascii', 1, 4), 'cat');
  assert.equal(header.toString('ascii', 10, 20), 'image/jpeg');
});

test('sample framing requires the recorded chain location, value and complete hex', () => {
  assert.equal(avatarOutput(source), data);
  for (const patch of [
    { txid: avatarMint }, { status: { ...status, confirmed: false } }, { status: { ...status, block_hash: '00' } },
    { status: { ...status, block_time: 1797771860 } }, { status: { ...status, block_height: 0 } },
    ...[{ value: 2 }, { data: data.slice(2) }, { data: '00' + data }, { data: 'xy' + data.slice(2) }]
      .map(output => ({ vout: [{ ...source.vout[0], ...output }] })),
  ]) {
    assert.equal(avatarOutput({ ...source, ...patch }), null);
  }
});

test('both original outputs must match the mint inputs in order', () => {
  assert.equal(spendsBoth(source, mint), true);
  assert.equal(spendsBoth(source, { ...mint, txid: avatarTx }), false);
  assert.equal(spendsBoth(source, { ...mint, vin: mint.vin.slice(0, 2) }), false);
  for (const index of [1, 2]) {
    for (const key of ['txid', 'vout', 'prevout.data', 'prevout.scriptpubkey', 'prevout.value']) {
      const changed = structuredClone(mint);
      const input = changed.vin[index];
      if (key.startsWith('prevout.')) input.prevout[key.slice(8)] = null;
      else input[key] = null;
      assert.equal(spendsBoth(source, changed), false);
    }
  }
});

test('conflicting block time, a coinbase or duplicate input invalidates the mint comparison', () => {
  assert.equal(spendsBoth(source, { ...mint, status: { ...status, block_time: 0 } }), false);
  assert.equal(spendsBoth(source, { ...mint, vin: [...mint.vin, mint.vin[1]] }), false);
  const changed = structuredClone(mint);
  changed.vin[1].is_coinbase = true;
  assert.equal(spendsBoth(source, changed), false);
  assert.equal(spendsBoth(source, { ...mint, vin: [mint.vin[1], ...mint.vin.slice(1)] }), false);
});

test('the additional input and both sample amounts have to agree before showing totals', () => {
  for (const prevout of [null, {}, { value: 0 }, { value: 2 }]) {
    const changed = structuredClone(mint);
    changed.vin[0].prevout = prevout;
    assert.equal(spendsBoth(source, changed), false);
  }
  const original = structuredClone(source);
  const changed = structuredClone(mint);
  original.vout[1].value = changed.vin[2].prevout.value = 9025;
  assert.equal(spendsBoth(original, changed), false);
});
