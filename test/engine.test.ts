// The model-file reader and the engine contract check.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readGguf } from '../src/core/engines/gguf.ts';
import { checkTextEngine } from '../tools/engine-check.ts';
import { verifyEngineFiles } from '../src/core/engines/fetch.ts';
import { tmpDir, FAKE } from './helpers.ts';

// A tiny writer for the same format, so the reader is tested against a file made here.
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
const kv = (k: string, type: number, v: Buffer) => Buffer.concat([str(k), u32(type), v]);
function tinyModel(words: number): Buffer {
  const vocab = Buffer.concat([u32(8), u64(words), ...Array.from({ length: words }, (_, i) => str('w' + i))]);
  const meta = [kv('general.architecture', 8, str('tiny')), kv('general.name', 8, str('Tiny Test Model')), kv('general.file_type', 4, u32(15)),
    kv('tiny.context_length', 4, u32(4096)), kv('tiny.block_count', 4, u32(2)), kv('tiny.embedding_length', 10, u64(64)),
    kv('tokenizer.ggml.tokens', 9, vocab), kv('tokenizer.chat_template', 8, str('{{ messages }}')), kv('general.tags', 9, Buffer.concat([u32(8), u64(2), str('a'), str('b')]))];
  const tensor = (name: string, dims: number[], type: number) => Buffer.concat([str(name), u32(dims.length), ...dims.map(u64), u32(type), u64(0)]);
  const tensors = [tensor('token_embd.weight', [64, words], 12), tensor('blk.0.attn.weight', [64, 64], 12), tensor('output_norm.weight', [64], 0)];
  return Buffer.concat([Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(meta.length), ...meta, ...tensors, Buffer.alloc(256)]);
}

test('a model file is described from its own contents, and a file that is not a model is refused in plain words', () => {
  const dir = tmpDir('gguf');
  const file = path.join(dir, 'tiny.gguf');
  fs.writeFileSync(file, tinyModel(1000));
  const info = readGguf(file);
  assert.equal(info.architecture, 'tiny'); assert.equal(info.name, 'Tiny Test Model'); assert.equal(info.compression, 'Q4_K_M');
  assert.equal(info.contextLength, 4096); assert.equal(info.layers, 2); assert.equal(info.width, 64);
  assert.equal(info.vocabulary, 1000); assert.equal(info.hasChatTemplate, true);
  assert.equal(info.parts, 3); assert.equal(info.parameters, 64 * 1000 + 64 * 64 + 64);
  assert.deepEqual(info.partKinds, { Q4_K: 2, F32: 1 });

  const bad = (name: string, data: Buffer, why: RegExp) => { const f = path.join(dir, name); fs.writeFileSync(f, data); assert.throws(() => readGguf(f), why, name); };
  bad('text.gguf', Buffer.from('this is just some text, long enough to be read as a header'), /not a model file Atlas can read: the file does not start/);
  bad('empty.gguf', Buffer.alloc(0), /too small/);
  bad('cut.gguf', tinyModel(1000).subarray(0, 300), /ends too early/);
  const huge = tinyModel(10); huge.writeBigUInt64LE(2n ** 60n, 8);          // claims an impossible number of parts
  bad('huge.gguf', huge, /impossibl/);
  const liar = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), str('k'), u32(8), u64(2 ** 40)]);   // a text longer than the file
  bad('liar.gguf', liar, /not a model file Atlas can read/);
});

test('the engine contract check passes an engine that keeps the contract', async () => {
  const results = await checkTextEngine(process.execPath, [FAKE('llama'), '--port', '{port}', '--delay', '5', '--words', '60'], { readyMs: 10_000 });
  const failed = results.filter(r => !r.ok);
  assert.deepEqual(failed, [], JSON.stringify(failed));
  assert.deepEqual(results.map(r => r.name), ['ready', 'this computer only', 'streams an answer', 'counts tokens', 'says when it has finished', 'can be stopped mid-answer', 'continues a half-written answer', 'ends when told to']);
});

test('the engine contract check fails a program that is not an engine', async () => {
  const results = await checkTextEngine(process.execPath, ['-e', 'setTimeout(()=>{}, 600)'], { readyMs: 1500 });
  assert.equal(results[0].name, 'ready'); assert.equal(results[0].ok, false);
});

test('engines shipped inside the app are checked against fingerprints written in the source', async () => {
  const lock = JSON.parse(fs.readFileSync(new URL('../src/core/engines/engines.lock.json', import.meta.url), 'utf8'));
  const keys = Object.keys(lock);
  assert.ok(keys.length > 0 && keys.every(k => /^[a-z0-9]+-[a-z0-9]+\/(llama|sd|speech)-/.test(k)));
  for (const k of keys) for (const [f, sum] of Object.entries(lock[k])) assert.match(sum as string, /^[0-9a-f]{64}$/, `${k}/${f}`);
  // A made-up shipped engine: unchanged passes, a changed file is named.
  const key = `${process.platform}-${process.arch}/llama-b13528-cpu`;
  if (!lock[key]) return;                                        // no fingerprints recorded for this kind of computer yet
  const root = tmpDir('shipped'), data = tmpDir('shipped-data');
  const dir = path.join(root, 'llama-b13528-cpu');
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(data, 'engines'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.installed'), '{}');
  fs.writeFileSync(path.join(dir, 'planted.dll'), 'x');
  process.env.ATLAS_ENGINES_DIR = root;
  try {
    const r = await verifyEngineFiles({ engines: path.join(data, 'engines') } as any, { get: () => null, set: () => {} });
    assert.ok(r.changed.includes('llama-b13528-cpu/planted.dll (added)'));
    assert.ok(r.changed.some(c => c.endsWith('(missing)')), 'files named in the source but absent are reported');
  } finally { delete process.env.ATLAS_ENGINES_DIR; }
});
