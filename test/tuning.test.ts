// The right size for a model on any computer: worked out, tested, or chosen by the owner. The computers here are pretend ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { bigger, planCtx, sizes, smaller } from '../src/core/context.ts';
import { BuiltinTextBrain, OllamaBrain } from '../src/core/brains/adapters.ts';
import { installTuning } from '../src/core/parts/tuning.ts';
import { askServer, planOllama, readOllama } from '../src/core/servers.ts';
import { answerRoom } from '../src/core/toolbox.ts';
import { judge, longText, lower, measure, type Measured } from '../src/core/tuning.ts';
import { finished, makeRig, sleep, tmpDir, until, type Rig } from './helpers.ts';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
function model(sizeMb: number, o: Record<string, number> = {}) {
  const all = { context_length: 262_144, block_count: 32, embedding_length: 4096, 'attention.head_count': 32, 'attention.head_count_kv': 4, 'attention.key_length': 128, 'attention.value_length': 128, ...o };
  const meta = [Buffer.concat([str('general.architecture'), u32(8), str('m')]), ...Object.entries(all).map(([k, v]) => Buffer.concat([str('m.' + k), u32(4), u32(v)]))];
  const file = path.join(tmpDir('tune'), 'm.gguf'); fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(meta.length), ...meta])); fs.truncateSync(file, sizeMb * 1048576);
  return file;
}
const card = (totalMb: number, o = {}) => ({ kind: 'nvidia', name: 'card', totalMb, usedMb: 900, freeMb: totalMb - 900, exact: true, at: 0, ...o }) as any;
const brain = (config: Record<string, any>) => new BuiltinTextBrain({ id: 'x', name: 'M', kind: 'builtin-text', config });
const good: Measured = { ctx: 32_768, readPerSec: 1500, write: 60, writeFull: 55, filled: 27_000, ramFreeMb: 9000, cardFreeMb: 900, tools: 'yes', recalled: true };

test('a computer without a card, one with an Apple chip and a card of another maker get a size too', () => {
  const modelPath = model(2500), at = (c: any, ram: number) => planCtx(brain({ modelPath, ctx: 8192 }), c, false, ram)!.ctx;
  assert.equal(at(card(16_000, { kind: 'system', exact: false }), 16_000), 16_384, 'enough for work on files');
  assert.equal(at(card(6000, { kind: 'system', exact: false }), 6000), 8192, 'not where the memory is small');
  assert.equal(at(card(8000, { kind: 'intel', builtIn: true, exact: false }), 16_000), 16_384);
  assert.equal(at(card(32_000, { kind: 'apple', exact: false }), 32_000), 65_536);
  assert.equal(at(card(12_288, { kind: 'other', exact: false }), 16_000), 32_768);
});

test('a model that is too big for the card gets room for files as well, with fewer of its layers there', () => {
  const modelPath = model(14_000), c = { modelPath, source: 'hf:a/b', ctx: 8192, gpuLayers: 14, vramEstimateMb: 7000 }, p = planCtx(brain(c), card(8188), true, 32_000)!;
  assert.equal(p.ctx, 16_384); assert.ok(p.gpuLayers! > 3 && p.gpuLayers! < 20, String(p.gpuLayers)); assert.ok(p.vramEstimateMb! + 350 < 8188 - 900, String(p.vramEstimateMb));
  assert.deepEqual(planCtx(brain({ ...c, ...p, ctxAuto: true }), card(8188), true, 32_000), p, 'the same answer at the next start');
  assert.equal(planCtx(brain({ ...c, source: undefined }), card(8188), true, 32_000), null, 'not where the owner said how many layers');
  assert.equal(planCtx(brain(c), card(8188), true, 12_000), null, 'and not without the ordinary memory for the rest');
});

test('what the tests found counts for more than the general limits, but the sums still have to fit', () => {
  const b = brain({ modelPath: model(2500), ctx: 8192 }), at = (tested?: number, mb = 24_564) => planCtx(b, card(mb), false, 64_000, tested)!.ctx;
  assert.equal(at(), 32_768); assert.equal(at(131_072), 131_072); assert.equal(at(12_288), 12_288); assert.equal(at(8192, 8188), 8192); assert.ok(at(262_144, 8188) < 65_536);
  assert.equal(smaller(16_384), 12_288); assert.equal(smaller(8192), null); assert.equal(bigger(98_304), 131_072); assert.deepEqual(sizes(16_384), [4096, 8192, 12_288, 16_384]);
});

