// How much a model can keep in mind, and what happens when it runs out of room in the middle of a request for a tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { planCtx, ctxMb } from '../src/core/context.ts';
import { BuiltinTextBrain } from '../src/core/brains/adapters.ts';
import { readGguf } from '../src/core/engines/gguf.ts';
import { makeRig, finished, tmpDir } from './helpers.ts';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
/** A model file that says it is this big (the space is not really taken) and is built like this. */
function model(dir: string, sizeMb: number, o: Record<string, number>) {
  const meta = [Buffer.concat([str('general.architecture'), u32(8), str('m')]), ...Object.entries(o).map(([k, v]) => Buffer.concat([str('m.' + k), u32(4), u32(v)]))];
  const file = path.join(dir, `m${sizeMb}-${o.context_length}.gguf`);
  fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(meta.length), ...meta]));
  fs.truncateSync(file, sizeMb * 1048576);
  return file;
}
const FOURTEEN = { context_length: 40960, block_count: 40, embedding_length: 5120, 'attention.head_count': 40, 'attention.head_count_kv': 8, 'attention.key_length': 128, 'attention.value_length': 128 };
const card = (totalMb: number, usedMb = 900) => ({ kind: 'nvidia', name: 'card', totalMb, usedMb, freeMb: totalMb - usedMb, exact: true, at: 0 }) as any;
const brain = (config: Record<string, any>) => new BuiltinTextBrain({ id: 'x', name: 'M', kind: 'builtin-text', config });

test('a model gets as much memory as its own file and the card allow', () => {
  const dir = tmpDir('ctx'), modelPath = model(dir, 10_028, FOURTEEN);
  assert.equal(readGguf(modelPath).kvMb, 160, '40 layers x 8 heads x 256 numbers x 2 bytes, for 1,024 tokens');
  const at = (mb: number, used?: number) => planCtx(brain({ modelPath, ctx: 8192 }), card(mb, used), false)!.ctx;
  assert.equal(at(16_376), 16_384);
  assert.equal(at(24_564), 32_768);
  assert.equal(at(12_282), 8192, 'never less than before');
  assert.equal(at(24_564, 20_000), 32_768, 'a game that happens to run now does not count for tomorrow');
  // The memory it is given must fit together with the model.
  const b = brain({ modelPath, ctx: 16_384, kvMb: 160, ctxAuto: true });
  assert.ok(b.needMb() < 16_376 - 1000, `${b.needMb()} MB`);
  assert.equal(planCtx(b, card(16_376), false)!.ctx, 16_384, 'the same answer at the next start');
  assert.equal(planCtx(brain({ modelPath: model(dir, 2000, { ...FOURTEEN, context_length: 4096 }), ctx: 8192 }), card(24_564), false)!.ctx, 8192, 'not more than the model was made for');
});

test('on a small card a model still gets enough memory to work on files, and its eyes wait in ordinary memory', async () => {
  // Built like a 9B model whose layers keep the whole conversation only in every fourth.
  const NINE = { context_length: 262_144, block_count: 32, embedding_length: 4096, 'attention.head_count': 32, 'attention.head_count_kv': 4, 'attention.key_length': 256, 'attention.value_length': 256, full_attention_interval: 4 };
  const dir = tmpDir('ctx'), modelPath = model(dir, 5570, NINE), mmprojPath = path.join(dir, 'eyes.gguf'); fs.writeFileSync(mmprojPath, ''); fs.truncateSync(mmprojPath, 876 * 1048576);
  assert.equal(readGguf(modelPath).kvMb, 36, '9 layers x 4 heads x 512 numbers x 2 bytes');
  const small = planCtx(brain({ modelPath, mmprojPath, ctx: 8192 }), card(8188, 800), false)!;
  assert.deepEqual([small.ctx, small.eyesInRam], [16_384, true]);
  const b = brain({ modelPath, mmprojPath, ...small, ctxAuto: true });
  assert.ok(b.needMb() + 350 <= 8188 - 800, `it really fits: ${b.needMb()} MB`);
  assert.deepEqual(planCtx(b, card(8188, 800), false), small, 'the same answer at the next start');
  const env = { logDir: dir, resolveExe: async () => 'llama' } as any;
  assert.ok((await b.engineSpec(env)).args.includes('--no-mmproj-offload'));
  assert.ok(!(await brain({ modelPath, mmprojPath }).engineSpec(env)).args.includes('--no-mmproj-offload'));
  const wide = planCtx(b, card(16_376), false, 16_000)!; assert.deepEqual([wide.ctx, wide.eyesInRam], [32_768, false], 'in a bigger card the eyes go back');
  assert.equal(planCtx(b, card(16_376), false, 32_561)!.ctx, 65_536, 'twice that where the computer has the ordinary memory for it');
  assert.equal(planCtx(brain({ modelPath: model(dir, 4000, FOURTEEN), ctx: 8192 }), card(24_564), false, 64_000)!.ctx, 32_768, 'not for a model whose memory is dear');
  assert.equal(planCtx(brain({ modelPath, mmprojPath, ctx: 8192 }), card(8188, 2500), false)!.ctx, 8192, 'not when other programs hold the card');
  assert.equal(planCtx(brain({ modelPath: model(dir, 5229, NINE), mmprojPath, ctx: 8192 }), card(8188, 1200), false)!.ctx, 16_384, 'a slightly smaller file leaves more room for them');
});

