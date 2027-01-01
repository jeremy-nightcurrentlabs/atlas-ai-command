// Models made of experts: how a file is read, how the card and ordinary memory are shared, and what happens when a load fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeGpu, FAKE, finished, makeRig, PretendSupervisor, ROOT, sleep, tmpDir, until } from './helpers.ts';
import { readGguf } from '../src/core/engines/gguf.ts';
import { bareMb, expertsOf, fullMb, guessExperts, splitArgs, type Experts } from '../src/core/experts.ts';
import { fitOf, needMb, type Hardware } from '../src/core/catalog.ts';
import { readCommit } from '../src/core/commit.ts';
import { makeBrain } from '../src/core/brains/adapters.ts';
import { Governor } from '../src/core/governor.ts';
import type { EngineSpec } from '../src/core/engines/supervisor.ts';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
const kv = (k: string, type: number, v: Buffer) => Buffer.concat([str(k), u32(type), v]);
/** The start of a model file whose parts have the given sizes. */
function head(parts: [string, number][], more: Buffer[] = []): { start: Buffer; whole: number } {
  const meta = [kv('general.architecture', 8, str('tiny')), kv('tiny.block_count', 4, u32(2)), ...more];
  let at = 0; const list = parts.map(([n, size]) => { const b = Buffer.concat([str(n), u32(1), u64(size), u32(24), u64(at)]); at += size; return b; });
  const start = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(parts.length), u64(meta.length), ...meta, ...list]);
  return { start, whole: Math.ceil(start.length / 32) * 32 + at };
}
const M = 1048576;
const moe = (used: Buffer = kv('tiny.expert_used_count', 4, u32(8))) => [kv('tiny.expert_count', 4, u32(256)), used];
const PARTS: [string, number][] = [['token_embd.weight', 32 * M], ['blk.0.ffn_down_exps.weight', 64 * M], ['blk.0.ffn_gate_up_exps.weight', 96 * M], ['blk.0.ffn_up_shexp.weight', 3 * M], ['blk.0.attn_q.weight', 5 * M],
  ['per_layer_token_embd.weight', 5120 * M], ['output.weight', 7 * M]];

// Qwen4 35B A3B in its usual size, as read from the start of the real file.
const QWEN: Experts = { expertsMb: 19156, tableMb: 13428, inputMb: 515, restMb: 2470, share: 8 / 256 };
const QWEN_BYTES = 37_308_182_816;
const hw = (totalMb: number, ramMb: number, other = 1500): Hardware => ({ gpu: { found: totalMb > 0, name: 'card', totalMb, otherProgramsMb: other, exact: true }, ramMb, ramFreeMb: ramMb / 2, cpu: { name: 'cpu', cores: 8 }, diskFreeMb: 1e6, system: 'test' });

test('how much of a model file is experts is read from the file itself', () => {
  const dir = tmpDir('experts'), file = path.join(dir, 'm.gguf');
  const h = head(PARTS, moe());
  fs.writeFileSync(file, h.start);
  assert.deepEqual(readGguf(file, h.whole).experts, { expertsMb: 160, tableMb: 5120, inputMb: 32, restMb: 15, share: 8 / 256 });
  // Some models say it layer by layer.
  const list = head(PARTS, moe(kv('tiny.expert_used_count', 9, Buffer.concat([u32(4), u64(3), u32(0), u32(4), u32(16)]))));
  fs.writeFileSync(file, list.start);
  assert.equal(readGguf(file, list.whole).experts!.share, 16 / 256);
  // One file of several, and numbers that make no sense: nothing is said about experts.
  for (const odd of [[...moe(), kv('split.count', 2, Buffer.from([3, 0]))], moe(kv('tiny.expert_used_count', 6, Buffer.from([0, 0, 192, 127])))]) {
    const h2 = head(PARTS, odd); fs.writeFileSync(file, h2.start); const e = readGguf(file, h2.whole).experts;
    assert.ok(!e || Object.values(e).every(Number.isFinite), JSON.stringify(e));
    if (odd.length === 3) assert.equal(e, undefined);
  }
  // In two files, with the table in the second: the same as in one, as soon as both are there.
  const two = (n: number) => path.join(dir, `m-0000${n}-of-00002.gguf`), split = kv('split.count', 2, Buffer.from([2, 0]));
  const first = head(PARTS.filter(([n]) => !/^per_layer/.test(n)), [...moe(), split]), second = head(PARTS.filter(([n]) => /^per_layer/.test(n)), [split]);
  const put = (at: string, h: { start: Buffer; whole: number }) => { fs.writeFileSync(at, h.start); fs.truncateSync(at, h.whole); };
  put(two(1), first); assert.equal(readGguf(two(1)).experts, undefined, 'the second file is missing');
  put(two(2), second); assert.deepEqual(readGguf(two(1)).experts, { expertsMb: 160, tableMb: 5120, inputMb: 32, restMb: 15, share: 8 / 256 });
  assert.equal(readGguf(two(2)).experts, undefined);
  const plain = head(PARTS); fs.writeFileSync(file, plain.start);
  assert.equal(readGguf(file, plain.whole).experts, undefined, 'an ordinary model');
  assert.equal(expertsOf(file), null); assert.equal(expertsOf(path.join(dir, 'none')), null);
});