test('the tests are judged by what a person notices', () => {
  assert.deepEqual(judge(good, 32_000), { reason: 'good', roomy: true });
  assert.equal(judge({ ...good, failed: 'it stopped' }, 32_000).reason, 'failed');
  assert.equal(judge({ ...good, ramFreeMb: 500 }, 32_000).reason, 'ram');
  assert.deepEqual(judge({ ...good, ramFreeMb: 1200 }, 32_000), { reason: 'good', roomy: false }, 'enough, but no more than that');
  assert.equal(judge({ ...good, ctx: 131_072, write: 69, writeFull: 40 }, 32_000).reason, 'slow', 'as it was measured on a 16 GB card');
  assert.equal(judge({ ...good, ctx: 98_304, write: 69, writeFull: 59 }, 32_000).reason, 'good');
  assert.equal(judge({ ...good, write: 120, writeFull: 60 }, 32_000).reason, 'good', 'half as fast is still quick');
  const slow = { ...good, readPerSec: 60 }; assert.equal(judge(slow, 32_000).reason, 'reading'); assert.equal(lower(slow, 'reading'), 16_384);
  assert.equal(judge({ ...slow, ctx: 16_384 }, 32_000).reason, 'good', 'work on files is never taken away because of slowness');
  assert.equal(lower({ ...good, ctx: 8192 }, 'failed'), 8192);
});

test('the room for an answer is a share of the memory, or what the owner chose', () => {
  assert.equal(answerRoom(98_304), 12_288); assert.equal(answerRoom(98_304, undefined, 20_480), 20_480); assert.equal(answerRoom(16_384, undefined, 20_480), 8192); assert.equal(answerRoom(98_304, 500, 20_480), 500);
});

/** A model server that writes, reads and uses tools like a real one, and refuses what is too long. */
async function engine(o: { ctx: number; tools?: 'yes' | 'refuses' | 'ignores'; dies?: number; perSec?: (request: number) => number }) {
  const seen: number[] = []; let count = 0; const s = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.method !== 'POST') { res.writeHead(404); res.end(); return; }
    const j = JSON.parse(body), text = j.messages.map((m: any) => m.content).join('\n'), n = Math.ceil(text.length / 2.6);
    if (o.dies && n > o.dies) { res.destroy(); return; }
    if (n > o.ctx) { res.writeHead(400); res.end(`request (${n} tokens) exceeds the available context size (${o.ctx} tokens)`); return; }
    if (j.tools && o.tools === 'refuses') { res.writeHead(400); res.end('{}'); return; }
    seen.push(n); await sleep(o.perSec ? n / o.perSec(count++) * 1000 : n / 100);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); const send = (x: unknown) => res.write(`data: ${JSON.stringify(x)}\n\n`);
    if (j.tools && o.tools !== 'ignores') send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'save_note', arguments: '{"title":"Milk","count":3}' } }] }, finish_reason: 'tool_calls' }] });
    else for (const [i, w] of [/secret word is (\w+)/.exec(text)?.[1] ?? 'the', ...Array(40).fill('storm')].entries()) { send({ choices: [{ delta: { content: `${w} ` } }], timings: { prompt_n: n, cache_n: 0, predicted_n: i + 1 } }); await sleep(5); }
    send({ choices: [], usage: { prompt_tokens: n, completion_tokens: 41 } }); res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, seen, close: () => { s.closeAllConnections(); s.close(); } };
}
const probe = (engineUrl: string, signal = new AbortController().signal) => ({ signal, engineUrl, longest: 20, free: async () => ({ ramMb: 7000, cardMb: 1200 }) });

test('the tests measure speed, free memory and tools, and fill the memory without running over', async () => {
  const e = await engine({ ctx: 16_384 });
  try {
    const m = await measure(brain({ modelPath: 'x' }), 16_384, probe(e.url));
    assert.equal(m.failed, undefined); assert.equal(m.tools, 'yes'); assert.equal(m.recalled, true); assert.equal(m.ramFreeMb, 7000); assert.equal(m.cardFreeMb, 1200);
    assert.ok(m.write! > 20 && m.writeFull! > 20 && m.readPerSec! > 1000, JSON.stringify(m)); assert.ok(m.filled > 16_384 * 0.7 && m.filled < 16_384, String(m.filled));
  } finally { e.close(); }
});

