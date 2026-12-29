// Adapters for models on this PC: only a whole adapter is taken in, only a tested one is turned on, and the model file is never touched.
// The files here are tiny made-up ones, and the comparisons are made-up results. What a real engine does with an adapter is not tested here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AdapterStore, fits, modelMark, readAdapter } from '../src/core/adapters.ts';
import { BuiltinTextBrain } from '../src/core/brains/adapters.ts';
import { finished, makeRig, textCfg, tmpDir, type Rig } from './helpers.ts';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
type P = [name: string, dims: number[], kind?: number];
/** A small file in the format of the engine, with 32 bit numbers. */
function gguf(meta: Record<string, string>, parts: P[], fill = 1): Buffer {
  let at = 0; const list: Buffer[] = [];
  for (const [name, dims, kind = 0] of parts) { list.push(str(name), u32(dims.length), ...dims.map(u64), u32(kind), u64(at)); at += Math.ceil(dims.reduce((a, b) => a * b, 4) / 32) * 32; }
  const head = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(parts.length), u64(Object.keys(meta).length), ...Object.entries(meta).map(([k, v]) => Buffer.concat([str(k), u32(8), str(v)])), ...list]);
  return Buffer.concat([head, Buffer.alloc(Math.ceil(head.length / 32) * 32 - head.length), Buffer.alloc(at, fill)]);
}
const LORA = { 'general.type': 'adapter', 'adapter.type': 'lora', 'general.architecture': 'llama', 'general.name': 'Tidy code' };
const Q: P[] = [['blk.0.attn_q.weight.lora_a', [16, 2]], ['blk.0.attn_q.weight.lora_b', [2, 8]]];
const adapter = (fill = 1, parts = Q, meta: Record<string, string> = LORA) => gguf(meta, parts, fill);
const model = (fill = 1, arch = 'llama') => gguf({ 'general.architecture': arch }, [['token_embd.weight', [16, 40]], ['blk.0.attn_q.weight', [16, 8]], ['output.weight', [16, 40]]], fill);
const put = (b: Buffer, name = 'x.gguf') => { const f = path.join(tmpDir('adapter'), name); fs.writeFileSync(f, b); return f; };
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(typeof b === 'string' ? fs.readFileSync(b) : b).digest('hex');

test('only a whole adapter is taken in', () => {
  const info = readAdapter(put(adapter())); assert.equal(info.name, 'Tidy code'); assert.equal(info.rank, 2); assert.deepEqual(info.places, ['attn_q']);
  const no = (b: Buffer, why: RegExp) => assert.throws(() => readAdapter(put(b)), why);
  no(model(), /not an adapter/); no(Buffer.from('hello, this is not a model file at all'), /cannot read|can read/); no(adapter(1, []), /not an adapter/);
  no(adapter(1, [Q[0]]), /not complete/); no(adapter(1, [...Q, ['tokenizer', [4]]]), /not an adapter/); no(adapter(1, [[Q[0][0], [16, 2], 12], Q[1]]), /not an adapter/);
  no(adapter().subarray(0, -40), /not complete/); no(adapter(1, Q, { 'general.type': 'adapter', 'adapter.type': 'lora' }), /not an adapter/);
});

test('an adapter fits a model only when every part has its place there', () => {
  const m = put(model()), ok = (parts: P[], meta = LORA, on = m) => fits(put(adapter(1, parts, meta)), on);
  assert.equal(ok(Q), true); assert.equal(ok([['output.weight.lora_a', [16, 2]], ['output.weight.lora_b', [2, 40]]]), true, 'the last layer alone');
  assert.equal(ok([['token_embd.weight.lora_a', [2, 40]], ['token_embd.weight.lora_b', [2, 16]]]), true, 'the word list is the other way around');
  assert.equal(ok([['blk.1.attn_q.weight.lora_a', [16, 2]], ['blk.1.attn_q.weight.lora_b', [2, 8]]]), false, 'no such part'); assert.equal(ok([[Q[0][0], [12, 2]], Q[1]]), false, 'another shape');
  assert.equal(ok([[Q[0][0], [16, 3]], Q[1]]), false, 'the halves do not match'); assert.equal(ok(Q, { ...LORA, 'general.architecture': 'qwen4' }), false, 'another kind of model'); assert.equal(ok(Q, LORA, put(adapter())), false, 'not a model');
});

