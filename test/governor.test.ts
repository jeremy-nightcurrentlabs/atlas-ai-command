// The Governor's decisions, tested with a pretend card and pretend engines (no graphics card needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Governor, type Grant } from '../src/core/governor.ts';
import { BuiltinTextBrain, OllamaBrain } from '../src/core/brains/adapters.ts';
import type { Brain } from '../src/core/brains/types.ts';
import { FakeGpu, PretendSupervisor, sleep } from './helpers.ts';

function setup(totalMb = 8000, opts = {}) {
  const gpu = new FakeGpu(totalMb);
  const sup = new PretendSupervisor(gpu);
  const brains = new Map<string, Brain>();
  const add = (id: string, vram: number) => brains.set(id, new BuiltinTextBrain({ id, name: id, kind: 'builtin-text', config: { engineCmd: ['x', '--vram', String(vram)], vramEstimateMb: vram } }));
  const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' }, brain: id => brains.get(id), opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300, ...opts } });
  let n = 0;
  const ask = (brainId: string, userId = 'u', priority = 5, front = false) => gov.acquire({ id: 't' + (++n), brainId, userId, priority, front });
  return { gpu, sup, brains, add, gov, ask };
}

test('a model is loaded on demand and the second job on it waits its turn', async () => {
  const s = setup(); s.add('a', 5000);
  const g1 = await s.ask('a');
  assert.equal(s.gpu.used(), 5000);
  let got2 = false;
  const p2 = s.ask('a').then(g => { got2 = true; return g; });
  await sleep(30);
  assert.equal(got2, false, 'second job must wait while the first runs');
  assert.match(s.gov.snapshot().queue[0].reason, /answering someone else/);
  g1.release();
  (await p2).release();
  assert.deepEqual(s.sup.started, ['a'], 'the model is loaded once, not twice');
});

test('two models that do not fit together take turns and never overcommit', async () => {
  const s = setup(8000); s.add('text', 5000); s.add('pic', 6000);
  const g1 = await s.ask('text');
  let gotPic = false;
  const pPic = s.ask('pic').then(g => { gotPic = true; return g; });
  await sleep(40);
  assert.equal(gotPic, false);
  assert.match(s.gov.snapshot().queue[0].reason, /busy with another model/);
  g1.release();
  const g2 = await pPic;
  assert.equal(s.gpu.used(), 6000, 'the text model was unloaded before the picture model loaded');
  g2.release();
  (await s.ask('text')).release();
  assert.ok(s.gpu.peakUsedMb <= 8000, `peak ${s.gpu.peakUsedMb} MB stayed within the card`);
  assert.deepEqual(s.sup.started, ['text', 'pic', 'text']);
});

test('a waiting job that needs the card is not starved by later jobs on the loaded model', async () => {
  const s = setup(8000); s.add('text', 5000); s.add('pic', 6000);
  const order: string[] = [];
  const g1 = await s.ask('text', 'ann');
  const pPic = s.ask('pic', 'bob').then(g => { order.push('pic'); return g; });
  await sleep(20);
  const pText2 = s.ask('text', 'cat').then(g => { order.push('text2'); return g; });
  await sleep(20);
  g1.release();
  (await pPic).release();
  (await pText2).release();
  assert.deepEqual(order, ['pic', 'text2']);
});

test('small models that fit together stay loaded together', async () => {
  const s = setup(8000); s.add('a', 2000); s.add('b', 2500);
  (await s.ask('a')).release();
  (await s.ask('b')).release();
  assert.equal(s.gov.snapshot().loaded.length, 2);
  (await s.ask('a')).release();
  assert.deepEqual(s.sup.started, ['a', 'b'], 'neither was reloaded');
});

test('a model larger than the card is refused with a plain reason and does not hold up others', async () => {
  const s = setup(8000); s.add('huge', 12000); s.add('small', 1000);
  await assert.rejects(s.ask('huge'), /needs about 12,000 MB of graphics memory and the card has 8,000 MB/);
  (await s.ask('small')).release();
  assert.deepEqual(s.sup.started, ['small']);
});

test('without a card, a model bigger than all the memory of the computer is refused with the reason, and a small one runs', async () => {
  const s = setup(8000), measure = s.gpu.measure.bind(s.gpu); s.gpu.measure = async (...a) => ({ ...await measure(...a), kind: 'system' as const, exact: false });
  s.add('big', 20000); s.add('small', 1000);
  await assert.rejects(s.ask('big'), /needs about 20,000 MB of memory\. No graphics card was found, and this computer has 8,000 MB/);
  (await s.ask('small')).release();
});