test('a model that is still coming off the disk is measured again, and a memory that was not filled is never called full', async () => {
  const at = async (perSec: (n: number) => number) => { const e = await engine({ ctx: 16_384, perSec }); try { return await measure(brain({ modelPath: 'x' }), 16_384, { ...probe(e.url), longest: 1 }); } finally { e.close(); } };
  const [warm, slow] = await Promise.all([at(n => (n < 4 ? 6000 : 60_000)), at(() => 6000)]);
  assert.ok(warm.filled > 16_384 * 0.7, String(warm.filled)); assert.equal(warm.late, undefined); assert.ok(warm.readPerSec! > 20_000, String(warm.readPerSec));
  assert.ok(slow.filled < 16_384 * 0.5, String(slow.filled)); assert.equal(slow.late, true); assert.equal(slow.failed, undefined); assert.equal(judge({ ...good, late: true }, 32_000).roomy, false);
});

test('a model that cannot use tools, one that stops and tests that are ended are told apart', async () => {
  for (const tools of ['refuses', 'ignores'] as const) { const e = await engine({ ctx: 8192, tools }); try { const m = await measure(brain({ modelPath: 'x' }), 8192, probe(e.url)); assert.equal(m.tools, 'no', tools); assert.equal(m.failed, undefined); } finally { e.close(); } }
  const e = await engine({ ctx: 32_768, dies: 10_000 });
  try {
    assert.ok((await measure(brain({ modelPath: 'x' }), 32_768, probe(e.url))).failed);
    const cut = await measure(brain({ modelPath: 'x' }), 8192, { ...probe(e.url), longest: 0.05 }); assert.equal(cut.late, true, 'a slow PC is no fault, but it is said'); assert.equal(cut.failed, undefined);
    const ac = new AbortController(); setTimeout(() => ac.abort(), 50); await assert.rejects(measure(brain({ modelPath: 'x' }), 8192, probe(e.url, ac.signal)));
  } finally { e.close(); }
  assert.notEqual(longText(100, 'a'), longText(100, 'a'), 'never the same text, or the engine would have read it already');
});

/** The tuning part on a pretend computer: how a size behaves there is given by `pc`. */
async function onPc(rig: Rig, pc: { card: any; ramMb: number; mixed?: boolean; how: (ctx: number) => Partial<Measured> }, config: Record<string, any>, o: Record<string, any> = {}) {
  const tried: number[] = [], renewed: string[] = [], routes: Record<string, any> = {}; let open = true, queue: any[] = [], lease: string | null = 'idle';
  const governor = { lastReading: pc.card, opts: { marginMb: 350 }, measure: async () => pc.card, isOpen: () => open, snapshot: () => ({ queue, loaded: [] }), snapshotLease: () => lease, cancel: () => true, renew: async (id: string) => { renewed.push(id); },
    acquire: async (r: any) => ({ brain: rig.core.brains.get(r.brainId), engineUrl: 'http://pretend', release() {} }) };
  rig.core.store.setSetting('models.runMode', pc.mixed ? 'mixed' : 'gpu');
  const core = { ...rig.core, governor, parts: {} } as any;
  const part = installTuning({ core, routes, readJson: async (r: any) => r, pin() {}, fail: (status: number, m: string) => Object.assign(new Error(m), { status }), changed() {}, send() {}, session: () => () => true } as any, {
    ask: false, ramMb: () => pc.ramMb, ramFreeMb: () => 9000, measure: async (_b, ctx, p) => { tried.push(ctx); if (o.wait) await o.wait(p.signal); return { ...good, ctx, ...pc.how(ctx) }; }, ...o });
  const b = rig.core.brains.add({ name: `M${Math.random()}`, kind: 'builtin-text', config });
  return { part, tried, renewed, routes, id: b.row.id, conf: () => rig.core.brains.get(b.row.id)!.row.config, ctx: () => rig.core.brains.get(b.row.id)!.row.config.ctx, set: (x: { open?: boolean; queue?: any[]; lease?: string | null }) => { open = x.open ?? open; queue = x.queue ?? queue; if ('lease' in x) lease = x.lease!; } };
}