test('advice for a model of experts counts what really has to be in memory', () => {
  const fit = (h: Hardware, mode: 'gpu' | 'mixed') => fitOf(QWEN_BYTES, 0, h, mode, undefined, QWEN);
  const jeremy = fit(hw(16376, 32561), 'mixed');                                     // an RTX 4080 with 32 GB
  assert.equal(jeremy.fit, 'mixed'); assert.match(jeremy.words, /made for sharing.*about 20 GB in ordinary memory.*13 GB of it is a table that stays on the disk/); assert.doesNotMatch(jeremy.words, /slower/);
  assert.match(fit(hw(16376, 32561), 'gpu').words, /If you allow "graphics card and the PC's memory"/);
  assert.equal(fit(hw(16376, 16000), 'mixed').fit, 'no'); assert.match(fit(hw(16376, 16000), 'mixed').words, /about 20 GB of ordinary memory/);
  assert.equal(fit(hw(4096, 64000), 'mixed').fit, 'no', 'what every word needs must be on the card');
  assert.equal(fit(hw(32768, 64000), 'gpu').fit, 'great', 'without its table it fits a 32 GB card');
  assert.equal(fitOf(QWEN_BYTES, 0, hw(16376, 32561), 'mixed').fit, 'no', 'an ordinary model of that size is still too big');
  const g = guessExperts('acme/New-40B-A4B-Instruct', 24e9)!;
  assert.equal(g.share, 0.1); assert.ok(g.expertsMb > g.restMb * 5); assert.equal(guessExperts('acme/New-40B', 24e9), null); assert.equal(guessExperts('acme/A3B-notes', 1e9), null);
});

test('the engine is asked to share the way that suits the memory that is free', () => {
  const ask = (step: number, ramFreeMb: number) => splitArgs(QWEN, { step, keepFreeMb: 1500, ramFreeMb }).join(' ');
  assert.equal(ask(0, 23000), '--cache-ram 0 --moe-cache-fit --fit on --fit-target 1500 --load-mode mmap', 'little ordinary memory left: nothing is locked in it');
  assert.equal(ask(0, 60000), '--cache-ram 8192 --moe-cache-fit --fit on --fit-target 1500');
  assert.equal(ask(1, 23000), '--cache-ram 0 --fit on --fit-target 2524'); assert.equal(ask(2, 23000), '--cache-ram 0 -ngl 999 --cpu-moe --fit off');
});

