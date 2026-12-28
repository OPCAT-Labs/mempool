import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Constructor parameter properties require TS emission. Resolve the same CSV
// helper as the app and let the compiler elide the type-only Angular imports.
const source = new URL('../src/app/components/address/sources.ts', import.meta.url);
const csv = new URL('../block/save-csv.ts', source);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const code = outputText.replace(/(['"])\.\.\/block\/save-csv\1/, JSON.stringify(csv.href));
const { BalanceSources } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const address = 'destination';
const txid = 'ab'.repeat(32);
const status = { confirmed: true, block_height: 9, block_hash: '23'.repeat(32) };
const point = (vout, value, state = status) => ({ txid, vout, value, status: state });

test('a negative mempool change can reconcile with remaining confirmed and pending UTXOs', () => {
  const view = new BalanceSources(300, -40);
  view.receive([point(0, 200), point(1, 60, { confirmed: false })]);
  assert.deepEqual([view.confirmed, view.pending, view.confirmedCount], [200, 60, 1]);
  assert.equal(view.delta, 0);
  assert.equal(view.share(60, 1), 6000 / 260);
  view.byCount = true;
  assert.equal(view.share(60, 1), 50);
  for (const args of [[0, -1], [1.5, 2], [Number.MAX_SAFE_INTEGER, 1]]) {
    assert.equal(new BalanceSources(...args).expected, undefined);
  }
});

test('bands have inclusive lower bounds and an outpoint link can escape a filter onto page two', () => {
  const view = new BalanceSources(0, 0);
  const values = [0, 99, 100, 999, 1000, 9999, 10000, 99999, 100000];
  view.receive(values.map((value, i) => point(i, value)));
  assert.deepEqual(view.bands.map(b => b.items.length), [2, 2, 2, 2, 1]);
  view.query = txid.slice(0, 8).toUpperCase() + ':8';
  view.choose(view.bands.at(-1).label);
  assert.equal(view.subtotal, 100000);
  view.pin(txid + ':0');
  assert.equal(view.query, '');
  assert.equal(view.selectedBand, undefined);
  assert.equal(view.chosen.value, 0);
  assert.equal(view.offset, 6);
  view.pin(txid + ':15');
  assert.equal(view.chosen, undefined);
  assert.equal(view.missing, txid + ':15');
});

test('unconfirmed outputs stay last by age and do not match a height query', () => {
  const view = new BalanceSources(20, 500);
  view.receive([
    point(0, 500, { confirmed: false }),
    point(1, 10, { ...status, block_height: 0 }),
    point(2, 10),
  ]);
  view.order = 'recent';
  view.choose();
  assert.deepEqual(view.selectedRows.map(item => item.vout), [2, 1, 0]);
  view.query = '#0';
  view.choose();
  assert.deepEqual(view.selectedRows.map(item => item.vout), [1]);
});

test('unknown origin, verified output and conflicting evidence stay distinct on recheck', () => {
  const row = point(0, 50);
  const view = new BalanceSources(50, 0);
  view.receive([row]);
  const output = { scriptpubkey_address: address, value: 50 };
  const source = { txid: txid.toUpperCase(), status, vout: [output] };
  view.check([source], address);
  assert.equal(view.verified.get(row), source);
  for (const changed of [
    { vout: [] }, { vout: [{ ...output, value: 49 }] },
    { vout: [{ ...output, scriptpubkey_address: 'other' }] },
    { status: { confirmed: false } }, { status: { ...status, block_hash: '45'.repeat(32) } },
  ]) {
    view.check([{ ...source, ...changed }], address);
    assert.equal(view.verified.size, 0);
    assert.ok(view.conflicts.has(row));
  }
  view.check([], address);
  assert.equal(view.conflicts.size + view.verified.size, 0);
});

test('empty, unavailable and invalid UTXO snapshots must not be interchangeable', () => {
  const empty = new BalanceSources(0, 0);
  empty.receive([]);
  assert.deepEqual(empty.rows, []);
  const unavailable = new BalanceSources(0, 0);
  unavailable.receive(null);
  assert.equal(unavailable.rows, undefined);
  assert.equal(unavailable.invalid, false);
  for (const bad of [
    { ...point(0, 1), txid: txid.toUpperCase() }, point(0xffffffff, 2), point(1.5, 3),
    point(1, -1), point(1, Number.MAX_SAFE_INTEGER), point(1, 2, { confirmed: true }),
    point(1, 2, { ...status, block_hash: 'xyz' }),
  ]) {
    const view = new BalanceSources(0, 0);
    view.receive([point(0, 1), bad]);
    assert.equal(view.invalid, true);
    assert.equal(view.rows, undefined);
    assert.equal(view.readAt, undefined);
    assert.equal(view.selectedRows.length, 0);
  }
});