test('small, medium and large computers each end with the size that works there', async () => {
  const rig = await makeRig(), modelPath = model(2500);
  try {
    // 8 GB card, 16 GB of memory: the size from the sums fills the ordinary memory, the next one does not.
    const small = await onPc(rig, { card: card(8188), ramMb: 16_000, how: n => ({ ramFreeMb: n > 24_576 ? 300 : 3000 }) }, { modelPath, ctx: 8192 });
    assert.equal(small.ctx(), 32_768, 'from the sums, at once'); await small.part.run(small.id, false); assert.deepEqual(small.tried, [32_768, 24_576]); assert.equal(small.ctx(), 24_576); assert.equal(small.conf().tuned.reason, 'good');
    small.part.fit(rig.core.brains.get(small.id)!); assert.equal(small.ctx(), 24_576, 'and it stays so at the next start'); small.part.stop();
    // A big card: it goes up while there is plenty of room, and back when a step is one too many.
    const large = await onPc(rig, { card: card(49_152), ramMb: 128_000, how: n => ({ ramFreeMb: 60_000, ...(n > 98_304 ? { write: 60, writeFull: 25 } : {}) }) }, { modelPath, ctx: 8192 });
    assert.equal(large.ctx(), 32_768); await large.part.run(large.id, false); assert.deepEqual(large.tried, [32_768, 65_536, 98_304, 131_072]); assert.equal(large.ctx(), 98_304); large.part.stop();
    // No card: reading is slow, and work on files stays possible.
    const none = await onPc(rig, { card: card(16_000, { kind: 'system', exact: false }), ramMb: 16_000, how: () => ({ readPerSec: 40, write: 8, writeFull: 5, cardFreeMb: null, ramFreeMb: 5000 }) }, { modelPath, ctx: 8192 });
    await none.part.run(none.id, false); assert.deepEqual(none.tried, [16_384]); assert.equal(none.ctx(), 16_384); none.part.stop();
    // A size that crashes.
    const crash = await onPc(rig, { card: card(16_376), ramMb: 32_000, how: n => (n > 16_384 ? { failed: 'it stopped' } : { ramFreeMb: 1500 }) }, { modelPath, ctx: 8192 });
    await crash.part.run(crash.id, false); assert.equal(crash.ctx(), 16_384); crash.part.stop();
    // Other programs fill the memory: less in mind would not help, so nothing is taken away.
    const full = await onPc(rig, { card: card(16_376), ramMb: 32_000, how: () => ({ ramFreeMb: 700 }) }, { modelPath, ctx: 8192 });
    await full.part.run(full.id, false); assert.equal(full.ctx(), 32_768); assert.equal(full.conf().tuned.reason, 'ram'); full.part.stop();
  } finally { await rig.close(); }
});

test('what the owner chose is kept, tested as it is, and can be given back to Atlas', async () => {
  const rig = await makeRig(), pc = { card: card(16_376), ramMb: 32_000, how: () => ({ ramFreeMb: 400 }) };
  try {
    const t = await onPc(rig, pc, { modelPath: model(2500), ctx: 8192 }), send = (p: string, body: any) => t.routes[p](body, null, null, ['', t.id]), one = () => t.part.view().brains.find(b => b.id === t.id)!;
    await send('POST /api/tuning/([\\w-]+)', { size: 65_536, answer: 20_480 }); assert.deepEqual([t.ctx(), one().auto, one().answer, one().answerOwn], [65_536, false, 20_480, true]); assert.equal(t.renewed.length, 2, 'a loaded model is started anew');
    await t.part.run(t.id, false); assert.equal(t.ctx(), 65_536, 'the test tells, it does not change'); assert.equal(one().tested!.reason, 'ram');
    await assert.rejects(send('POST /api/tuning/([\\w-]+)', { size: 300_000 }), /whole number/); await assert.rejects(send('POST /api/tuning/([\\w-]+)', {}), /what to change/);
    await send('POST /api/tuning/([\\w-]+)', { size: 262_144 }); assert.match(one().problem!, /will not start/);
    await send('POST /api/tuning/([\\w-]+)', { size: 'auto', answer: 'auto' }); assert.equal(one().auto, true); assert.equal(one().problem, undefined); assert.equal(one().answerOwn, false); t.part.stop();
  } finally { await rig.close(); }
});