test('memory taken by other programs is respected: the job waits, then runs when it is free', async () => {
  const s = setup(8000); s.add('a', 5000);
  s.gpu.externalMb = 6000;                    // a game, or another model server
  let got = false;
  const p = s.ask('a').then(g => { got = true; return g; });
  await sleep(40);
  assert.equal(got, false);
  assert.match(s.gov.snapshot().queue[0].reason, /does not fit right now/);
  assert.deepEqual(s.sup.started, [], 'nothing was loaded "to see what happens"');
  s.gpu.externalMb = 500;
  s.gov.pump();
  (await p).release();
});

test('higher priority goes ahead of waiting lower priority', async () => {
  const s = setup(); s.add('a', 1000);
  const order: string[] = [];
  const g = await s.ask('a', 'guest', 1);
  const ps = ['l1', 'l2', 'l3'].map(n => s.ask('a', 'guest', 1).then(x => { order.push(n); x.release(); }));
  await sleep(10);
  const pOwner = s.ask('a', 'owner', 9).then(x => { order.push('owner'); x.release(); });
  g.release();
  await Promise.all([...ps, pOwner]);
  assert.equal(order[0], 'owner');
});

test('people of equal priority are served in turn', async () => {
  const s = setup(); s.add('a', 1000);
  const order: string[] = [];
  const g = await s.ask('a', 'zed');
  const ps: Promise<void>[] = [];
  for (let i = 0; i < 3; i++) ps.push(s.ask('a', 'ann').then(async x => { order.push('ann'); await sleep(2); x.release(); }));
  for (let i = 0; i < 3; i++) ps.push(s.ask('a', 'bob').then(async x => { order.push('bob'); await sleep(2); x.release(); }));
  g.release();
  await Promise.all(ps);
  assert.deepEqual(order, ['ann', 'bob', 'ann', 'bob', 'ann', 'bob']);
});

test('nothing starts while the owner has the machine; resumed work goes first', async () => {
  const s = setup(); s.add('a', 1000);
  s.gov.setOpen(false);
  const order: string[] = [];
  const p1 = s.ask('a', 'ann').then(x => { order.push('queued'); x.release(); });
  const p2 = s.ask('a', 'bob', 5, true).then(x => { order.push('resumed'); x.release(); });
  await sleep(30);
  assert.deepEqual(order, []);
  assert.match(s.gov.snapshot().queue[0].reason, /until the owner presses Open/);
  s.gov.setOpen(true);
  await Promise.all([p1, p2]);
  assert.deepEqual(order, ['resumed', 'queued']);
});

test('an engine that dies is noticed and its memory is counted free', async () => {
  const s = setup(); s.add('a', 5000);
  const g = await s.ask('a');
  let exited: any[] = [];
  s.gov.on('engine-exit', (id, expected) => exited.push([id, expected]));
  s.sup.live.get('a').crash();
  assert.deepEqual(exited, [['a', false]]);
  assert.equal(s.gov.snapshot().loaded.length, 0);
  assert.equal(s.gpu.used(), 0);
  g.release();
  (await s.ask('a')).release();
  assert.deepEqual(s.sup.started, ['a', 'a']);
});

test('a model that fails to load fails that job and leaves the queue working', async () => {
  const s = setup(); s.add('a', 1000);
  s.sup.failNext = true;
  await assert.rejects(s.ask('a'), /Could not load a: pretend load failure/);
  (await s.ask('a')).release();
});

test('idle models are unloaded after the set time', async () => {
  const s = setup(8000, { idleUnloadMs: 40 }); s.add('a', 1000);
  (await s.ask('a')).release();
  assert.equal(s.gov.snapshot().loaded.length, 1);
  await sleep(60);
  await (s.gov as any).tick();
  assert.equal(s.gov.snapshot().loaded.length, 0);
  assert.equal(s.gpu.used(), 0);
});

test('stopping all engines frees the card, including a model that is still loading', async () => {
  const s = setup(); s.add('a', 3000); s.add('b', 2000);
  s.sup.loadMs = 60;
  (async () => { try { (await s.ask('a')).release(); } catch { /* cancelled by the stop */ } })();
  await sleep(20);
  s.gov.setOpen(false);
  await s.gov.stopAllEngines('test');
  await sleep(80);
  assert.equal(s.gpu.used(), 0);
  assert.equal(s.gov.snapshot().loaded.length, 0);
});

