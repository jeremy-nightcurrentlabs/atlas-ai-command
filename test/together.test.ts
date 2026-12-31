// Several models on one graphics card: chosen ones stay loaded, work at the same time, make way when they must, and come back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Governor } from '../src/core/governor.ts';
import { BuiltinTextBrain } from '../src/core/brains/adapters.ts';
import type { Brain } from '../src/core/brains/types.ts';
import { FakeGpu, finished, makeRig, PretendSupervisor, sleep, textCfg, tmpDir, until, type Rig } from './helpers.ts';

function setup(totalMb = 8000, opts = {}) {
  const gpu = new FakeGpu(totalMb), sup = new PretendSupervisor(gpu), brains = new Map<string, Brain>(), clock = { ms: Date.now() };
  const add = (id: string, vram: number) => brains.set(id, new BuiltinTextBrain({ id, name: id, kind: 'builtin-text', config: { engineCmd: ['x', '--vram', String(vram)], vramEstimateMb: vram } }));
  const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' }, brain: id => brains.get(id), now: () => clock.ms, opts: { settleMs: 5, idleUnloadMs: 60_000, marginMb: 300, ...opts } });
  let n = 0;
  const ask = (brainId: string) => gov.acquire({ id: 't' + (++n), brainId, userId: 'u', priority: 5 });
  const tick = () => (gov as any).tick() as Promise<void>, idle = () => gov.snapshot().loaded.filter(l => l.state === 'idle').map(l => l.brainId).toSorted().join();
  return { gpu, sup, add, gov, ask, tick, idle, clock };
}

test('chosen models are loaded without a request, stay, and all work at the same time', async () => {
  const s = setup(); for (const id of ['a', 'b', 'c']) s.add(id, 2000);
  s.gov.keep(['a', 'b', 'c']);
  await until(() => s.idle() === 'a,b,c');
  s.clock.ms += 3_600_000; await s.tick();
  assert.equal(s.idle(), 'a,b,c', 'an idle hour does not unload them');
  const all = await Promise.all(['a', 'b', 'c'].map(s.ask));
  assert.equal(s.gov.snapshot().loaded.filter(l => l.state === 'busy').length, 3);
  for (const g of all) g.release();
  assert.deepEqual(s.sup.started, ['a', 'b', 'c'], 'each was started once');
  s.gov.keep(['a']); s.clock.ms += 61_000; await s.tick();
  assert.equal(s.idle(), 'a', 'the others are ordinary models again');
});

test('a chosen model makes way for a request that needs the room, last of all, and comes back', async () => {
  const s = setup(); s.add('kept', 3000); s.add('small', 2000); s.add('middle', 3000); s.add('big', 7000);
  s.gov.keep(['kept']); await until(() => s.idle() === 'kept');
  s.clock.ms += 1000; (await s.ask('small')).release();
  s.clock.ms += 1000; (await s.ask('middle')).release();
  assert.equal(s.idle(), 'kept,middle', 'the model nobody chose went first, though it was used later');
  (await s.ask('big')).release();
  await sleep(30); await s.tick(); assert.equal(s.idle(), 'big', 'it does not push the other out');
  assert.match(s.gov.keptReason('kept')!, /busy with another model/);
  s.clock.ms += 61_000; await s.tick();
  await until(() => s.idle() === 'kept');
  assert.ok(s.gpu.peakUsedMb <= 8000);
});

test('it also comes back where idle models are never unloaded', async () => {
  const s = setup(8000, { idleUnloadMs: 0 }); s.add('kept', 3000); s.add('big', 7000);
  s.gov.keep(['kept']); await until(() => s.idle() === 'kept');
  (await s.ask('big')).release();
  s.clock.ms += 60_000; await s.tick(); assert.equal(s.idle(), 'big');
  s.clock.ms += 5 * 60_000; await s.tick(); await until(() => s.idle() === 'kept');
});