test('by itself Atlas tests a model once, when nobody needs it, and gives way at once', async () => {
  const rig = await makeRig(), pc = { card: card(16_376), ramMb: 32_000, how: () => ({ ramFreeMb: 1500 }) }; let hold = true;
  const wait = (signal: AbortSignal) => new Promise<void>((r, no) => { if (!hold) return r(); signal.addEventListener('abort', () => no(new Error('stopped'))); });
  try {
    const t = await onPc(rig, pc, { modelPath: model(2500), ctx: 8192 }, { restMs: 30, wait }), end = () => rig.core.jobs.emit('finished', { kind: 'text', brainId: t.id });
    t.set({ lease: null }); end(); await sleep(100); assert.equal(t.tried.length, 0, 'a model is not loaded only for this'); t.set({ lease: 'idle' });
    end(); await until(() => t.tried.length === 1); t.set({ queue: [{ id: 'somebody' }] }); await until(() => !t.part.view().running); assert.equal(t.conf().tuned, undefined); assert.equal(t.part.view().brains.find(b => b.id === t.id)!.problem, undefined);
    t.set({ queue: [] }); hold = false; end(); await until(() => !!t.conf().tuned); assert.equal(t.ctx(), 32_768);
    end(); await sleep(120); assert.equal(t.tried.length, 2, 'once is enough on the same computer');
    pc.card.totalMb = 24_564; end(); await until(() => t.tried.length === 3, 3000, 'a new card'); await until(() => !t.part.view().running);
    rig.core.store.setSetting('tuning.byItself', false); pc.card.totalMb = 12_282; end(); await sleep(120); assert.equal(t.tried.length, 3, 'not when it is turned off');
    // Paused in the middle of a test that was asked for: everything stays as it was.
    hold = true; const was = t.ctx(), run = t.part.run(t.id, false); await until(() => t.tried.length === 4); t.set({ open: false }); await run; assert.equal(t.ctx(), was); assert.match(t.part.view().brains.find(b => b.id === t.id)!.problem!, /paused/); t.part.stop();
  } finally { await rig.close(); }
});

test('other servers are asked what their models can do, and Ollama is told a size that is enough for work', async () => {
  const show = { capabilities: ['completion', 'tools'], model_info: { 'general.architecture': 'llama', 'llama.context_length': 131_072, 'llama.block_count': 32, 'llama.embedding_length': 4096, 'llama.attention.head_count': 32, 'llama.attention.head_count_kv': 8 } };
  assert.deepEqual(readOllama(show), { most: 131_072, tools: true, kvMb: 128 }); assert.deepEqual(readOllama({}), {});
  const o = new OllamaBrain({ id: 'o', name: 'O', kind: 'ollama', config: { url: 'http://127.0.0.1:1', model: 'm', sizeBytes: 5e9 } }), at = (mb: number, tested?: number, extra = {}) => planOllama(o, readOllama(show), card(mb, extra), 32_000, tested).ctx;
  assert.equal(at(16_376), 32_768); assert.equal(at(8188), 16_384); assert.equal(at(24_564, 65_536), 65_536); assert.equal(at(16_376, 8192), 8192); assert.equal(at(32_000, undefined, { kind: 'system', exact: false }), 16_384);
  const answers: Record<string, any> = {}, s = http.createServer((req, res) => { req.resume(); const a = answers[req.url!]; res.writeHead(a ? 200 : 404); res.end(JSON.stringify(a ?? {})); }); await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  const root = `http://127.0.0.1:${(s.address() as AddressInfo).port}`, rig = await makeRig({ tuning: {} }), ask = () => askServer({ row: { kind: 'openai', config: { url: `${root}/v1`, model: 'm' } } } as any);
  try {
    assert.equal(await ask(), null, 'a server that tells nothing');
    answers['/v1/models'] = { data: [{ id: 'm', max_model_len: 40_960 }] }; assert.deepEqual(await ask(), { now: 40_960 });
    answers['/props'] = { default_generation_settings: { n_ctx: 24_576 } }; assert.deepEqual(await ask(), { now: 24_576 });
    answers['/api/v0/models'] = { data: [{ id: 'm', max_context_length: 131_072, loaded_context_length: 12_000, capabilities: ['tool_use'] }] }; assert.deepEqual(await ask(), { most: 131_072, now: 12_000, tools: true });
    answers['/api/v1/models'] = { models: [{ key: 'm', max_context_length: 131_072, loaded_instances: [{ id: 'm', config: { context_length: 20_000 } }], capabilities: { trained_for_tool_use: false } }] }; assert.deepEqual(await ask(), { most: 131_072, now: 20_000, tools: false });
    const b = rig.core.brains.add({ name: 'LM', kind: 'openai', config: { url: `${root}/v1`, model: 'm' } }), conf = () => rig.core.brains.get(b.row.id)!.row.config;
    await until(() => conf().ctx === 20_000); assert.equal(conf().knowsTools, false);
    answers['/api/show'] = show; const ol = rig.core.brains.add({ name: 'Ol', kind: 'ollama', config: { url: root, model: 'm', sizeBytes: 1e9 } });
    await until(() => rig.core.brains.get(ol.row.id)!.row.config.numCtx > 8192);
    const own = rig.core.brains.add({ name: 'Own', kind: 'ollama', config: { url: root, model: 'm', numCtx: 5000 } }); await until(() => !!rig.core.brains.get(own.row.id)!.row.config.ctxMost); assert.equal(rig.core.brains.get(own.row.id)!.row.config.numCtx, 5000, 'the size the owner gave stays');
    const gone = rig.core.brains.add({ name: 'Gone', kind: 'openai', config: { url: 'http://127.0.0.1:9/v1', model: 'm' } }); await rig.core.parts.tuning.run(gone.row.id, false);
    assert.match(rig.core.parts.tuning.view().brains.find((x: any) => x.id === gone.row.id)!.problem!, /^Nothing answered at that address/);
  } finally { await rig.close(); s.closeAllConnections(); s.close(); }
});

