import test from 'node:test';
import assert from 'node:assert/strict';
import { foldSample, includedTxs } from '../src/app/components/cat20-token/token-fold.ts';

const [a, b, c, d] = ['a','b','c','d'].map(s => s.repeat(64));
const token = { tokenId: a + '_0', tokenScriptHash: 'ef'.repeat(32), decimals: 8 };
const amount = '900719925474099312345';
const owner = 'ab'.repeat(20);
const output = (raw = amount) => ({
  value: 1, scriptpubkey: '51', data: '02ff',
  catInfo: { type: 'cat20', tokenInfo: { info: { ...token }, cat20State: { address: owner, amount: raw } } },
});
const tx = (txid, parent) => ({
  txid, vin: [{ txid: parent, vout: 0, prevout: output() }], vout: [output()],
});

test('CAT20 fold removes only re-spent outputs and keeps integer precision out of order', () => {
  const rows = [tx(c, b), tx(a, d), tx(b, a)];
  rows[0].vin[0].prevout.catInfo.tokenInfo.cat20State.address = owner.toUpperCase();
  const result = foldSample(rows, token);
  assert.deepEqual(result.incomplete, []);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.gross, BigInt(amount) * 3n);
  assert.equal(result.reused, BigInt(amount) * 2n);
  assert.equal(result.ratio, 66.6666);
  assert.deepEqual(result.owners, [{ owner, start: BigInt(amount), end: BigInt(amount), via: 2 }]);
  assert.deepEqual(result.starts.map(s => s.point), [d + ':0']);
  assert.deepEqual(result.ends.map(s => s.point), [c + ':0']);
  assert.deepEqual([...includedTxs(result, b, 'up')], [b, a]);
  assert.deepEqual([...includedTxs(result, b, 'down')], [b, c]);
  assert.deepEqual([...includedTxs(result, b, 'single')], [b]);
});

test('same owner and amount cannot link a different output index or a second spender', () => {
  const second = tx(b, a);
  second.vin[0].vout = 1;
  const absent = foldSample([tx(a, d), second], token);
  assert.equal(absent.pairs.length, 0);
  assert.deepEqual(new Set(absent.conflicts), new Set([a, b]));
  const repeated = foldSample([tx(a, d), tx(b, a), tx(c, a)], token);
  assert.equal(repeated.reused, 0n);
  assert.deepEqual(new Set(repeated.conflicts), new Set([a, b, c]));
});

test('each independent mismatch breaks the CAT20 link', () => {
  for (const change of [
    o => o.value++, o => o.data = '03ff', o => o.scriptpubkey = '52',
    o => o.catInfo.tokenInfo.cat20State.amount = '5',
    o => o.catInfo.tokenInfo.cat20State.address = 'de'.repeat(20),
  ]) {
    const child = tx(b, a);
    change(child.vin[0].prevout);
    const result = foldSample([tx(a, d), child], token);
    assert.deepEqual(result.pairs, []);
    assert.deepEqual(new Set(result.conflicts), new Set([a, b]));
  }
});

test('bad states, wrong contract or precision and missing previous outputs are incomplete', () => {
  for (const change of [
    o => o.catInfo.tokenInfo.info.decimals--,
    o => o.catInfo.tokenInfo.info.tokenScriptHash = c,
    o => o.catInfo.tokenInfo.cat20State = null,
    ...[1, '-1', '0.5', '1e8', ''].map(value => o => o.catInfo.tokenInfo.cat20State.amount = value),
  ]) {
    const bad = tx(a, d);
    change(bad.vout[0]);
    const result = foldSample([bad], token);
    assert.deepEqual(result.incomplete, [a]);
    assert.equal(result.gross, 0n);
    assert.equal(result.ratio, null);
  }
  const missing = tx(a, d);
  missing.vin[0].prevout = null;
  assert.deepEqual(foldSample([missing], token).incomplete, [a]);
});

test('a non-string CAT20 owner marks the row incomplete instead of creating a synthetic holder', () => {
  const bad = tx(a, d);
  bad.vout[0].catInfo.tokenInfo.cat20State.address = 1;
  const result = foldSample([bad], token);
  assert.deepEqual(result.incomplete, [a]);
  assert.deepEqual(result.ends, []);
});

test('a null input does not prevent scanning the remaining rows for broken references', () => {
  const bad = tx(b, a);
  bad.vin = [null];
  const result = foldSample([tx(a, d), bad], token);
  assert.deepEqual(result.incomplete, [b]);
  assert.deepEqual(result.pairs, []);
  assert.equal(result.reused, 0n);
});