test('other programs keep their room, a pause unloads all, and one that cannot start is not tried over and over', async () => {
  const s = setup(); s.add('a', 5000); s.gpu.externalMb = 4000;
  s.gov.keep(['a']); await sleep(30);
  assert.deepEqual(s.sup.started, []); assert.match(s.gov.keptReason('a')!, /another program is using the graphics card/);
  s.gpu.externalMb = 0; await s.tick(); await until(() => s.idle() === 'a');
  s.gov.setOpen(false); await s.gov.stopAllEngines('pause'); await s.tick(); await sleep(20);
  assert.equal(s.gov.loadedCount(), 0);
  s.sup.failNext = true; s.gov.setOpen(true); await until(() => !!s.gov.keptReason('a'));
  assert.match(s.gov.keptReason('a')!, /pretend load failure/);
  await s.tick(); await sleep(20); assert.equal(s.gov.loadedCount(), 0);
  s.clock.ms += 11 * 60_000; await s.tick(); await until(() => s.idle() === 'a');
  s.sup.live.get('a').crash(); await s.tick(); await sleep(20);
  assert.equal(s.gov.loadedCount(), 0, 'nor one that stopped by itself');
  (await s.ask('a')).release(); assert.equal(s.gov.keptReason('a'), null, 'a request still starts it');
});

test('where memory is not measured, only chosen models that fit by a wide margin stand side by side', async () => {
  const s = setup(10_000), measure = s.gpu.measure.bind(s.gpu); s.gpu.measure = async (...a) => ({ ...await measure(...a), kind: 'apple' as const, exact: false });
  s.add('a', 2500); s.add('b', 2500); s.add('c', 2500);
  s.gov.keep(['a', 'b', 'c']); await until(() => s.idle() === 'a,b'); await s.tick(); await sleep(20);
  assert.equal(s.idle(), 'a,b', '60 percent of 10,000 MB is room for two');
  s.gov.keep([]); (await s.ask('c')).release();
  assert.equal(s.idle(), 'c', 'and without the choice it is one at a time, as before');
});

const call = async (rig: Rig, method: string, url: string, body?: unknown) => {
  const r = await fetch(rig.core.url + url, { method, headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};

test('the whole way: three models are chosen, answer three people at once, and are there after a restart', async () => {
  const dir = tmpDir('together'), rig = await makeRig({ dir, delay: 40, words: 30 });
  let again: Rig | null = null;
  try {
    const ids = [rig.text2, ...['Two', 'Three'].map(name => rig.core.brains.add({ name, kind: 'builtin-text', config: textCfg(2000, ['--delay', '40', '--words', '30']) }).row.id)];
    const no = await call(rig, 'POST', '/api/together', { ids: [...ids, rig.text] });
    assert.equal(no.status, 409); assert.match(no.body.error, /need about 9\.8 GB together, and 7\.\d GB can be used/);
    assert.equal((await call(rig, 'POST', '/api/together', { ids: ['nothing'] })).status, 400);
    const tried = await call(rig, 'GET', `/api/together?ids=${ids.join()}`);
    assert.equal(tried.body.needMb, 5000); assert.equal(tried.body.fits, true); assert.deepEqual(tried.body.chosen, [], 'trying changes nothing');
    assert.equal((await call(rig, 'POST', '/api/together', { ids })).status, 200);
    const ready = (r: Rig) => () => r.core.governor.snapshot().loaded.filter(l => l.state === 'idle' && l.kept).length === 3;
    await until(ready(rig));
    const jobs = await Promise.all(ids.map(brainId => call(rig, 'POST', '/api/chat', { brainId, messages: [{ role: 'user', content: 'hello' }] })));
    await until(() => rig.core.jobs.runningJobs().length === 3, 8000, 'three answers at the same time');
    for (const j of jobs) assert.equal((await finished(rig.core, j.body.jobId ?? j.body.id)).result, 'ok');
    assert.equal(rig.sup.started.length, 3);
    await rig.close(); again = await makeRig({ dir }); await until(ready(again));
    await call(again, 'POST', `/api/brains/${ids[1]}/unload`, {}); await sleep(100);
    const left = (await call(again, 'GET', '/api/together')).body;
    assert.deepEqual(left.chosen, [ids[0], ids[2]], 'unloaded by hand: it does not come back by itself'); assert.equal(left.models.find((m: any) => m.id === ids[1]).state, null);
    await call(again, 'DELETE', `/api/brains/${ids[2]}`); assert.deepEqual((await call(again, 'GET', '/api/together')).body.chosen, [ids[0]]);
  } finally { await (again ?? rig).close(); }
});

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
function model(sizeMb: number) {
  const all = { context_length: 262_144, block_count: 32, embedding_length: 4096, 'attention.head_count': 32, 'attention.head_count_kv': 4, 'attention.key_length': 128, 'attention.value_length': 128 };
  const meta = [Buffer.concat([str('general.architecture'), u32(8), str('m')]), ...Object.entries(all).map(([k, v]) => Buffer.concat([str('m.' + k), u32(4), u32(v)]))];
  const file = path.join(tmpDir('together-model'), 'm.gguf'); fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(meta.length), ...meta])); fs.truncateSync(file, sizeMb * 1048576);
  return file;
}

