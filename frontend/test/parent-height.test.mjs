import test from 'node:test';
import assert from 'node:assert/strict';
import { parentCoinbase } from '../src/app/shared/parent-coinbase.ts';
import { parentHeight } from '../src/app/shared/parent-height.ts';

test('distinct OP_CAT Layer jobs can target the same Bitcoin height', () => {
  // Mainnet /api/blocks, OP_CAT Layer heights 449063 and 449064.
  const a = '032cf90e1a4d696e656420627920416e74506f6f6c20d3014601506c4ea601fabe6d6d' +
    '74df79c8ba56454e6f519d9ed48d86f8dcb7b644f1ef760bd1b67ff5d157f3ee10000000000000000000224a18742a0d54000000';
  const b = '032cf90e1b4d696e656420627920416e74506f6f6c393731b800040350c8c7fefabe6d6d' +
    '5f5c3b3eaa24e438e34a31ea55f32aed9e20975e79e03b2fb4f89ad05335c1111000000000000000000032dc0522000000000000';
  assert.equal(parentHeight(parentCoinbase({ auxpowCoinbase: a })), 981292);
  assert.equal(parentHeight(parentCoinbase({ extras: { coinbaseRaw: b } })), 981292);
  assert.equal(parentHeight(b.toUpperCase()), 981292);
  assert.equal(parentHeight(parentCoinbase({})), null);
});

test('BIP34 accepts minimal positive script numbers and required sign padding', () => {
  for (const [script, height] of [
    ['5100', 1], ['6000', 16], ['0111', 17], ['017f', 127], ['028000', 128],
    ['02ff7f', 32767], ['03008000', 32768], ['03ffff7f', 8388607],
    ['0400008000', 8388608], ['04ffffff7f', 2147483647],
  ]) {
    assert.equal(parentHeight(script), height, script);
  }
});

test('invalid input, truncation, negative, oversized and non-minimal pushes stay unknown', () => {
  for (const script of [
    null, undefined, 123, {}, '', '51', '00', '0000', '6100', '4c032cf90e',
    '032cf9', '032cf90', '032cf90egg', '032cf90e\n\n', '032cf90e' + '00'.repeat(97),
    '0100', '0101', '0110', '0180', '0181', '022c00', '03010100', '032cf98e',
    '0400000080', '050000008000',
  ]) {
    assert.equal(parentHeight(script), null, String(script));
  }
});
