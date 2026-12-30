// Adapters for models on this PC: only a whole adapter is taken in, only a tested one is turned on, and the model file is never touched.
// The files here are tiny made-up ones, and the comparisons are made-up results. What a real engine does with an adapter is not tested here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { freshGrammar } from '../src/core/academy/exam.ts';
import {setTimeout as sleep} from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import { AdapterStore, fits, modelMark, readAdapter } from '../src/core/adapters.ts';
import { BuiltinTextBrain } from '../src/core/brains/adapters.ts';
import { runPairs } from '../src/core/parts/benchmarks.ts';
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

function freshReply(prompt: string, adapter: boolean) {
  if (!adapter || !prompt.includes('xs.slice(1, -1)')) return '999999';
  const xs: number[] = JSON.parse(prompt.slice(prompt.indexOf('['), prompt.indexOf(']') + 1));
  return String(xs.slice(1,-1).reduce((a,b) => a+b, 0));
}

test('a complete overnight grade follows the verified Academy file on import and still requires owner approval', async t=>{
  const rig=await makeRig(), call=caller(rig);
  try {
    const {core}=rig, base=put(model()), bytes=adapter(), hash=sha(bytes);
    const brainId=core.brains.add({name:'Coder',kind:'builtin-text',config:{modelPath:base}}).row.id;
    const repairs:Record<string,string[]>={offset:['-','+'],consensus:['some','every'],queue:['pop','shift'],expiry:['<=','<'],retries:['0','1'],quota:['||','??']};
    const result=await runPairs(async(task,side)=>{
      if (task.grammar === freshGrammar) return {tokens:5,text:freshReply(task.prompt,side==='adapter')};
      if (task.id === 'function-odd-squares' && side === 'adapter') return {tokens:5,text:'["odd","square"]'};
      if (task.category === 'Function tests') return {tokens:5,text:'["abs"]'};
      if (task.category === 'Regression tests') {
        const rows = [0, []].map(v => Array(3).fill([0,v])).find(task.formatted);
        return {tokens:10,text:JSON.stringify(rows)};
      }
      const pair=repairs[task.id];
      return {tokens:10,text:side==='adapter'&&pair?JSON.stringify({before:pair[0],after:pair[1]}):'{"before":"x","after":"y"}'};
    },()=>{},new AbortController().signal);
    const save=(r:unknown)=>core.parts.benchmarks.saveNight(r,brainId,'Coder',hash,base,modelMark(base));
    assert.throws(()=>save({...result,checks:result.checks.slice(1)}));
    assert.equal(save(result).verdict,'better');
    assert.deepEqual((await call('GET','/benchmarks')).body.history,[]);
    assert.equal((await call('GET','/codeforge')).body.on.adapters,false);
    await call('POST','/codeforge',{adapters:true});
    core.parts.adapters.addAcademy(bytes,'Overnight');
    core.parts.benchmarks.attachNight(sha(adapter(2)));
    assert.equal(core.parts.adapters.academyEntry(hash).result,undefined);
    core.parts.benchmarks.attachNight(hash);
    const entry=core.parts.adapters.academyEntry(hash);
    assert.ok(entry.result.won);
    assert.equal(entry.result.strength,1);
    assert.equal(core.brains.get(brainId)!.row.config.lora,undefined);
    const url='/adapters/'+entry.ref.split('@')[0]+'/1/on';
    assert.equal((await call('POST',url,{brainId,strength:1})).status,400);
    assert.equal((await call('POST',url,{brainId,strength:.5,approve:true})).status,409);
    assert.equal((await call('POST',url,{brainId,strength:1,approve:true})).status,200);
    const history=()=>core.parts.benchmarks.scoresFor(entry.ref);
    core.parts.benchmarks.attachNight(hash);
    assert.equal(history().length,1);
    const old = core.store.getSetting('academy.grades',[]);
    // Emulate a later failure for the same verified file, then reattach
    // the original overnight grade from before the manual comparison.
    const failed = structuredClone(result);
    for (const pair of failed.checks) pair.adapter=pair.stock;
    failed.setups.adapter=structuredClone(failed.setups.stock);
    failed.against.adapter={verdict:'unclear',gained:0,lost:0,p:1};
    // Even identical timestamps must resolve conservatively.
    const time = history()[0].at;
    const clock = t.mock.method(Date,'now',()=>time);
    try { assert.equal(save(failed).verdict,'unclear'); }
    finally { clock.mock.restore(); }
    const newest = history()[0].runId;
    core.store.setSetting('academy.grades',old);
    core.parts.benchmarks.attachNight(hash);
    assert.equal(history()[0].runId,newest);
    assert.equal((await call('POST',url,{brainId,strength:1,approve:true})).status,409);
  } finally {await rig.close();}
});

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
    run(1, {}, 'worse');
    assert.equal((await turn(1)).status, 409, 'a later loss overrides a previous win');
    assert.deepEqual((await call('GET', '/adapters')).body.adapters[0].versions[0].passed[id], [0.5]);
    run(1);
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

