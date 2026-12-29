import test from 'node:test';
import assert from 'node:assert/strict';
import { traceSpends, jointSpends, jointTarget, matchedBalance, otherInputs } from '../src/app/components/block/spend-runs.ts';

const parent = 'ab'.repeat(32);
const child = 'bc'.repeat(32);
const foreign = 'cd'.repeat(32);
const stamp = 1797771861;
function fixture() {
  const status = { block_time: stamp };
  const vout = [1, 9026, 4].map((value, n) => ({ value, scriptpubkey: 'abcd', data: 'ee'.repeat(n) }));
  const vin = [{ txid: foreign, is_coinbase: false, vout: 0, prevout: { value: 1 } },
    ...vout.map((out, n) => ({ txid: parent, is_coinbase: false, vout: n, prevout: { ...out } }))];
  return new Map([
    [10, { txid: child, vin, vout: [{ value: 9028 }], status: { ...status }, fee: 4 }],
    [9, { txid: parent, vin: [], vout, status: { ...status } }],
  ]);
}

function groups(rows) {
  return jointSpends(traceSpends(rows).links, rows, stamp);
}

test('pair positions are unique regular transactions in ascending block order', () => {
  assert.deepEqual(jointTarget(['9:10'], 15), { from: 9, to: 10 });
  for (const input of [[], ['1:3', '1:3'], ['2:1'], ['0:2'], ['2:2'], ['1:15'], ['2:03'], ['01:2'], ['2:2.5'], ['1e1:12']]) {
    assert.equal(jointTarget(input, 15), null);
  }
});

test('three distinct outputs can be spent together and stay ordered by input', () => {
  const rows = fixture();
  rows.get(10).vin.reverse();
  const [group] = groups(rows);
  assert.equal(group.value, 9031);
  assert.deepEqual(group.lanes.map(l => [l.vout, l.vin]), [[2, 0], [1, 1], [0, 2]]);
  const other = otherInputs(group, rows.get(10));
  assert.equal(other, 1);
  assert.equal(matchedBalance(group, rows.get(10), other), 9028);
});

test('a missing or conflicting third reference cannot be silently dropped', () => {
  for (const patch of [
    x => { x.vin[3].prevout = null; },
    x => { x.vin[3].vout = 0; },
    x => { x.vin[3].prevout.value++; },
    x => { x.vin[3].prevout.data = 'ee'; },
    x => { x.vin[3].prevout.scriptpubkey = '12'; },
    x => { x.vin[3].is_coinbase = true; },
    x => { x.status.block_time++; },
  ]) {
    const rows = fixture();
    patch(rows.get(10));
    assert.deepEqual(groups(rows), []);
  }
});

test('missing or invalid byte fields suppress the entire pair even when both ends agree', () => {
  for (const data of [null, undefined, '0', 'fq', 123]) {
    const rows = fixture();
    rows.get(9).vout[0].data = data;
    rows.get(10).vin[1].prevout.data = data;
    assert.deepEqual(groups(rows), []);
  }
});

test('unsafe totals, one input and unknown pages produce no group', () => {
  const rows = fixture();
  assert.deepEqual(groups(new Map([[10, rows.get(10)]])), []);
  rows.get(9).vout[0].value = rows.get(10).vin[1].prevout.value = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(groups(rows), []);
  const one = fixture();
  one.get(10).vin.splice(2);
  assert.deepEqual(groups(one), []);
});

test('missing amounts, repeated inputs, and fee discrepancies cannot yield balanced accounts', () => {
  const rows = fixture();
  const [pair] = groups(rows);
  const tx = rows.get(10);
  tx.vin[0].prevout = null;
  assert.equal(otherInputs(pair, tx), null);
  assert.equal(matchedBalance(pair, tx, null), null);
  tx.fee = 5;
  assert.equal(matchedBalance(pair, tx, 1), null);
  tx.fee = 4;
  tx.vin.push({ ...tx.vin[0] });
  assert.equal(matchedBalance(pair, tx, 1), null);
});