test('a server Atlas does not own: room is made for it, and it is never loaded or stopped by Atlas', async () => {
  const s = setup(8000); s.add('ours', 5000);
  s.brains.set('ext', new OllamaBrain({ id: 'ext', name: 'ext', kind: 'ollama', config: { url: 'http://127.0.0.1:1', model: 'm', vramEstimateMb: 6000 } }));
  (await s.ask('ours')).release();
  assert.equal(s.gpu.used(), 5000);
  const g: Grant = await s.ask('ext');
  assert.equal(s.gpu.used(), 0, 'our idle model was unloaded to make room');
  assert.equal(g.engineUrl, undefined);
  g.release();
  assert.deepEqual(s.sup.started, ['ours']);
});

test('an engine that takes its memory only while working still has its full need held back', async () => {
  const s = setup(8000); s.add('text', 5000);
  // A picture engine that shows 0 MB when loaded but needs 6000 MB while drawing.
  s.brains.set('lazy', new BuiltinTextBrain({ id: 'lazy', name: 'lazy', kind: 'builtin-text', config: { engineCmd: ['x', '--vram', '0'], vramEstimateMb: 6000 } }));
  (await s.ask('lazy')).release();
  assert.equal(s.gpu.used(), 0, 'loaded but idle: nothing measurable on the card');
  (await s.ask('text')).release();
  assert.deepEqual(s.gov.snapshot().loaded.map(l => l.brainId), ['text'], 'the idle engine was unloaded first, not left to collide later');
});

test('when another model server holds the memory, it is asked to unload only if the owner allowed it', async () => {
  for (const allowed of [false, true]) {
    const gpu = new FakeGpu(8000); gpu.externalMb = 6000;
    const sup = new PretendSupervisor(gpu);
    const brain = new BuiltinTextBrain({ id: 'a', name: 'a', kind: 'builtin-text', config: { engineCmd: ['x', '--vram', '5000'], vramEstimateMb: 5000 } });
    let asks = 0;
    const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' }, brain: () => brain, opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300 },
      askOthersToUnload: async () => { if (!allowed) return 0; asks++; gpu.externalMb = 500; return 1; } });
    let got = false;
    const p = gov.acquire({ id: 't', brainId: 'a', userId: 'u', priority: 5 }).then(g => { got = true; g.release(); });
    await sleep(60);
    assert.equal(got, allowed, allowed ? 'it was asked, memory came back, the job ran' : 'not allowed: the job waits and the other server is left alone');
    assert.equal(asks, allowed ? 1 : 0);
    if (!allowed) gov.cancel('t');
    await p.catch(() => {});
  }
});

test('remembered memory use never lowers a model below its estimate', async () => {
  const gpu = new FakeGpu(8000);
  const sup = new PretendSupervisor(gpu);
  const brains = new Map<string, Brain>();
  // Shows only 300 MB when loaded, but is known to need 6000 MB while working.
  brains.set('lazy', new BuiltinTextBrain({ id: 'lazy', name: 'lazy', kind: 'builtin-text', config: { engineCmd: ['x', '--vram', '300'], vramEstimateMb: 6000 } }));
  brains.set('text', new BuiltinTextBrain({ id: 'text', name: 'text', kind: 'builtin-text', config: { engineCmd: ['x', '--vram', '5000'], vramEstimateMb: 5000 } }));
  const memory = new Map<string, number>();
  const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' }, brain: id => brains.get(id), opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300 },
    remembered: id => memory.get(id), remember: (id, mb) => memory.set(id, mb) });
  (await gov.acquire({ id: 'a', brainId: 'lazy', userId: 'u', priority: 5 })).release();
  await gov.unload('lazy');                       // unloaded before it did any work: only 300 MB was ever seen
  (await gov.acquire({ id: 'b', brainId: 'text', userId: 'u', priority: 5 })).release();
  (await gov.acquire({ id: 'c', brainId: 'lazy', userId: 'u', priority: 5 })).release();
  assert.deepEqual(gov.snapshot().loaded.map(l => l.brainId), ['lazy'], 'the 5 GB model was unloaded first: the low reading was not believed');
});