test('the whole way with a stand-in engine: the page asks, the model is loaded, tested and free again', async () => {
  const rig = await makeRig({ delay: 8 }), call = async (p: string, body?: unknown) => { const r = await fetch(rig.core.url + p, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${rig.core.token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json() as any }; };
  try {
    assert.equal((await call('/api/tuning')).body.brains.length, 2, 'only models that write');
    assert.equal((await call(`/api/tuning/${rig.text2}/test`, {})).body.running.id, rig.text2);
    await until(async () => !(await call('/api/tuning')).body.running); const b = (await call('/api/tuning')).body.brains.find((x: any) => x.id === rig.text2);
    assert.equal(b.ctx, 8192); assert.equal(b.tools, false); assert.ok(b.tested.write > 0); assert.equal(rig.core.governor.snapshotLease(rig.text2), 'idle');
    // New settings for a model at work: it finishes its answer, and starts anew for the next one.
    const job = rig.core.jobs.submitText({ brainId: rig.text2, messages: [{ role: 'user', content: 'hi' }] }); await until(() => rig.core.governor.snapshotLease(rig.text2) === 'busy');
    const n = rig.sup.started.length; await call(`/api/tuning/${rig.text2}`, { size: 4096 }); assert.equal((await finished(rig.core, job.id)).result, 'ok');
    const again = rig.core.jobs.submitText({ brainId: rig.text2, messages: [{ role: 'user', content: 'hi' }] }); assert.equal((await finished(rig.core, again.id)).result, 'ok'); assert.equal(rig.sup.started.length, n + 1);
    assert.equal((await call('/api/tuning/stop', {})).status, 200); assert.equal((await call('/api/tuning/nobody', { size: 'auto' })).status, 404);
  } finally { await rig.close(); }
});

test('the owner can have a big model loaded the fastest way, and only a model that shares the card offers it', async () => {
  const rig = await makeRig({ tuning: { ask: false } }), renewed: string[] = [], { core } = rig;
  try {
    const call = async (p: string, body?: object) => { const r = await fetch(core.url + p, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
    const id = core.brains.add({ name: 'Big', kind: 'builtin-text', config: { engineCmd: ['x'], experts: { expertsMb: 9000, tableMb: 0, inputMb: 100, restMb: 900, share: 0.03 } } }).row.id;
    await core.governor.measure(); core.governor.renew = async x => { renewed.push(x); };
    const one = async (b: string) => (await call('/api/tuning')).body.brains.find((x: any) => x.id === b);
    assert.equal((await one(id)).fastest, null, 'graphics card only'); core.catalog.setRunMode('mixed');
    assert.deepEqual((await one(id)).fastest, { on: false, lockMb: 10_124 }); assert.equal((await one(rig.text2)).fastest, null);
    assert.equal((await call(`/api/tuning/${id}`, { fastest: true })).status, 200); assert.equal((await one(id)).fastest.on, true); assert.deepEqual(renewed, [id], 'a loaded model is started anew');
    await call(`/api/tuning/${id}`, { fastest: true }); assert.equal(renewed.length, 1);
    assert.equal((await call(`/api/tuning/${id}`, { fastest: 'yes' })).status, 400); assert.equal((await call(`/api/tuning/${rig.text2}`, { fastest: true })).status, 400);
    await call(`/api/tuning/${id}`, { fastest: false }); assert.equal((await one(id)).fastest.on, false); assert.equal((await one(id)).ctx, 8192, 'nothing else changes');
  } finally { await rig.close(); }
});