test('the engine that ships with Atlas knows every option used', { skip: !fs.existsSync(path.join(ROOT, 'engines')) }, async t => {
  const dir = fs.readdirSync(path.join(ROOT, 'engines')).find(d => /^llama-.*-cpu$/.test(d)), exe = dir && path.join(ROOT, 'engines', dir, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
  if (!exe || !fs.existsSync(exe)) return t.skip('no engine here');
  const { execFileSync } = await import('node:child_process');
  const help = execFileSync(exe, ['--help'], { windowsHide: true }).toString();
  for (const o of ['--cache-ram', '--moe-cache-fit', '--fit', '--fit-target', '--load-mode', '--cpu-moe', '-ngl', '--flash-attn']) assert.ok(new RegExp(`(^|[\\s,])${o}[\\s,]`, 'm').test(help), o);
});

test('models added by an older Atlas are planned anew, and a split the owner set by hand is kept', async () => {
  const dir = tmpDir('experts'), file = path.join(dir, 'm.gguf'), h = head([['blk.0.ffn_up_exps.weight', 2 * M], ['output.weight', M]], moe());
  fs.writeFileSync(file, Buffer.concat([h.start, Buffer.alloc(h.whole - h.start.length)]));
  const env = { resolveExe: async () => 'engine', logDir: dir };
  const args = async (config: any, room?: any) => (await makeBrain({ id: 'x', name: 'x', kind: 'builtin-text', config: { modelPath: file, ...config } } as any).engineSpec!(env, room)).args.join(' ');
  const old = { source: 'hf:a/b', gpuLayers: 11, vramEstimateMb: 9000 }, room = { step: 0, keepFreeMb: 1024, ramFreeMb: 50000 };
  assert.match(await args(old, room), /--moe-cache-fit/); assert.doesNotMatch(await args(old, room), /-ngl/);
  assert.match(await args(old), /-ngl 999/, 'all of it fits now');
  assert.match(await args({ gpuLayers: 11 }, room), /-ngl 11 /);
  assert.match(await args({ ...old, flashAttention: 'off' }, room), /--flash-attn off/);
});

// ---------- the Governor

/** An engine that takes what is left on the card, as the real one does, and refuses the first so many ways of loading. */
class Sharing extends PretendSupervisor {
  specs: string[] = []; refuse = 0;
  async start(spec: EngineSpec, signal?: AbortSignal) {
    const line = spec.args.join(' '); this.specs.push(line);
    if (this.refuse > 0) { this.refuse--; throw Object.assign(new Error('stopped while starting'), { stoppedLoading: true }); }
    const keep = Number(/--fit-target (\d+)/.exec(line)?.[1] ?? NaN);
    return super.start(Number.isNaN(keep) ? spec : { ...spec, args: [...spec.args, '--vram', String(this.gpu.totalMb - this.gpu.used() - keep)] }, signal);
  }
}
const small: Experts = { expertsMb: 9000, tableMb: 0, inputMb: 100, restMb: 900, share: 0.03 };
function rig(o: { mayShare?: boolean; totalMb?: number; whyStopped?: () => 'card' | 'memory' | null; big?: Record<string, any>; commitFreeMb?: () => Promise<number | undefined> } = {}) {
  const gpu = new FakeGpu(o.totalMb ?? 8000), sup = new Sharing(gpu), memory = new Map<string, number>();
  const cfg = (vram: number, more = {}) => ({ engineCmd: ['x', '--vram', String(vram)], vramEstimateMb: vram, ...more });
  const brains = new Map([['big', o.big ?? cfg(0, { experts: small, engineCmd: ['x'] })], ['plain', cfg(3000)], ['huge', cfg(9000)]].map(([id, config]) => [id, makeBrain({ id, name: id, kind: 'builtin-text', config } as any)]));
  const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' }, brain: id => brains.get(id as any), mayShare: () => o.mayShare !== false, whyStopped: o.whyStopped, commitFreeMb: o.commitFreeMb,
    remembered: id => memory.get(id), remember: (id, mb) => { memory.set(id, mb); }, opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300 } });
  let n = 0; const get = (brainId: string) => gov.acquire({ id: 't' + n++, brainId, userId: 'owner', priority: 5 });
  return { gpu, sup, gov, memory, get };
}

test('a model of experts too big for the card shares it: idle models make way, and other programs keep their room', async () => {
  const r = rig(); r.gpu.externalMb = 1000;
  (await r.get('plain')).release();
  const g = await r.get('big');
  assert.equal(r.gov.snapshotLease('plain'), null); assert.match(r.sup.specs.at(-1)!, /--moe-cache-fit .*--fit-target 1024/);
  assert.equal(r.gpu.used(), 8000 - 1024);
  g.release();
  // It filled the card, but that is not what it needs: with less room it still loads.
  await r.gov.unload('big'); assert.equal(r.memory.get('big'), undefined);
  r.gpu.externalMb = 4200; (await r.get('big')).release();
  // An ordinary model takes the card back when it is asked for.
  await r.gov.unload('big'); r.gpu.externalMb = 1000; (await r.get('big')).release(); (await r.get('plain')).release(); assert.equal(r.gov.snapshotLease('big'), null);
  await r.gov.shutdown();
});

