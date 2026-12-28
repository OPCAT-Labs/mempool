import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { firstValueFrom, Subject } from 'rxjs';
import ts from 'typescript';

// Emit decorators and constructor parameter properties with the app's own compiler.
const source = new URL('../src/app/services/mining.service.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { experimentalDecorators: true, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const code = outputText.replace(/from '([^']+)'/g, (_, id) => {
  const path = id === '@app/shared/hashrate-share' ? new URL('../shared/hashrate-share.ts', source).href : import.meta.resolve(id);
  return 'from ' + JSON.stringify(path);
});
const { MiningService } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const pool = (blockCount, name = 'AntPool') => ({blockCount, name, slug: name.toLowerCase(), emptyBlocks: 0});
const response = (body, total = '453706') => ({body, headers: {get: () => total}});
const sample = (count, name) => response({blockCount: count, pools: [pool(count, name)], lastEstimatedHashrate1w: 124e18});

function setup() {
  const state = {latestBlockHeight: 453706, networkChanged$: new Subject()};
  const reads = [];
  const api = {listPools$(interval) {
    const reply = new Subject();
    reads.push({interval, reply});
    return reply;
  }};
  const service = new MiningService(state, api, {});
  return {state, service, reads, read: () => firstValueFrom(service.getMiningStats('1w'))};
}

test('mining cache reuses an interval only while the same tip is current', async () => {
  const {state, reads, read} = setup();
  const first = read();
  reads[0].reply.next(sample(10063));
  const stats = await first;
  assert.equal(stats.pools[0].share, 100);
  assert.equal(stats.pools[0].lastEstimatedHashrate1w, 124);
  assert.equal(stats.miningUnits.hashrateUnit, 'EH/s');
  assert.equal(await read(), stats);
  assert.equal(reads.length, 1);
  state.latestBlockHeight++;
  const pending = read();
  state.latestBlockHeight++;
  const fresh = read();
  reads[2].reply.next(sample(10065));
  reads[1].reply.next(sample(10064));
  await pending;
  assert.equal((await fresh).blockCount, 10065);
  assert.equal((await read()).blockCount, 10065);
  assert.equal(reads.length, 3);
});

test('old network responses cannot leak into the next ranking or pool directory', async () => {
  const {state, service, reads, read} = setup();
  const leaked = [];
  service.getMiningStats('1w').subscribe(value => leaked.push(value));
  service.getPools().subscribe(value => leaked.push(value));
  state.networkChanged$.next('testnet');
  const fresh = read();
  const directory = firstValueFrom(service.getPools());
  reads[2].reply.next(sample(2103, 'Unknown'));
  reads[3].reply.next(response([pool(2103, 'Unknown')]));
  reads[0].reply.next(sample(10063));
  reads[1].reply.next(response([pool(10063)]));
  assert.deepEqual(leaked, []);
  assert.equal((await fresh).pools[0].name, 'Unknown');
  assert.equal((await directory)[0].name, 'Unknown');
  assert.equal((await read()).blockCount, 2103);
  assert.equal((await firstValueFrom(service.getPools()))[0].name, 'Unknown');
  assert.equal(reads.length, 4);
});

test('missing estimates, header and zero block totals do not produce non-finite display values', async () => {
  const {reads, read, state} = setup();
  const pending = read();
  reads[0].reply.next(response({blockCount: 0, pools: [pool(0)]}, null));
  const stats = await pending;
  assert.equal(stats.totalBlockCount, state.latestBlockHeight);
  assert.equal(stats.totalEmptyBlockRatio, '—');
  assert.equal(stats.pools[0].emptyBlockRatio, '—');
  assert.equal(stats.pools[0].share, 0);
  assert.equal(stats.pools[0].lastEstimatedHashrate1w, null);
  assert.equal(stats.lastEstimatedHashrate, null);
});

test('reject malformed pool counts without caching them, then allow a retry', async () => {
  const {reads, read} = setup();
  const failed = read();
  reads[0].reply.next(response({blockCount: 1, pools: [pool(-1)]}));
  await assert.rejects(failed, /Invalid mining statistics/);
  const retry = read();
  reads[1].reply.next(sample(1));
  assert.equal((await retry).blockCount, 1);
});
