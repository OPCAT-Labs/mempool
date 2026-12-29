import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Subject } from 'rxjs';
import ts from 'typescript';

const source = new URL('../src/app/services/cache.service.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { experimentalDecorators: true, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const code = outputText.replace(/from '([^']+)'/g, (_, id) => {
  const path = id === '@app/shared/block-feed' ? new URL('../shared/block-feed.ts', source).href : import.meta.resolve(id);
  return 'from ' + JSON.stringify(path);
});
const { CacheService } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const hash = height => (height + 1).toString(16).padStart(64, '0');
const row = height => ({ height, id: hash(height), previousblockhash: hash(height - 1), timestamp: 1700090000, size: 182 });
function setup() {
  const state = {blocks$: new Subject(), chainTip$: new Subject(), networkChanged$: new Subject()};
  const calls = [], received = [];
  const api = {getBlocks$(start) {
    const response = new Subject();
    calls.push({start, response});
    return response;
  }};
  const service = new CacheService(state, api);
  service.loadedBlocks$.subscribe(block => received.push(block));
  return {service, state, calls, received};
}

test('a previous network cannot resolve or clear a pending request at the same height', async () => {
  const {service, state, calls, received} = setup();
  const first = service.loadBlock(10);
  state.networkChanged$.next('testnet');
  const second = service.loadBlock(10);
  calls[0].response.next([row(10)]);
  await first;
  assert.deepEqual(received, []);
  assert.equal(service.getCachedBlock(10), undefined);
  await service.loadBlock(10);
  assert.equal(calls.length, 2);
  const current = {...row(10), id: hash(99)};
  calls[1].response.next([current]);
  await second;
  assert.deepEqual(received, [current]);
  assert.equal(service.getCachedBlock(10).id, current.id);
});

test('invalid and off-target chunks cannot populate the cache and retry remains available', async () => {
  const {service, calls, received} = setup();
  for (const bad of [[{...row(10),size:-1}], [row(10), row(8)], [row(11), row(10)], [null], [], {}]) {
    const pending = service.loadBlock(10);
    calls.at(-1).response.next(bad);
    await pending;
    assert.deepEqual(received, []);
    assert.equal(service.getCachedBlock(10), undefined);
  }
  const pending = service.loadBlock(10);
  calls.at(-1).response.next([{...row(10), id: hash(10).toUpperCase()}]);
  await pending;
  assert.deepEqual(received, [row(10)]);
  assert.equal(calls.length, 7);
});

test('a pending HTTP batch cannot replace an already received live block', async () => {
  const {service, calls, state, received} = setup();
  const pending = service.loadBlock(10);
  const current = {...row(10), id: hash(100)};
  state.blocks$.next([current]);
  calls[0].response.next([row(10), row(9)]);
  await pending;
  assert.equal(service.getCachedBlock(10).id, current.id);
  assert.deepEqual(received, [row(9)]);
});

test('live replacements can be reversed without leaving the former ID in the hash cache', () => {
  const {service, state} = setup();
  state.blocks$.next([row(10)]);
  state.blocks$.next([{...row(10),id:hash(99)}]);
  assert.equal(service.getCachedBlock(10).id, hash(99));
  state.blocks$.next([row(10)]);
  assert.equal(service.getCachedBlock(10).id, hash(10));
  assert.deepEqual(Object.keys(service.blockHashCache), [hash(10)]);
});

test('coalesced misses do not enqueue phantom heights and eviction retains only the recent range', async () => {
  const {service, state, calls} = setup();
  const pending = service.loadBlock(18);
  await service.loadBlock(17);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].start, 20);
  calls[0].response.next([]);
  await pending;
  assert.deepEqual([...service.blockPriorities], []);
  state.chainTip$.next(600);
  state.blocks$.next(Array.from({length: 601}, (_, idx) => row(600 - idx)));
  assert.equal(Object.keys(service.blockCache).length, 550);
  assert.equal(service.blockPriorities.size, 550);
  for (let h = 551; h <= 600; h++) { assert.equal(service.getCachedBlock(h).height, h); }
});

test('revisiting a block many times retains a single eviction entry for that height', async () => {
  const {service, state, calls} = setup();
  state.blocks$.next([row(20), row(19)]);
  for (let i=0; i<1024; i++) { await service.loadBlock(20); }
  assert.deepEqual([...service.blockPriorities], [19, 20]);
  assert.equal(calls.length, 0);
  state.networkChanged$.next('testnet');
  assert.equal(service.getCachedBlock(20), undefined);
  assert.deepEqual([...service.blockPriorities], []);
});