test('a model of experts that shares the card may keep more in mind, and the engine then keeps fewer earlier states', async () => {
  const dir = tmpDir('ctx'), LIGHT = { ...FOURTEEN, context_length: 1_048_576, block_count: 6 }, modelPath = model(dir, 40_000, LIGHT);
  const b = brain({ modelPath, ctx: 8192, ctxAuto: true }); b.experts = () => ({ expertsMb: 35_000, tableMb: 0, inputMb: 500, restMb: 2500, share: 0.03 }) as any;
  const at = (ramMb: number, share = true) => planCtx(b, card(16_376), share, ramMb)!.ctx;
  assert.equal(at(32_561), 98_304); assert.equal(at(16_000), 32_768); assert.equal(at(32_561, false), 8192, 'without sharing it does not fit at all');
  const env = { logDir: dir, resolveExe: async () => 'llama' } as any, room = { step: 0, keepFreeMb: 2048, ramFreeMb: 20_000 };
  assert.ok(!(await b.engineSpec(env, room)).args.includes('--ctx-checkpoints')); b.row.config.ctx = 65_536; assert.ok((await b.engineSpec(env, room)).args.includes('--ctx-checkpoints'));
  b.row.config.ctx = 98_304; assert.match((await b.engineSpec(env, room)).args.join(' '), /--ctx-checkpoints 4/);
});

test('a size the owner chose, a model that does not fit the card and an unknown card are left alone', () => {
  const modelPath = model(tmpDir('ctx'), 4000, FOURTEEN);
  assert.equal(planCtx(brain({ modelPath, ctx: 4096 }), card(24_564), false), null);
  assert.equal(planCtx(brain({ modelPath, ctx: 8192, ctxAuto: false }), card(24_564), false), null);
  assert.equal(planCtx(brain({ modelPath, ctx: 8192, gpuLayers: 12, vramEstimateMb: 5000 }), card(24_564), false), null);
  assert.equal(planCtx(brain({ modelPath, ctx: 8192 }), null, false), null);
  assert.equal(ctxMb(8192, 160), 360, 'the older sums stay as they were for the first part');
});

test('a request for a tool that was cut off is not carried out, the model is told why, and it is not asked for ever', async () => {
  let asked = 0; const heard: string[] = [];
  const s = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const last = JSON.parse(body).messages.at(-1); if (last.role === 'tool') heard.push(last.content);
    asked++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c' + asked, function: { name: 'write_file', arguments: '{"path":"game.html","content":"<html' } }] }, finish_reason: 'length' }] }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  const rig = await makeRig(), dir = tmpDir('cut');
  try {
    const w = rig.core.workspaces.add(dir, true);
    const b = rig.core.brains.add({ name: 'Cut', kind: 'openai', config: { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1`, model: 'cut' } });
    const job = rig.core.jobs.submitText({ brainId: b.row.id, messages: [{ role: 'user', content: 'make a game' }], tools: true, workspaceId: w.id });
    const done = await finished(rig.core, job.id);
    assert.equal(asked, 3, 'asked three times, not forty');
    assert.equal(done.result, 'failed'); assert.match(done.detail, /ran out of memory while writing/);
    assert.match(heard[0], /write_file was cut off.*Nothing was done/);
    assert.deepEqual(fs.readdirSync(dir), [], 'half a file is never written');
  } finally { await rig.close(); s.closeAllConnections(); s.close(); }
});