test('the engine gets the adapter, with its strength in each request, and only over the model it was tested with', async () => {
  const env = { logDir: '/l', resolveExe: async () => '/e' } as any, m = put(model()), l = put(adapter(), 'a,b.gguf'), args = async (c: any) => (await new BuiltinTextBrain({ id: 'x', name: 'M', kind: 'builtin-text', config: { modelPath: m, ...c } }).engineSpec(env)).args;
  const after = (a: string[]) => a[a.indexOf('--lora') + 1];
  assert.equal(after(await args({ loraPath: l, lora: { strength: 0.5, model: m } })), `"${l}"`, 'a comma does not cut the path in two'); assert.equal(after(await args({ loraPath: '/m/a.gguf' })), '/m/a.gguf');
  assert.ok(!(await args({ loraPath: l, lora: { strength: 1, model: '/other.gguf' } })).includes('--lora'));
  let sent: any; const real = globalThis.fetch; globalThis.fetch = (async (_u: any, o: any) => { sent = JSON.parse(o.body); return new Response('data: [DONE]\n\n'); }) as any;
  try {
    const say = (c: any) => new BuiltinTextBrain({ id: 'x', name: 'M', kind: 'builtin-text', config: { modelPath: m, ...c } }).chat({ messages: [{ role: 'user', content: 'x' }], partial: '' } as any, { engineUrl: 'http://127.0.0.1:1', signal: new AbortController().signal } as any);
    await say({ loraPath: l, lora: { strength: 0.5, model: m } }); assert.deepEqual(sent.lora, [{ id: 0, scale: 0.5 }]);
    await say({}); assert.equal(sent.lora, undefined);
  } finally { globalThis.fetch = real; }
});