for (const [card, sizes] of [[16_376, [3500, 3500, 3500]], [97_887, [20_000, 20_000, 8000, 5000]]] as const) test(`the room of a card with ${card} MB is divided, and given back afterwards`, async () => {
  const rig = await makeRig({ totalMb: card });
  try {
    rig.core.governor.setOpen(false);           // only the sums: these files hold no real model
    const ids = sizes.map((mb, i) => rig.core.brains.add({ name: `M${i}`, kind: 'builtin-text', config: { modelPath: model(mb) } }).row.id);
    const minds = () => ids.map(id => rig.core.brains.get(id)!.row.config.ctx), need = () => ids.reduce((n, id) => n + rig.core.brains.get(id)!.needMb(), 0), alone = minds();
    if (card < 20_000) assert.ok(need() > card, 'as they were, each for itself, they did not fit together');
    const r = await call(rig, 'POST', '/api/together', { ids }); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(need() <= card - 2900, `${need()} MB leaves room for other programs`);
    assert.ok(minds().every(n => n >= 8192)); assert.equal(r.body.needMb, r.body.models.filter((m: any) => ids.includes(m.id)).reduce((n: number, m: any) => n + m.needMb, 0));
    assert.deepEqual(r.body.models.filter((m: any) => ids.includes(m.id)).map((m: any) => m.ctx), minds(), 'what the window shows is what they get');
    const same = minds(); rig.core.parts.tuning.fit(rig.core.brains.get(ids[0])!); assert.deepEqual(minds(), same, 'the same answer the next time');
    await call(rig, 'POST', '/api/together', { ids: [] }); assert.deepEqual(minds(), alone);
  } finally { await rig.close(); }
});

const vram = (b: Brain, mb: number) => { b.row.config = { ...b.row.config, engineCmd: ['x', '--vram', String(mb)], vramEstimateMb: mb }; };

test('a model that is made smaller lets the others in, also when that happens while it loads', async () => {
  for (const early of [false, true]) {
    const s = setup(16_000), known = new Map<string, number>(); for (const [id, mb] of [['a', 13_000], ['b', 4000], ['c', 4000]] as const) s.add(id, mb);
    Object.assign((s.gov as any).d, { remembered: (id: string) => known.get(id), remember: (id: string, mb: number) => known.set(id, mb) }); s.sup.loadMs = 40;
    s.gov.keep(['a']); await until(() => s.gov.snapshotLease('a') === (early ? 'loading' : 'idle'));
    await s.tick(); vram((s.gov as any).d.brain('a'), 5000); void s.gov.renew('a'); s.gov.keep(['a', 'b', 'c']);
    await until(async () => { await s.tick(); return s.idle() === 'a,b,c'; }, 4000, `all three, early: ${early}`);
    assert.equal(s.gpu.used(), 13_000);
  }
});