test('it waits while the card is busy, and is refused only when even the least does not fit', async () => {
  const r = rig();
  const busy = await r.get('plain'); let got = false;
  const wait = r.get('big').then(g => { got = true; return g; });
  await sleep(40); assert.equal(got, false, 'not squeezed in beside a model that is answering');
  busy.release(); (await wait).release();
  await r.gov.shutdown();
  const tiny = rig({ totalMb: 2500 }); await assert.rejects(tiny.get('big'), /at least [\d,]+ MB of graphics memory/); await tiny.gov.shutdown();
  const only = rig({ mayShare: false }); await assert.rejects(only.get('big'), /about [\d,]+ MB of graphics memory/); assert.equal(only.sup.specs.length, 0); await only.gov.shutdown();
  const roomy = rig({ totalMb: 24000 }); (await roomy.get('big')).release(); assert.match(roomy.sup.specs[0], /-ngl 999$/, 'where it fits, all of it goes on the card'); await roomy.gov.shutdown();
});

test('when a load fails the next, more careful way is tried, and remembered for a while', async () => {
  const r = rig(); r.sup.refuse = 2;
  (await r.get('big')).release();
  assert.deepEqual(r.sup.specs.map(s => /--moe-cache-fit/.test(s) ? 'cache' : /--cpu-moe/.test(s) ? 'memory' : 'layers'), ['cache', 'layers', 'memory']);
  await r.gov.unload('big'); (await r.get('big')).release(); assert.match(r.sup.specs.at(-1)!, /--cpu-moe/); assert.equal(r.sup.specs.length, 4);
  await r.gov.shutdown();
  const no = rig(); no.sup.refuse = 9; await assert.rejects(no.get('big'), /Could not load big/); assert.equal(no.sup.specs.length, 3); await no.gov.shutdown();
  const plain = rig(); plain.sup.refuse = 1; await assert.rejects(plain.get('plain'), /Could not load/); assert.equal(plain.sup.specs.length, 1, 'an ordinary model is tried once, as before'); await plain.gov.shutdown();
});

test('in the whole program: "graphics card only" refuses it, "together" runs it, and a crash of the card makes the next start a safer one', async () => {
  const r = await makeRig();
  try {
    const cfg = { engineCmd: [process.execPath, FAKE('llama'), '--port', '{port}', '--words', '5', '--delay', '5'], experts: small };
    const id = r.core.brains.add({ name: 'Experts', kind: 'builtin-text', config: cfg }).row.id;
    await r.core.governor.measure();
    const ask = () => finished(r.core, r.core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content: 'hello' }] }).id);
    const no = await ask(); assert.equal(no.result, 'failed'); assert.match(no.detail, /graphics card only/);
    r.core.catalog.setRunMode('mixed');
    assert.equal((await ask()).result, 'ok');
    assert.equal(r.core.brains.view(r.core.brains.get(id)!).sharesFromMb, bareMb(small));
    assert.equal(r.core.brains.get(id)!.needMb(), fullMb(small)); assert.ok(needMb(1) > 0);
    fs.appendFileSync(path.join(r.dir, 'logs', `engine-${id}.log`), 'CUDA error: an illegal memory access was encountered\n');
    process.kill(r.core.governor.snapshot().loaded.find((l: any) => l.brainId === id)!.pid!);
    await until(() => r.core.brains.get(id)!.row.config.flashAttention === 'off', 5000, 'the safer setting');
    assert.equal((await ask()).result, 'ok');
  } finally { await r.close(); }
});

const way = (s: string) => /--moe-cache-fit/.test(s) ? 'cache' : /--cpu-moe/.test(s) ? 'memory' : /--fit on/.test(s) ? 'layers' : 'all';

test('little room, or a card that cannot be measured, starts with a more careful way', async () => {
  const r = rig({ totalMb: bareMb(small) + 400 }); (await r.get('big')).release();
  assert.deepEqual(r.sup.specs.map(way), ['memory']); await r.gov.shutdown();
  const odd = rig(), was = odd.gpu.measure.bind(odd.gpu); odd.gpu.measure = async () => ({ ...await was(), exact: false });
  (await odd.get('big')).release(); assert.deepEqual(odd.sup.specs.map(way), ['layers']); await odd.gov.shutdown();
});

test('an engine that dies later is started more carefully next time, and after an hour the best way is tried again', async () => {
  const r = rig(); (await r.get('big')).release();
  r.sup.live.get([...r.sup.live.keys()][0]).crash();
  (await r.get('big')).release(); assert.deepEqual(r.sup.specs.map(way), ['cache', 'layers']);
  await r.gov.unload('big'); (r.gov as any).steps.get('big').at -= 3_700_000;
  (await r.get('big')).release(); assert.equal(way(r.sup.specs.at(-1)!), 'cache');
  await r.gov.shutdown();
});

