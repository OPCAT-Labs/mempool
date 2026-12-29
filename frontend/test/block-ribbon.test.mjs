import test from 'node:test';
import assert from 'node:assert/strict';
import { ribbonLinks, ribbonSpan } from '../src/app/components/block/block-ribbon.ts';
import { traceSpends, jointSpends } from '../src/app/components/block/spend-runs.ts';

function pair() {
  const source = {
    txid: '11'.repeat(32),
    vout: [
      { data: '03636174', scriptpubkey: 'aa', value: 1 },
      { data: 'adda', scriptpubkey: 'bb', value: 9026 }
    ],
    vin: [], status: {block_time: 16}
  };
  const spend = vout => ({txid: source.txid, vout, prevout: { ...source.vout[vout] }});
  const child = {
    txid: '22'.repeat(32), status: {block_time: 16},
    vin: [spend(1), {txid:'33'.repeat(32),vout:0}, spend(0)]
  };
  const loaded = new Map([[9, source], [10, child]]);
  const [joint] = jointSpends(traceSpends(loaded).links, loaded, 16);
  return [joint, 9, source, child];
}
test('the ribbon follows actual references when vin order is reversed and another input is inserted', () => {
  const [joint, pos, tx, child] = pair();
  assert.equal(joint.lanes.length, 2);
  const link = ribbonLinks(joint, pos, tx, child);
  assert.equal(link.file.vin, 2);
  assert.equal(link.state.vin, 0);
  assert.equal(link.file.out.value, 1);
  assert.equal(link.state.out.value, 9026);
});
test('incomplete or stale pairs never get connected', () => {
  const [joint, pos, tx, child] = pair();
  assert.equal(ribbonLinks(null, pos, tx, child), null);
  assert.equal(ribbonLinks(joint, pos, tx), null);
  assert.equal(ribbonLinks(joint, 8, tx, child), null);
  assert.equal(ribbonLinks(joint, pos, tx, {...child, txid: tx.txid}), null);
  assert.equal(ribbonLinks({...joint, to: pos}, pos, tx, child), null);
  assert.equal(ribbonLinks({...joint, lanes: joint.lanes.slice(1)}, pos, tx, child), null);
  assert.equal(ribbonLinks({...joint, lanes: [...joint.lanes, joint.lanes[0]]}, pos, tx, child), null);
});
test('both prevouts must still match value, script, payload and source', () => {
  for (const i of [0, 2]) {
    for (const changed of [{value: 0}, {scriptpubkey:'de'}, {data:'ad'}, {data:null}]) {
      const args = pair();
      Object.assign(args[3].vin[i].prevout, changed);
      assert.equal(ribbonLinks(...args), null);
    }
    for (const changed of [{is_coinbase:true}, {txid:'33'.repeat(32)}, {vout:9}, {prevout:null}]) {
      const args = pair();
      Object.assign(args[3].vin[i], changed);
      assert.equal(ribbonLinks(...args), null);
    }
  }
});
test('a duplicate reference invalidates either lane', () => {
  for (const i of [0, 2]) {
    const args = pair();
    args[3].vin.push({...args[3].vin[i]});
    assert.equal(ribbonLinks(...args), null);
  }
});
test('block 445019 ranges use inclusive absolute offsets and local data positions', () => {
  const sample = [190, 12613, 24, 12364, 4];
  assert.deepEqual(ribbonSpan('prefix', ...sample), {vout:0, start:190, end:213, offset:0});
  assert.deepEqual(ribbonSpan('image', ...sample), {vout:0, start:214, end:12577, offset:24});
  assert.deepEqual(ribbonSpan('commitment', ...sample), {vout:1, start:12617, end:12648, offset:4});
});
test('overlap, unverified positions, fractional offsets and integer overflow suppress byte targets', () => {
  assert.equal(ribbonSpan('prefix', 190, 200, 24, 12364, 4), null);
  assert.equal(ribbonSpan('prefix', 190, null, 24, 12364, 4), null);
  assert.equal(ribbonSpan('image', 190, 12613, 24, 12364.5, 4), null);
  assert.equal(ribbonSpan('commitment', 190, Number.MAX_SAFE_INTEGER, 24, 12364, 4), null);
});