test('memory that another program gives back while a model loads is not held back twice', async () => {
  const s = setup(16_000); for (const id of ['a', 'b', 'c']) s.add(id, 4500);
  s.sup.loadMs = 40; s.gpu.externalMb = 6000; s.gov.keep(['a', 'b', 'c']);
  await until(() => s.gov.snapshotLease('a') === 'loading'); s.gpu.externalMb = 0;
  await until(async () => { await s.tick(); return s.idle() === 'a,b,c'; }, 4000);
});

test('a request does not wait for a model that is only being made ready', async () => {
  const s = setup(8000); s.add('kept', 6000); s.add('asked', 5000); s.sup.loadMs = 300;
  s.gov.keep(['kept']); await until(() => s.gov.snapshotLease('kept') === 'loading');
  assert.equal(s.gov.snapshot().loaded[0].quietFrom, 8000, 'a loan of the card may count on this');
  const g = await s.ask('asked'); assert.deepEqual(s.sup.started, ['asked'], 'the other load was given up'); g.release();
  s.clock.ms += 61_000; await s.tick(); await until(() => s.gov.snapshotLease('kept') === 'loading');
  (await s.ask('kept')).release(); assert.deepEqual(s.sup.started, ['asked', 'kept'], 'a request for the model itself takes over its load');
});

test('a chosen model that cannot fit does not push others out for nothing', async () => {
  const s = setup(8000, { idleUnloadMs: 0 }); s.add('huge', 9000); s.add('x', 2000);
  (await s.ask('x')).release(); s.gov.keep(['huge']); await until(() => !!s.gov.keptReason('huge'));
  s.clock.ms += 6 * 60_000; await s.tick(); await sleep(20); assert.equal(s.idle(), 'x');
});

test('a small computer with built-in graphics: what is divided is also accepted', async () => {
  const rig = await makeRig({ totalMb: 8044 }), measure = rig.gpu.measure.bind(rig.gpu);
  try {
    rig.gpu.measure = async (...a) => ({ ...await measure(...a), kind: 'intel' as const, builtIn: true, exact: false }); await rig.core.governor.measure(); rig.core.governor.setOpen(false);
    const ids = [0, 1].map(i => rig.core.brains.add({ name: `S${i}`, kind: 'builtin-text', config: { modelPath: model(1000) } }).row.id);
    const r = await call(rig, 'POST', '/api/together', { ids }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(r.body.needMb <= 8044 * 0.6);
  } finally { await rig.close(); }
});

test('a request that other programs leave no room for neither stops the chosen models nor makes them load without end', async () => {
  const s = setup(16_000); s.add('a', 2000); s.add('b', 2000); s.add('big', 12_000); s.gpu.externalMb = 6000;
  let big = false; const p = s.ask('big').then(g => { big = true; return g; }); await sleep(20);
  s.gov.keep(['a', 'b']);
  await until(async () => { await s.tick(); return s.idle() === 'a,b'; }, 4000, 'both loaded while the big one waits');
  for (let i = 0; i < 20; i++) { s.clock.ms += 2000; await s.tick(); await sleep(8); }
  (await s.ask('a')).release(); await sleep(20);
  assert.deepEqual(s.sup.started, ['a', 'b'], 'each was started once'); assert.equal(big, false);
  s.gpu.externalMb = 0; await s.tick(); (await p).release();
  assert.equal(s.idle(), 'a,big', 'with room it gets its turn, and only the one used longest ago had to go');
});

test('a chosen model whose engine keeps stopping is left alone, and a request for it hears why', async () => {
  const s = setup(); s.add('a', 2000); s.sup.loadMs = 1;
  const start = s.sup.start.bind(s.sup); s.sup.start = async (...x) => { const e = await start(...x); (e as any).crash(); return e; };
  s.gov.keep(['a']); await until(() => !!s.gov.keptReason('a'));
  for (let i = 0; i < 10; i++) { await s.tick(); await sleep(5); }
  assert.equal(s.sup.started.length, 1);
  await assert.rejects(s.ask('a'), /its engine stopped several times right after starting/);
  assert.equal(s.sup.started.length, 4);
});