test('where memory numbers are only approximate, one model at a time', async () => {
  const gpu = new FakeGpu(64000);
  const measure = gpu.measure.bind(gpu);
  gpu.measure = async () => ({ ...(await measure()), exact: false, kind: 'system' as const });
  const sup = new PretendSupervisor(gpu);
  const brains = new Map<string, Brain>();
  for (const id of ['a', 'b']) brains.set(id, new BuiltinTextBrain({ id, name: id, kind: 'builtin-text', config: { engineCmd: ['x', '--vram', '1000'], vramEstimateMb: 1000 } }));
  const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' }, brain: id => brains.get(id), opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300 } });
  (await gov.acquire({ id: '1', brainId: 'a', userId: 'u', priority: 5 })).release();
  (await gov.acquire({ id: '2', brainId: 'b', userId: 'u', priority: 5 })).release();
  assert.deepEqual(gov.snapshot().loaded.map(l => l.brainId), ['b']);
});

test('a big model that other programs leave no room for does not make a small one load and unload without end', async () => {
  const s = setup(8000); s.add('big', 6000); s.add('small', 2000);
  s.gpu.externalMb = 2500;
  let big = false;
  const pBig = s.ask('big', 'ann', 5, true).then(g => { big = true; return g; });
  (await s.ask('small', 'bob')).release();
  for (let i = 0; i < 20; i++) { s.gov.pump(); await sleep(5); }
  assert.equal(big, false);
  assert.deepEqual(s.sup.started, ['small'], 'loaded once, and left alone');
  assert.match(s.gov.snapshot().queue[0].reason, /another program is using the graphics card/);
  s.gpu.externalMb = 0;                       // the other program was closed
  s.gov.pump();
  (await pBig).release();
  assert.deepEqual(s.sup.started, ['small', 'big']);
});

test('making room in vain is not repeated, also when a model gave back less than it seemed to take', async () => {
  const s = setup(8000); s.add('big', 6000); s.add('small', 2000);
  s.gpu.externalMb = 1000;
  (await s.ask('small', 'bob')).release();
  s.gpu.externalMb = 2500; const measure = s.gpu.measure.bind(s.gpu);
  // While the small one is loaded the card shows 1,000 MB more than there will be.
  s.gpu.measure = async () => { const r = await measure(); return s.sup.live.has('small') ? { ...r, freeMb: r.freeMb + 1000 } : r; };
  const pBig = s.ask('big', 'ann', 5, true); pBig.catch(() => {});
  (await s.ask('small', 'bob')).release();
  for (let i = 0; i < 20; i++) { s.gov.pump(); await sleep(5); }
  assert.ok(s.sup.started.length <= 2, `loaded ${s.sup.started.length} times`);
  await s.gov.shutdown();
});

test('an engine that stops right after starting is tried three times, and then the job hears why', async () => {
  const s = setup(8000); s.add('a', 2000); s.add('b', 1000);
  const start = s.sup.start.bind(s.sup);
  s.sup.start = async (spec, signal) => { const p = await start(spec, signal); if (spec.label === 'a') (p as any).crash(); return p; };
  await assert.rejects(s.ask('a'), /Could not load a: its engine stopped several times right after starting/);
  assert.equal(s.sup.started.length, 3);
  (await s.ask('b')).release();
});

test('an engine that stopped once right after starting is started again, and the job runs', async () => {
  const s = setup(8000); s.add('a', 2000);
  const start = s.sup.start.bind(s.sup); let first = true;
  s.sup.start = async (spec, signal) => { const p = await start(spec, signal); if (first) { first = false; (p as any).crash(); } return p; };
  (await s.ask('a')).release();
  assert.equal(s.sup.started.length, 2);
});

test('a model that needs nearly the whole card and finds no room ends after a while and says so; a smaller one waits on', async () => {
  const s = setup(8000); s.add('large', 7400); s.add('middle', 5000);
  s.gpu.externalMb = 3500;
  let at = 1_000_000; (s.gov as any).d.now = () => at;
  let middle = false, why = '';
  s.ask('large', 'ann').catch(e => { why = e.message; }); s.ask('middle', 'bob').then(g => { middle = true; g.release(); }, () => {});
  await sleep(20); at += 9 * 60_000; s.gov.pump(); await sleep(20);
  assert.equal(why, '', 'the other program may still be closed');
  at += 2 * 60_000; s.gov.pump(); await sleep(20);
  assert.match(why, /needs about 7,400 MB of graphics memory and the card has 8,000 MB\. .*Choose a smaller model/);
  assert.equal(s.gov.snapshot().queue.length, 1);
  s.gpu.externalMb = 0; s.gov.pump(); await sleep(40);
  assert.equal(middle, true);
  await s.gov.shutdown();
});