test('a crash while loading that nobody can explain: the same way once more, and only then a slower one', async () => {
  const ways = (r: ReturnType<typeof rig>) => r.sup.specs.map(l => (/--moe-cache-fit/.test(l) ? 'cache' : /--cpu-moe/.test(l) ? 'memory' : 'layers'));
  const once = rig({ whyStopped: () => null }); once.sup.refuse = 1; (await once.get('big')).release(); assert.deepEqual(ways(once), ['cache', 'cache']); await once.gov.shutdown();
  const twice = rig({ whyStopped: () => null }); twice.sup.refuse = 2; (await twice.get('big')).release(); assert.deepEqual(ways(twice), ['cache', 'cache', 'layers']); await twice.gov.shutdown();
  const full = rig({ whyStopped: () => 'memory' }); full.sup.refuse = 1; (await full.get('big')).release(); assert.deepEqual(ways(full), ['cache', 'layers'], 'no room is no riddle'); await full.gov.shutdown();
});

test('unloading between two tries ends it, and nothing is left running when the last reading fails', async () => {
  const r = rig(); r.sup.refuse = 1;
  const start = r.sup.start.bind(r.sup); let tries = 0;
  r.sup.start = async (s, sig) => { if (++tries === 1) setTimeout(() => void r.gov.unload('big'), 0); await sleep(10); return start(s, sig); };
  // The question still waits, so it is loaded once more, from the beginning.
  (await r.get('big')).release(); assert.deepEqual(r.sup.specs.map(way), ['cache', 'cache']); assert.equal(r.sup.live.size, 1); await r.gov.shutdown();
  const f = rig(), was = f.gpu.measure.bind(f.gpu); let broken = false;
  const go = f.sup.start.bind(f.sup); f.sup.start = async (s, sig) => { const p = await go(s, sig); broken = true; return p; };
  f.gpu.measure = async () => { if (broken) throw new Error('no reading'); return was(); };
  await assert.rejects(f.get('big')); assert.equal(f.sup.live.size, 0); broken = false; await f.gov.shutdown();
});

// Mistral 5 Nano on a 16 GB card: added with a size of its own, so nobody wrote down what its memory costs.
test('a model added with a size of its own is placed by what its file says, not by a guess that is several times too high', async () => {
  const dir = tmpDir('experts'), file = path.join(dir, 'm.gguf'), eyes = path.join(dir, 'eyes.gguf');
  const say = (kvHeads: number) => [...moe(), kv('tiny.attention.head_count', 4, u32(8)), kv('tiny.attention.head_count_kv', 4, u32(kvHeads)), kv('tiny.attention.key_length', 4, u32(128)), kv('tiny.attention.value_length', 4, u32(128))];
  const write = (kvHeads: number) => { const h = head([['token_embd.weight', 500 * M], ['blk.0.ffn_up_exps.weight', 45_696 * M], ['output.weight', 5203 * M]], say(kvHeads)); fs.writeFileSync(file, h.start); fs.truncateSync(file, h.whole); };
  write(8); fs.writeFileSync(eyes, ''); fs.truncateSync(eyes, 878 * M);
  assert.equal(readGguf(file).kvMb, 8);
  const big = { modelPath: file, mmprojPath: eyes, ctx: 98_304, ctxAuto: false };
  const start = async (freeMb: number, more = {}, refuse = 0) => {
    const r = rig({ totalMb: 16_376, big: { ...big, ...more } }); r.gpu.externalMb = 16_376 - freeMb; r.sup.refuse = refuse;
    try { (await r.get('big')).release(); return r.sup.specs; } finally { await r.gov.shutdown(); }
  };
  const first = await start(14_700); assert.match(first[0], /--fit-target 2048/, 'room stays for the part that reads pictures'); assert.deepEqual(first.map(way), ['cache']);
  assert.match(first[0], /-c 98304 .*--ctx-checkpoints 4/, 'the size the owner chose stays');
  assert.deepEqual((await start(14_700, {}, 1)).map(way), ['cache', 'layers'], 'a start that fails still falls back');
  assert.deepEqual((await start(14_700, {}, 2)).map(way), ['cache', 'layers', 'memory']);
  assert.deepEqual((await start(10_000, { kvMb: 8 })).map(way), ['memory'], 'little room: the careful way, as before');
  // Whether it runs at all is not judged more boldly than before, and a figure in the settings counts.
  const split = (c: object) => makeBrain({ id: 'x', name: 'x', kind: 'builtin-text', config: { ...big, ...c } } as any).split!()!;
  assert.equal(split({}).leastMb, split({ kvMb: 45 }).leastMb); assert.equal(split({}).goodMb, split({ kvMb: 12 }).goodMb);
  const plain = split({ mmprojPath: undefined }).goodMb; assert.equal(split({ mmprojPath: undefined, fastest: true }).goodMb, plain + 1024, 'the fastest way leaves more of the card free, with pictures or without');
  write(0); assert.equal(readGguf(file).kvMb, undefined); assert.equal(split({}).goodMb, split({ kvMb: 45 }).goodMb, 'a file that says nothing');
});