test('Academy imports only an intact recorded file, keeps the original and never activates it', async () => {
  const rig = await makeRig(), call = caller(rig);
  const previous = process.env.ATLAS_NO_OPEN;
  process.env.ATLAS_NO_OPEN = '1';
  try {
    const bytes = adapter(), sha256 = sha(bytes), file = 'qwen4-' + sha256 + '.gguf';
    const dir = path.join(rig.dir, 'academy'), full = path.join(dir, file);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(full, bytes);
    rig.core.store.setSetting('academy.adapters', [{
      file, sha256, mode: 'hybrid', at: Date.now(), ms: 123, before: .4, after: .3, initial: .5, final: .2,
      wins: 25, regressions: 7, tokens: 10998, heldTokens: 1792, cpu: 1400, gpu: 1400, card: 'RTX',
    }]);
    const post = (action: string, more = {}) => call('POST', '/academy/adapter', { action, sha256, ...more });
    const first = (await call('GET', '/academy')).body;
    assert.equal(first.adapters[0].path, full);
    assert.equal(first.adapters[0].imported, null);
    assert.equal((await post('show')).status, 200);
    assert.equal((await post('import')).status, 409);
    await call('POST', '/codeforge', { adapters: true });
    assert.equal((await post('show', { path: 'other' })).status, 400);
    assert.equal((await post('import', { sha256: 'f'.repeat(64) })).status, 404);
    fs.writeFileSync(full, adapter(2));
    assert.equal((await post('import')).status, 409);
    fs.writeFileSync(full, bytes);
    const result = await post('import');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.adapters[0].imported.active, []);
    assert.equal(result.body.adapters[0].imported.ref, rig.core.parts.adapters.view().adapters[0].id+'@1');
    assert.equal((await post('import')).status, 200);
    assert.equal((await call('GET','/adapters')).body.adapters.length, 1);
    assert.equal(sha(full), sha256);
    assert.deepEqual(rig.sup.started, []);
    rig.core.safety.setPin('4071');
    assert.equal((await post('show')).status, 423);
    assert.equal((await post('import')).status, 423);
  } finally {
    if (previous === undefined) delete process.env.ATLAS_NO_OPEN;
    else process.env.ATLAS_NO_OPEN = previous;
    await rig.close();
  }
});

