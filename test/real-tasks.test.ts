// CodeForge Benchmarks: matched attempts, hidden checks that stay hidden, stopping, going on, giving way, and what the numbers may say.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FakeGpu, ROOT, finished, makeRig, textCfg, until } from './helpers.ts';
import { canConfine } from '../src/core/confine.ts';
import { compare, scoreOf, signTest, type Attempt, type Setup } from '../src/core/bench/stats.ts';
import { TASKS } from '../src/core/bench/tasks/index.ts';
import { LIMITS, pace, planFor } from '../src/core/parts/real-tasks.ts';

pace.pollMs = 20; pace.restMs = 60;
const SOLUTIONS = path.join(ROOT, 'test', 'bench-solutions'), HIDDEN = /assert\.|check\(|benchmark-checks|PROJECT_FOLDER/;
const solution = (id: string) => { const dir = path.join(SOLUTIONS, id); return fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => fs.statSync(path.join(dir, f)).isFile()).map(f => [f.replace(/\\/g, '/'), fs.readFileSync(path.join(dir, f), 'utf8')]); };

/** A core with one coding model that is played by `solve`: which files it writes for a task. null: it only talks. */
async function bench(o: { dir?: string; solve?: (task: string, brain: string, seed: number) => [string, string][] | null; repair?: () => string } = {}) {
  delete process.env.NODE_TEST_CONTEXT;
  const rig = await makeRig({ dir: o.dir, delay: 5 }), { core } = rig, asked: { brain: string; req: any; task: string }[] = [], gate: { wait: Promise<void> | null } = { wait: null };
  core.store.setSetting('codeforge.benchmarks', true); core.store.setSetting('codeforge.runtime', true);
  if (!canConfine().can) { core.parts.terminal.rights = () => 'reduced'; core.parts.terminal.door.free = () => true; }
  const play = (b: any) => {
    b.chat = async (req: any, ctx: any) => {
      const all = req.messages.map((m: any) => m.content).join('\n'), task = TASKS.find(t => all.includes(t.ask.trim().slice(0, 120)))?.id ?? ''; asked.push({ brain: b.row.id, req: structuredClone(req), task });
      if (gate.wait) await Promise.race([gate.wait, new Promise((_, no) => ctx.signal.addEventListener('abort', () => no(new Error('aborted'))))]);
      ctx.onUsage?.(100, 10);
      if (/^Repair the editable files/.test(req.messages[0].content)) { ctx.onDelta(o.repair?.() ?? 'I do not know.'); return; }
      if (!req.tools?.length) { ctx.onDelta('NOTHING TO TEST'); return; }
      const did = req.messages.some((m: any) => m.role === 'tool'), files = did ? null : o.solve ? o.solve(task, b.row.id, req.seed) : solution(task);
      if (files?.length) ctx.onToolCalls(files.map(([p, content], i) => ({ id: `w${i}`, name: 'write_file', args: { path: p, content } }))); else ctx.onDelta('Done.');
    };
    return b;
  };
  let guest: any = null; Object.defineProperty(core.brains, 'guest', { get: () => guest, set: b => { guest = b && play(b); } });
  const id = core.brains.list().find(b => b.row.name === 'Coder')?.row.id ?? core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(3000), ctx: 32_768 } }).row.id; play(core.brains.get(id));
  const call = async (method: string, at = '', body?: unknown) => { const r = await fetch(`${core.url}/api/real-tasks${at}`, { method, headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const over = async (ms = 120_000) => { await until(async () => !(await call('GET')).body.now, ms, 'the end of the run'); const [r] = (await call('GET')).body.runs; return (await call('GET', `/${r.id}`)).body; };
  return { rig, core, id, asked, gate, call, over, folder: `${core.paths.root} benchmark`, kept: () => fs.readdirSync(path.join(core.paths.root, 'benchmarks')).map(f => fs.readFileSync(path.join(core.paths.root, 'benchmarks', f), 'utf8')) };
}

const made = (setup: Setup, solved: number, of: number, more: Partial<Attempt> = {}): Attempt[] => Array.from({ length: of }, (_, i) => ({ task: `t${i}`, category: i % 2 ? 'data' : 'build', round: 0, setup, solved: i < solved, first: false, end: 'done', passed: 0, of: 8, tokensIn: 100, tokensOut: 50, ms: 2000, steps: 3, ramMb: 1, cpu: 10, runtime: 'none', ...more }));

test('the sums: nothing is called better without enough tasks and enough difference', () => {
  assert.equal(signTest(0, 0), 1); assert.equal(signTest(5, 5), 1); assert.equal(signTest(6, 0), 2 / 64); assert.equal(signTest(0, 6), 2 / 64); assert.ok(Math.abs(signTest(8, 2) - 0.109375) < 1e-12);
  const v = (stock: number, it: number, of: number, n = 1, more = {}) => compare([...made('stock', stock, of), ...made('adapter', it, of, more)], 'adapter', 1, n).verdict;
  assert.equal(v(0, 19, 19), 'too-small'); assert.equal(v(10, 15, 24), 'unclear'); assert.equal(v(10, 16, 24), 'better'); assert.equal(v(16, 10, 24), 'worse'); assert.equal(v(10, 16, 24, 3), 'unclear', 'more comparisons, a higher bar'); assert.equal(v(10, 10, 24), 'unclear');
  const r = (runtime: Attempt['runtime']) => compare([...made('stock', 4, 24), ...made('runtime', 20, 24, { runtime })], 'runtime', 1, 1).verdict;
  assert.equal(r('none'), 'not-used'); assert.equal(r('declined'), 'not-used'); assert.equal(r('repaired'), 'better');
  // Three rounds: a task counts once, by what happened more often, and one that is not finished does not count.
  const rounds = [0, 1, 2].flatMap(round => made('stock', round === 0 ? 4 : 2, 5, { round })).filter(a => !(a.task === 't4' && a.round === 2)), s = scoreOf(rounds, 'stock', 3)!;
  assert.deepEqual([s.solved, s.of, s.attempts], [2, 4, 14]); assert.deepEqual(s.byCategory, { build: { solved: 1, of: 2 }, data: { solved: 1, of: 2 } }); assert.equal(s.tokens, 150); assert.equal(s.seconds, 2);
});

test('the order: the same weights together, everything once, and nobody always goes first', () => {
  const l = planFor(['a', 'b'], ['stock', 'runtime', 'adapter', 'both'], 2);
  assert.equal(new Set(l.map(p => JSON.stringify(p))).size, 16); assert.deepEqual(l.slice(0, 4).map(p => p.task + p.setup), ['astock', 'aruntime', 'bruntime', 'bstock']);
  assert.equal(l.slice(1).filter((p, i) => /adapter|both/.test(p.setup) !== /adapter|both/.test(l[i].setup)).length, 2, 'loaded anew twice');
});

test('a short run: matched, graded by what stays hidden, and only numbers are kept', async () => {
  // It fails two tasks as it is, and with the runtime one of them is repaired after its own tests failed.
  const first = TASKS[0].id, b = await bench({ solve: task => (task === first ? [['src/hours.js', 'export const merge = s => s, isOpen = () => false, openMinutes = () => 0;\n']] : task === TASKS[1].id ? null : solution(task) as any), repair: () => `Repaired.\n@@ src/hours.js\n${solution(first)[0][1]}@@ end` });
  try {
    assert.equal((await b.call('POST', '', { brainId: b.id, setups: ['stock', 'runtime'], size: 'quick' })).status, 200);
    assert.equal((await b.call('POST', '', { brainId: b.id, setups: ['runtime'] })).status, 409, 'one at a time');
    await until(() => b.asked.length > 0); assert.deepEqual((await (await fetch(`${b.core.url}/api/workspaces`, { headers: { Authorization: `Bearer ${b.core.token}` } })).json() as any).workspaces, [], 'its folder is on no list');
    const r = await b.over(), { stock, runtime } = r.results; assert.equal(r.state, 'finished', r.why); assert.equal(r.done, 12);
    assert.deepEqual([stock.solved, stock.firstTry, stock.of], [4, 4, 6]); assert.deepEqual([runtime.solved, runtime.firstTry, runtime.of, runtime.repaired], [5, 4, 6, 1]);
    assert.deepEqual((({ gained, lost, verdict }) => [gained, lost, verdict])(r.against.runtime), [1, 0, 'too-small']); assert.equal(r.against.runtime.gainedTasks.length, 1);
    assert.ok(stock.tokens > 0 && stock.ramMb > 0 && stock.seconds >= 0); assert.deepEqual(Object.keys(stock.byCategory).length, 6); assert.equal(stock.errors + stock.limits, 0);
    // Both got the very same first request for each task: words, tools and seed.
    for (const t of TASKS.slice(0, 6)) { const l = b.asked.filter(a => a.task === t.id && a.req.tools?.length && !a.req.messages.some((m: any) => m.role === 'tool' || m.role === 'assistant')).map(a => JSON.stringify(a.req)); assert.equal(l.length, 2, t.id); assert.equal(l[0], l[1], t.id); assert.ok(Number.isInteger(JSON.parse(l[0]).seed)); }
    // Nothing a model was told has a hidden check in it, and what is kept has no code and no request.
    const secret = TASKS.slice(0, 6).flatMap(t => t.checks.split('\n')).map(l => l.trim()).filter(l => l.length > 30); const told = b.asked.map(a => a.req.messages.map((m: any) => m.content).join('\n')).join('\n');
    for (const l of secret) assert.ok(!told.includes(l), l); assert.ok(!/benchmark-checks/.test(told));
    const [kept] = b.kept(); assert.ok(!HIDDEN.test(kept)); assert.ok(!/export|function|Done\./.test(kept), kept.slice(0, 500));
    assert.ok(!fs.existsSync(b.folder)); assert.equal(b.core.workspaces.guest, null); assert.equal(b.core.guards.bench, null); assert.equal(b.core.parts.solutions.list.all().length, 0, 'nothing is learned from it');
    assert.ok(!fs.existsSync(path.join(b.core.paths.root, 'workspace-kept', 'be7cbe7cbe7c'))); assert.deepEqual(b.core.workspaces.list(), []);
  } finally { await b.rig.close(); }
});

test('it stops, goes on where it was, and gives way to the owner', async () => {
  const b = await bench(); let open = () => {};
  try {
    b.gate.wait = new Promise(r => { open = r; }); await b.call('POST', '', { brainId: b.id, setups: ['runtime'] }); await until(() => b.asked.length === 1);
    // The owner asks something: the task is dropped at once, their answer comes, and the task is done again from its start.
    const j = b.core.jobs.submitText({ brainId: b.rig.text2, messages: [{ role: 'user', content: 'hello' }] }); assert.equal((await finished(b.core, j.id)).result, 'ok');
    assert.equal((await b.call('GET')).body.runs[0].done, 0); open(); b.gate.wait = null;
    await until(async () => (await b.call('GET')).body.runs[0].done >= 2); assert.ok(b.asked.filter(a => a.task === b.asked[0].task).length > 1);
    const s = await b.call('POST', '/stop'); assert.equal(s.status, 200); assert.equal(s.body.now, null); const [r] = s.body.runs; assert.equal(r.state, 'stopped'); assert.ok(r.done >= 2 && r.done < 12);
    assert.equal((await b.call('GET', `/${r.id}`)).body.against.runtime.verdict, null, 'no word about who is better before the end'); assert.ok(!fs.existsSync(b.folder));
    assert.ok(![...b.core.jobs.live.values()].length);
    assert.equal((await b.call('POST', `/${r.id}/resume`)).status, 200); const end = await b.over(); assert.equal(end.state, 'finished', end.why); assert.equal(end.done, 12); assert.equal(end.results.stock.solved, 6);
    assert.equal((await b.call('POST', `/${r.id}/resume`)).status, 409); assert.equal((await b.call('DELETE', `/${r.id}`)).body.runs.length, 0);
  } finally { open(); await b.rig.close(); }
});

test('Atlas closes in the middle: what was measured is there at the next start, and the task is not taken up by itself', async () => {
  let b = await bench(); const { dir } = b.rig;
  await b.call('POST', '', { brainId: b.id, setups: ['runtime'] }); await until(async () => (await b.call('GET')).body.runs[0].done >= 1); await b.rig.close();
  b = await bench({ dir });
  try {
    const v = (await b.call('GET')).body; assert.equal(v.now, null); assert.equal(v.runs[0].state, 'stopped'); assert.match(v.runs[0].why, /Atlas was closed/); assert.ok(v.runs[0].done >= 1); assert.equal(b.core.jobs.live.size, 0); assert.equal(b.asked.length, 0); assert.ok(!fs.existsSync(b.folder));
    assert.equal((await b.call('POST', `/${v.runs[0].id}/resume`)).status, 200); assert.equal((await b.over()).done, 12);
  } finally { await b.rig.close(); }
});

test('adapters: the same settings but for the add-on, and the owner\'s own entry stays as it is', async () => {
  const b = await bench({ solve: (task, brain) => (brain === 'benchmark' ? solution(task) as any : null) });
  try {
    b.core.parts.adapters = { forBenchmark: (id: string) => (id === b.id ? [{ id: 'abc@2', name: 'Mine', version: 2 }] : []), configWith: (c: any, id: string | null, strength = 1) => { const { loraPath: _p, lora: _l, ...rest } = c; return id ? { ...rest, loraPath: addOn(), lora: { id, version: 2, sha256: 's', mark: 'm', strength, model: 'x' } } : rest; } };
    const ask = { brainId: b.id, setups: ['adapter', 'both'], adapter: 'abc@2', strength: 0.5 };
    assert.equal((await b.call('POST', '', ask)).status, 409, 'the switch of the adapters is off'); b.core.store.setSetting('codeforge.adapters', true);
    assert.equal((await b.call('POST', '', { ...ask, adapter: 'other' })).status, 400);
    const before = JSON.stringify(b.core.brains.get(b.id)!.row), n = b.core.brains.list().length; assert.equal((await b.call('POST', '', ask)).status, 200); assert.equal((await b.over()).state, 'finished');
    assert.equal(JSON.stringify(b.core.brains.get(b.id)!.row), before); assert.equal(b.core.brains.list().length, n); assert.equal(b.core.brains.guest, null); assert.equal(b.core.governor.snapshotLease('benchmark'), null);
    const [s] = b.core.parts.realTasks.scoresFor('abc@2'); assert.equal(s.finished, true); assert.deepEqual(s.lora, { id: 'abc@2', version: 2, sha256: 's', mark: 'm', strength: 0.5, model: 'x' }); assert.deepEqual([s.setups.stock.solved, s.setups.adapter.solved, s.setups.both.solved, s.against.adapter.verdict], [0, 6, 6, 'too-small']);
    assert.deepEqual(b.core.parts.realTasks.scoresFor('abc@1'), []); assert.equal((b.rig.gpu as FakeGpu).used(), 3000, 'only the owner\'s model is still loaded');
  } finally { await b.rig.close(); }
});

test('with the real adapters: only the version and strength that did better can be turned on, and nothing is learned from the tasks', async () => {
  const word = (n: number) => { const x = Buffer.alloc(4); x.writeUInt32LE(n); return x; }, long = (n: number) => { const x = Buffer.alloc(8); x.writeBigUInt64LE(BigInt(n)); return x; }, str = (s: string) => Buffer.concat([long(Buffer.byteLength(s)), Buffer.from(s)]);
  const gguf = (meta: Record<string, string>, parts: [string, number[]][]) => {
    let at = 0; const list = parts.map(([n, dims]) => { const x = Buffer.concat([str(n), word(dims.length), ...dims.map(long), word(0), long(at)]); at += Math.ceil(dims.reduce((a, b) => a * b, 4) / 32) * 32; return x; });
    const head = Buffer.concat([Buffer.from('GGUF'), word(3), long(parts.length), long(Object.keys(meta).length), ...Object.entries(meta).map(([k, v]) => Buffer.concat([str(k), word(8), str(v)])), ...list]); return Buffer.concat([head, Buffer.alloc(Math.ceil(head.length / 32) * 32 - head.length + at, 1)]);
  };
  const b = await bench({ solve: (task, brain) => (brain === 'benchmark' ? solution(task) as any : null) }), { core } = b, dir = path.join(core.paths.root, 'models'), model = path.join(dir, 'tiny.gguf');
  try {
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(model, gguf({ 'general.architecture': 'llama' }, [['blk.0.attn_q.weight', [16, 8]], ['output.weight', [16, 40]]]));
    Object.assign(core.brains.get(b.id)!.row.config, { modelPath: model }); core.store.setSetting('codeforge.adapters', true); core.store.setSetting('solutions.on', true);
    const call = (at: string, body: unknown) => fetch(`${core.url}/api/adapters${at}`, { method: 'POST', headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' }, body: body instanceof Uint8Array ? body as any : JSON.stringify(body) });
    const file = gguf({ 'general.type': 'adapter', 'adapter.type': 'lora', 'general.architecture': 'llama' }, [['blk.0.attn_q.weight.lora_a', [16, 2]], ['blk.0.attn_q.weight.lora_b', [2, 8]]]);
    const go: any = await (await call('/import', { name: 'Mine', bytes: file.length })).json(), up = await call(`/import/${go.id}`, file), { added } = await up.json() as any; assert.equal(up.status, 200, JSON.stringify(go));
    const [a] = (await b.call('GET')).body.brains.find((x: any) => x.id === b.id).adapters, turnOn = async (strength: number) => (await call(`/${added.id}/1/on`, { brainId: b.id, strength, approve: true })).status; assert.equal(a.name, 'Mine');
    const run = async (size: string) => { assert.equal((await b.call('POST', '', { brainId: b.id, setups: ['adapter'], adapter: a.id, strength: 0.5, size })).status, 200); return b.over(); };
    assert.equal((await run('quick')).against.adapter.verdict, 'too-small'); assert.equal(await turnOn(0.5), 409, 'a short comparison is not enough');
    const r = await run('standard'); assert.equal(r.state, 'finished', r.why); assert.equal(r.against.adapter.verdict, 'better');
    const { lora } = core.parts.adapters.configWith(core.brains.get(b.id)!.row.config, a.id, 0.5); assert.deepEqual(core.parts.realTasks.scoresFor(a.id).map((s: any) => s.lora), [lora, lora]);
    assert.equal(await turnOn(0.5), 409, 'only the coding test of the Academy lets one be turned on');
    assert.ok(!fs.existsSync(path.join(core.paths.root, 'solutions.json')) || !fs.readFileSync(path.join(core.paths.root, 'solutions.json'), 'utf8').includes('be7cbe7cbe7c'));
    // With it on, "as it is" still means without it.
    b.asked.length = 0; assert.equal((await run('quick')).state, 'finished'); const kept = JSON.parse(b.kept().find(x => JSON.parse(x).id === core.parts.realTasks.view().runs[0].id)!); assert.equal(kept.plain.loraPath, undefined); assert.equal(kept.plain.lora, undefined);
  } finally { await b.rig.close(); }
});

test('limits count as not solved, and a model that cannot start ends the run instead of failing its tasks', async () => {
  const b = await bench(), was = LIMITS.tokens;
  try {
    LIMITS.tokens = 15; let open = () => {}; await b.call('POST', '', { brainId: b.id, setups: ['runtime'] }); LIMITS.tokens = was;
    await until(() => b.asked.length >= 2); b.gate.wait = new Promise(r => { open = r; }); await until(async () => (await b.call('GET')).body.runs[0].done >= 1); open(); b.gate.wait = null; let r = await b.over();
    assert.ok(r.results.stock.limits + r.results.runtime.limits >= 1); assert.equal(r.limits.tokens, 15); assert.ok(r.results.stock.solved < 6 || r.results.runtime.solved < 6);
    (b.core.brains.get(b.id) as any).chat = async () => { throw new Error('The engine is gone'); };
    await b.call('POST', '', { brainId: b.id, setups: ['runtime'] }); r = await b.over(); assert.equal(r.state, 'stopped'); assert.equal(r.done, 0); assert.match(r.why, /could not start: The engine is gone/);
  } finally { LIMITS.tokens = was; await b.rig.close(); }
});
const addOn = () => path.join(ROOT, 'package.json');

test('it never starts by itself around a switch, a missing right or a tool that is off, and says why', async () => {
  const b = await bench(), go = async (body: unknown = { brainId: b.id, setups: ['runtime'] }) => { const r = await b.call('POST', '', body); return [r.status, r.body.error ?? ''] as [number, string]; };
  try {
    b.core.store.setSetting('codeforge.benchmarks', false); assert.match((await go())[1], /turned off/); b.core.store.setSetting('codeforge.benchmarks', true);
    b.core.store.setSetting('codeforge.runtime', false); assert.match((await go())[1], /Code repair is off/); b.core.store.setSetting('codeforge.runtime', true);
    b.core.tools.setPolicy('write_file', 'off'); assert.match((await go())[1], /needs these tools/); b.core.tools.setPolicy('write_file', 'default');
    b.core.store.setSetting('commands.careful', 'off'); if (canConfine().can) assert.match((await go())[1], /reduced rights/); b.core.store.setSetting('commands.careful', 'brains');
    for (const bad of [{}, { brainId: b.id }, { brainId: b.id, setups: ['stock'] }, { brainId: b.id, setups: ['runtime', 'x'] }, { brainId: b.id, setups: ['runtime'], size: 'huge' }]) assert.equal((await go(bad))[0], 400);
    assert.equal(b.core.workspaces.guest, null); assert.equal(b.core.guards.bench, null); assert.deepEqual((await b.call('GET')).body.runs, []); assert.ok(!fs.existsSync(b.folder));
    // Turned off in the middle: it ends, and says so.
    await go(); await until(() => b.asked.length > 0); b.core.store.setSetting('codeforge.runtime', false); const r = await b.over(); assert.equal(r.state, 'stopped'); assert.match(r.why, /Code repair was turned off/);
    assert.equal((await b.call('POST', `/${r.id}/resume`)).status, 409);
  } finally { await b.rig.close(); }
});