test('experts are not locked in ordinary memory when Windows could then promise nothing more to other programs', async () => {
  const MISTRAL: Experts = { expertsMb: 45_696, tableMb: 0, inputMb: 500, restMb: 5203, share: 0.03 };
  const holds = (ramFreeMb: number, commitFreeMb?: number, ramTotalMb = 65_000) => /--load-mode (\w+)/.exec(splitArgs(MISTRAL, { step: 0, keepFreeMb: 1024, ramFreeMb, ramTotalMb, commitFreeMb }).join(' '))?.[1] ?? 'locked';
  assert.equal(holds(56_200), 'locked', 'Linux and macOS: as before'); assert.equal(holds(56_200, 70_000), 'locked'); assert.equal(holds(56_200, 51_700), 'auto', 'not all of it can be promised: a part is locked');
  assert.equal(holds(53_600, 90_000), 'auto', 'a little short of memory is no reason for the slowest way'); assert.equal(holds(56_200, 30_000), 'mmap'); assert.equal(holds(38_000, 90_000), 'mmap'); assert.equal(holds(56_200, 0), 'mmap');
  assert.match(splitArgs(MISTRAL, { step: 0, keepFreeMb: 1024, ramFreeMb: 56_200, ramTotalMb: 65_000, commitFreeMb: 51_700 }).join(' '), /--cache-ram 1024 /, 'and fewer earlier conversations stay');
  assert.equal(readCommit('67993600\r\n'), 66_400); assert.equal(readCommit(''), 0); assert.equal(readCommit('Access denied'), 0);
  // A smaller version of the same model, 41 GB and not 53: all of it is locked, and the earlier conversations take what is left.
  assert.equal(splitArgs({ ...MISTRAL, expertsMb: 34_300 }, { step: 0, keepFreeMb: 2048, ramFreeMb: 56_200, ramTotalMb: 65_000, commitFreeMb: 51_700 }).join(' '), '--cache-ram 7684 --moe-cache-fit --fit on --fit-target 2048');
  // The owner may choose the fastest way, as far as the model itself fits.
  const own = (ramFreeMb: number, commitFreeMb?: number) => splitArgs(MISTRAL, { step: 0, keepFreeMb: 1024, ramFreeMb, ramTotalMb: 65_000, commitFreeMb, fastest: true }).join(' ');
  assert.doesNotMatch(own(56_200, 51_700), /--load-mode/); assert.match(own(56_200, 51_700), /--cache-ram 1024 /); assert.doesNotMatch(own(53_600, 51_700), /--load-mode/);
  assert.match(own(50_000, 51_700), /--load-mode auto/); assert.match(own(56_200, 48_000), /--load-mode auto/, 'it would not fit'); assert.match(own(56_200, 50_500), /--load-mode auto/, 'next to nothing would be left to promise'); assert.match(own(52_500, 51_700), /--load-mode auto/, 'nor of free memory'); assert.match(own(56_200, 0), /--load-mode mmap/, 'Windows did not say');
  // The Governor asks before it loads, and what goes on the card counts too. No answer means the careful way.
  const way = async (mb: number | undefined) => { const r = rig({ commitFreeMb: async () => mb }); const was = os.freemem; os.freemem = () => 60_000 * M; try { (await r.get('big')).release(); return r.sup.specs[0]; } finally { os.freemem = was; await r.gov.shutdown(); } };
  assert.match(await way(0), /--load-mode mmap/); assert.match(await way(26_300), /--load-mode auto/, 'enough for all of it only when the card is not counted'); assert.doesNotMatch(await way(60_000), /--load-mode/); assert.doesNotMatch(await way(undefined), /--load-mode/);
});