test('comparison routes verify the local engine, stop safely and persist only complete scores for the exact strength', async () => {
  let rig = await makeRig(), call = caller(rig);
  let stall = true, wrong = false, released = 0;
  const edits = [['-','+'],['some','every'],['pop','shift'],['<=','<'],['0','1'],['||','??']];
  const scales:number[] = [];
  const server = http.createServer(async (req,res) => {
    if (req.url === '/lora-adapters') {
      const file = rig.core.parts.benchmarks.brain().row.config.loraPath;
      res.end(JSON.stringify([{id:0,path:wrong?'other':file}]));
      return;
    }
    if (stall) return;
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw), scale = body.lora[0].scale;
    assert.ok(body.grammar);
    if(body.max_tokens===128){
      res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'[1,2,3,4]'}}]}));
      return;
    }
    scales.push(scale);
    const i = Math.floor((scales.length-1)/4);
    const task = Math.floor((scales.length-1)/2);
    const content = task >= 44 ? freshReply(body.messages[0].content, !!scale) : task >= 32
      ? scale && body.messages[0].content.startsWith('Square each odd entry') ? '["odd","square"]' : '["abs"]'
      : task % 2
        ? JSON.stringify(scale && edits[i] ? {before:edits[i][0],after:edits[i][1]} : {before:'x',after:'y'})
        : JSON.stringify(Array(3).fill([0, [6,7,8,12,13,15].includes(i) ? 0 : []]));
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content}}]}));
  });
  try {
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const engineUrl = 'http://127.0.0.1:'+(server.address() as {port:number}).port;
    const {core,dir} = rig;
    core.engineInfo = async()=>({text:{backends:[{installed:true,backend:'cpu'}]}});
    core.governor.acquire = async()=>({brain:core.parts.benchmarks.brain(),engineUrl,release(){released++;}});
    const brainId=core.brains.add({name:'Coder',kind:'builtin-text',config:{modelPath:put(model())}}).row.id;
    await call('POST','/codeforge',{adapters:true});
    const a=(await bring(call,adapter())).body.added.id, ref=a+'@1';
    const start={action:'start',brainId,ref,strength:.75};
    const run=(body:object=start)=>call('POST','/benchmarks',body);
    const wait=async(phase:string)=>{
      for(let i=0;i<200;i++){
        const {body}=await call('GET','/benchmarks');
        if(body.current.phase===phase && (phase==='running'||!body.busy))return body;
        if(!body.busy)assert.fail(JSON.stringify(body.current));
        await sleep(15);
      }
      assert.fail('Timeout waiting for '+phase);
    };
    assert.equal((await run()).status,409);
    await call('POST','/codeforge',{benchmarks:true});
    assert.equal((await run({...start,ref:'other@1'})).status,400);
    assert.equal((await run({...start,extraArgs:[]})).status,400);
    assert.equal((await run()).status,200);
    await wait('running');
    assert.equal((await run()).status,409);
    assert.equal((await call('POST','/academy',{action:'start'})).status,409);
    await core.ownerSwitch.pause();
    assert.equal((await wait('stopped')).history.length,0);
    await core.ownerSwitch.resume();
    await run(); await wait('running');
    await call('POST','/codeforge',{benchmarks:false});
    assert.equal((await wait('stopped')).history.length,0);
    await call('POST','/codeforge',{benchmarks:true});
    wrong=true;
    await run();
    assert.equal((await wait('failed')).history.length,0);
    wrong=false; stall=false;
    await run();
    const out=await wait('done');
    assert.equal(released,4);
    const diagnostic=await run({...start,action:'diagnose'});
    assert.equal(diagnostic.body.current.total,256);
    const checked=await wait('done');
    assert.equal(checked.diagnostics[0].rows.length,32);
    assert.equal(checked.history.length,1);
    assert.equal(checked.history[0].runId,out.history[0].runId);
    assert.equal(core.parts.benchmarks.scoresFor(ref).length,1);
    assert.equal(out.history[0].ref,ref);
    assert.equal(out.history[0].examSeed,undefined);
    assert.equal(out.current.total,120);
    assert.equal(out.history[0].lora,undefined);
    assert.equal(out.history[0].against.adapter.verdict,'better');
    assert.equal(core.parts.adapters.academyEntry(sha(adapter())).result.adapter,8);
    assert.equal(scales.filter(n=>n===0).length,60);
    assert.equal(scales.filter(n=>n===.75).length,60);
    assert.equal(core.brains.get(brainId)!.row.config.lora,undefined);
    await rig.close();
    rig=await makeRig({dir}); call=caller(rig);
    assert.equal((await call('GET','/benchmarks')).body.diagnostics.length,1);
    const turn=(strength:number,approve?:boolean)=>call('POST','/adapters/'+a+'/1/on',{brainId,strength,approve});
    assert.equal((await turn(1,true)).status,409);
    assert.equal((await turn(.75)).status,400);
    assert.equal((await turn(.75,true)).status,200);
    assert.equal(rig.core.brains.get(brainId)!.row.config.lora.strength,.75);
    rig.core.safety.setPin('4071');
    assert.equal((await run()).status,423);
    await rig.close();
    const file=path.join(dir,'codeforge-comparisons.json');
    const reports=JSON.parse(fs.readFileSync(file,'utf8'));
    reports[0].checks[0].stock=true;
    fs.writeFileSync(file,JSON.stringify(reports));
    rig=await makeRig({dir}); call=caller(rig);
    assert.equal(rig.core.parts.benchmarks.scoresFor(ref).length,0);
  } finally {
    server.closeAllConnections(); server.close();
    await rig.close();
  }
});