type Call = (method: string, p: string, body?: unknown, file?: Buffer) => Promise<{ status: number; body: any }>;
const caller = (r: Rig): Call => async (method, p, body, file) => {
  const res = await fetch(r.core.url + '/api' + p, { method, headers: { Authorization: `Bearer ${r.core.token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : file ? { 'Content-Type': 'application/octet-stream' } : {}) }, body: file ? new Uint8Array(file) : body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const bring = async (call: Call, b: Buffer, to?: string) => { const s = await call('POST', '/adapters/import', { bytes: b.length, to }); assert.equal(s.status, 200, s.body.error); return call('POST', `/adapters/import/${s.body.id}`, undefined, b); };

test('from the file to the brain and back: nothing is turned on without a passed test and a yes', async () => {
  const r = await makeRig(), call = caller(r), runs: any[] = [];
  try {
    const m = put(model()), before = sha(m), id = r.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '1']), modelPath: m } }).row.id, conf = () => r.core.brains.get(id)!.row.config;
    assert.equal((await call('POST', '/adapters/import', { bytes: 100 })).status, 409, 'nothing comes in while the switch is off');
    await call('POST', '/codeforge', { adapters: true });
    const one = await bring(call, adapter(1)); assert.equal(one.status, 200, one.body.error); const a = one.body.added.id, ref = (v: number) => `${a}@${v}`;
    assert.equal(one.body.added.name, 'Tidy code'); assert.equal(conf().loraPath, undefined, 'a new one is off');
    assert.match((await bring(call, adapter(1))).body.error, /already/); assert.match((await bring(call, model())).body.error, /not an adapter/);
    { const s = await call('POST', '/adapters/import', { bytes: 9999 }); assert.match((await call('POST', `/adapters/import/${s.body.id}`, undefined, adapter(5))).body.error, /whole/); assert.equal((await call('POST', `/adapters/import/${s.body.id}`, undefined, adapter(5))).status, 409, 'an address works once'); }
    assert.equal((await bring(call, adapter(2), a)).body.added.version, 2); assert.deepEqual(fs.readdirSync(path.join(r.dir, 'adapters')).filter(f => f.endsWith('.part')), [], 'nothing is left behind');
    const turn = (v: number, o: any = {}) => call('POST', `/adapters/${a}/${v}/on`, { brainId: id, strength: 1, approve: true, ...o });
    assert.equal((await turn(1)).status, 409, 'not tested, and nobody to ask');

    // The other part's results, made up here.
    r.core.parts.benchmarks = { scoresFor: (x: string) => runs.filter(s => s.lora.id === x) };
    const run = (v: number, o: any = {}, verdict = 'better') => { const c = r.core.parts.adapters.configWith(conf(), ref(v), o.strength ?? 1); runs.unshift({ runId: String(runs.length), at: 1, brainName: 'Coder', finished: true, tasks: 24, setups: {}, against: { adapter: { gained: 9, lost: 0, verdict } }, ...o, lora: { ...c.lora, ...o.lora } }); };
    assert.deepEqual(r.core.parts.adapters.forBenchmark(id).map((x: any) => x.id), [ref(1), ref(2)]); assert.equal(conf().loraPath, undefined, 'a test turns nothing on');
    for (const [o, verdict] of [[{}, 'worse'], [{}, 'unclear'], [{}, 'too-small'], [{ finished: false, against: null }, ''], [{ lora: { sha256: 'x' } }, 'better'], [{ lora: { mark: 'x' } }, 'better'], [{ strength: 0.5 }, 'better']] as const) { run(1, o, verdict); assert.equal((await turn(1)).status, 409, JSON.stringify([o, verdict])); }
    run(1); assert.equal((await turn(1, { approve: undefined })).status, 400, 'the yes is missing'); assert.equal((await turn(1, { strength: 0.75 })).status, 409); assert.equal(conf().loraPath, undefined);
    const good = await turn(1); assert.equal(good.status, 200, good.body.error); assert.equal(conf().lora.sha256, sha(adapter(1))); assert.equal(sha(conf().loraPath), sha(adapter(1)));
    await finished(r.core, r.core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content: 'hi' }] }).id);
    run(2); await turn(2); assert.equal(conf().lora.version, 2); await turn(1); assert.equal(conf().lora.version, 1);
    assert.deepEqual(good.body.adapters[0].versions[0].passed, { [id]: [0.5, 1] }); assert.equal((await call('GET', '/adapters')).body.adapters[0].log.at(-1).what, 'back');

    // The comparison's own "stock" is without it, also while it is on.
    assert.equal(r.core.parts.adapters.configWith(conf(), null).loraPath, undefined); assert.ok(conf().loraPath);
    // It stays on without the comparisons, and the switch alone takes it away and brings it back.
    delete r.core.parts.benchmarks; r.core.parts.adapters.apply(); assert.ok(conf().loraPath);
    await call('POST', '/codeforge', { adapters: false }); assert.equal(conf().loraPath, undefined); assert.equal(fs.existsSync(path.join(r.dir, 'adapters', `${a}-1.gguf`)), true);
    await call('POST', '/codeforge', { adapters: true }); assert.equal(conf().lora.version, 1);

    // Out again, exactly as it came in.
    const out = await fetch(`${r.core.url}/api/adapters/${a}/1/file`, { headers: { Authorization: `Bearer ${r.core.token}` } }); assert.equal(sha(Buffer.from(await out.arrayBuffer())), sha(adapter(1)));
    assert.match((await call('DELETE', `/adapters/${a}/1`)).body.error, /Coder/); await call('POST', '/adapters/off', { brainId: id }); assert.equal(conf().loraPath, undefined);
    assert.equal((await call('DELETE', `/adapters/${a}/1`)).status, 200); assert.equal((await bring(call, adapter(3), a)).body.added.version, 3, 'a number is not used twice');
    assert.equal(sha(m), before, 'the model file is as it was');
  } finally { await r.close(); }
});

test('what is on survives a restart, and ends when the file or the model is no longer the tested one', async () => {
  const dir = tmpDir('adapters'), m = put(model()); let r = await makeRig({ dir }), call = caller(r);
  const id = r.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(1000), modelPath: m } }).row.id, conf = () => r.core.brains.get(id)!.row.config;
  const again = async () => { await r.close(); r = await makeRig({ dir }); call = caller(r); };
  try {
    await call('POST', '/codeforge', { adapters: true }); const a = (await bring(call, adapter())).body.added.id;
    const on = async () => { r.core.parts.benchmarks = { scoresFor: () => [{ finished: true, against: { adapter: { verdict: 'better' } }, setups: {}, lora: r.core.parts.adapters.configWith(conf(), `${a}@1`).lora }] }; const x = await call('POST', `/adapters/${a}/1/on`, { brainId: id, strength: 1, approve: true }); assert.equal(x.status, 200, x.body.error); };
    await on(); await again(); assert.equal(conf().lora.version, 1, 'still on, without any test results there');
    fs.writeFileSync(m, model(2)); await again(); assert.equal(conf().loraPath, undefined); assert.match((await call('GET', '/adapters')).body.brains.find((b: any) => b.id === id).problem, /model file/);
    await on(); fs.appendFileSync(path.join(dir, 'adapters', `${a}-1.gguf`), 'x'); await again(); assert.equal(conf().loraPath, undefined); assert.match((await call('GET', '/adapters')).body.brains.find((b: any) => b.id === id).problem, /missing or was changed/);
  } finally { await r.close(); }
});

test('a list that cannot be read is put aside and turns nothing on; a model in the same shape with other numbers is another model', () => {
  const root = tmpDir('adapters'); fs.mkdirSync(path.join(root, 'adapters')); fs.writeFileSync(path.join(root, 'adapters', 'list.json'), '{"v":1,'); fs.writeFileSync(path.join(root, 'adapters', 'a.part'), 'x');
  const s = new AdapterStore(root); assert.deepEqual(s.kept.adapters, []); const left = fs.readdirSync(s.dir); assert.equal(left.length, 1); assert.match(left[0], /unreadable$/);
  assert.notEqual(modelMark(put(model(1))), modelMark(put(model(2)))); assert.equal(modelMark(put(model(1))), modelMark(put(model(1))));
});
