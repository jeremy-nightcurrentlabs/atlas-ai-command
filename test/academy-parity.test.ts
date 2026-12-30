// Opt in with ATLAS_TEST_WEB_MODEL, ATLAS_TEST_WEB_ADAPTER (absolute paths)
// and ATLAS_TEST_WEB_DIGEST. Use an output-only checkpoint, before layer tuning.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { repairGap, review } from '../src/core/academy/feedback.ts';
import { layerWeb } from '../src/core/academy/layer-web.ts';
import { checkedFile, MODEL, verifyBase } from '../src/core/academy/night-worker.ts';
import { engine, interpreter } from '../src/core/academy/worker.ts';
import { readParts } from '../src/core/engines/gguf.ts';
import { engineAuth, newEngineKey } from '../src/core/engines/key.ts';
import { verifyLoaded } from '../src/core/parts/benchmarks.ts';

const model = process.env.ATLAS_TEST_WEB_MODEL;
const adapter = process.env.ATLAS_TEST_WEB_ADAPTER;
const digest = process.env.ATLAS_TEST_WEB_DIGEST;
const template = { chat_template_kwargs: { enable_thinking: false } };
type Post = (route: string, body: object) => Promise<any>;
type Context = { ids: number[]; bos: boolean; x: number[]; prefixOnly:number[]; suffixDrift: number; alternateDrift:number };
type Projection = { norm: number; base: number; shift: number; calibrated: number | null };

// Independent reader for just two output rows. Use the actual exported F16
// factors, raw final activations and GGUF offsets, without trainer rescaling.
const projection = `
import json, sys
import pathlib
sys.path.insert(0,str(pathlib.Path('src/core/academy').resolve()))
from overnight import calibrate_pair, np
job = json.load(sys.stdin)
q8 = np.dtype([('d','<f2'), ('q','i1',(32,))])
head = np.memmap(sys.argv[1], mode='r', dtype=q8, offset=job['head'], shape=(248320,64))
a = np.memmap(sys.argv[2], mode='r', dtype='<f2', offset=job['a'], shape=(8,2048)).astype('d')
b = np.memmap(sys.argv[2], mode='r', dtype='<f2', offset=job['b'], shape=(248320,8))
results = []
for row in job['rows']:
    ids = row['tokens']
    x = np.asarray(row['x'], dtype='<f4').astype('d')
    blocks = head[ids]
    w = (blocks['d'].astype('d')[:,:,None] * blocks['q']).reshape(2,2048)
    u = b[ids].astype('d')
    base = (w[0] - w[1]) @ x
    shift = ((u[0] - u[1]) @ (a @ x)) * (job['alpha'] / 8)
    calibrated = None
    if row.get('gap') is not None:
        scores = np.r_[w @ x, 0.].astype('f')
        calibrate_pair(scores, 0, 1, row['gap'])
        calibrated = float(scores[0]-scores[1])
    results.append(dict(norm=float(np.linalg.norm(x)), base=float(base), shift=float(shift), calibrated=calibrated))
print(json.dumps(results, allow_nan=False))
`;

async function serve<T>(file: string, key: string, args: string[], signal: AbortSignal,
  use: (url: string, post: Post) => Promise<T>) {
  signal.throwIfAborted();
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address === 'object');
  const url = 'http://127.0.0.1:' + address.port;
  socket.close();
  await once(socket, 'close');
  const server = spawn(path.join(engine, 'llama-server.exe'), [
    '-m', file, '--host', '127.0.0.1', '--port', String(address.port), '--api-key-file', key,
    '-c', '4096', '-np', '1', '--no-webui', '--jinja', '--cache-ram', '0',
    '--moe-cache-fit', '--fit', 'on', '--fit-target', '1792', '--load-mode', 'mmap', ...args,
  ], { windowsHide: true, stdio: 'ignore', signal });
  let failed: Error | undefined;
  server.on('error', e => { failed = e; });
  const closed = new Promise<void>(resolve => server.once('close', () => resolve()));
  const post: Post = async (route, body) => {
    const reply = await fetch(url + route, {
      method: 'POST', redirect: 'error', headers: { ...engineAuth(), 'Content-Type': 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]), body: JSON.stringify(body),
    });
    assert.ok(reply.ok, route + ' returned HTTP ' + reply.status);
    return reply.json();
  };
  try {
    for (;;) {
      signal.throwIfAborted();
      if (failed) throw failed;
      assert.equal(server.exitCode, null, 'Disposable llama-server exited during startup');
      const health = await fetch(url + '/health', { headers: engineAuth(), redirect: 'error', signal }).catch(() => undefined);
      await health?.body?.cancel();
      if (health?.ok) break;
      await wait(500, undefined, { signal });
    }
    return await use(url, post);
  } finally {
    if (server.exitCode === null && !server.killed) server.kill();
    await closed;
  }
}

async function tokenize(post: Post, content: string, add_special = false): Promise<number[]> {
  const { tokens } = await post('/tokenize', { content, parse_special: true, add_special });
  assert.ok(Array.isArray(tokens) && tokens.length && tokens.every(id => Number.isInteger(id) && id >= 0 && id < 248320));
  return tokens;
}

async function render(post: Post, messages: object[]) {
  const { prompt } = await post('/apply-template', { messages, ...template, add_generation_prompt: true });
  assert.ok(typeof prompt === 'string' && prompt.length);
  return prompt;
}

// Prefer raw pre-sampling log probabilities from the greedy request. Some
// builds omit the runner-up. In that case obtain BOTH sides at unit temperature
// with the same two-token grammar. Its normalizer cancels in log(p0/p1).
function gap(top: any, pair: string, probabilities: boolean): number | undefined {
  if (!Array.isArray(top)) return;
  const logs = Array.from(pair, token => {
    const matches = top.filter(row => row.token === token);
    if (matches.length !== 1) return NaN;
    const { prob, logprob } = matches[0];
    if (probabilities) return Number.isFinite(prob) && prob > 0 && prob <= 1 ? Math.log(prob) : NaN;
    return Number.isFinite(logprob) && logprob <= 0 && logprob > -100 ? logprob : NaN;
  });
  if (logs.every(Number.isFinite)) return logs[0] - logs[1];
}

test('Academy output GGUF reproduces local llama greedy token gap shifts', {
  skip: !adapter && !digest,
}, async t => {
  assert.ok(model && path.isAbsolute(model), 'Set ATLAS_TEST_WEB_MODEL to an absolute path');
  assert.ok(adapter && path.isAbsolute(adapter), 'Set ATLAS_TEST_WEB_ADAPTER to an absolute path');
  assert.ok(digest && /^[0-9a-f]{64}$/.test(digest), 'Set ATLAS_TEST_WEB_DIGEST to the checkpoint SHA-256');
  const file = path.resolve(adapter);
  const check = () => assert.equal(checkedFile(path.dirname(file), digest), file, 'Expected qwen4-<digest>.gguf');
  check();
  const info = readParts(file);
  assert.equal(info.meta.get('general.type'), 'adapter');
  assert.equal(info.meta.get('codeforge.base_sha256'), MODEL);
  assert.equal(info.meta.get('general.architecture'), 'qwen4exp');
  assert.equal(info.meta.get('adapter.type'), 'lora');
  const alpha = info.meta.get('adapter.lora.alpha');
  assert.equal(alpha, 8);
  assert.equal(info.parts.length, 2, 'Use an output-only Academy adapter. Internal layers change the hidden states.');
  function offset(suffix: string, dims: number[]) {
    const p = info.parts.find(x => x.name === 'output.weight.lora_' + suffix);
    assert.ok(p && p.kind === 'F16' && p.at + 2 * dims[0] * dims[1] <= info.fileBytes);
    assert.deepEqual(p.dims, dims);
    return p.at;
  }
  const a = offset('a', [2048, 8]), b = offset('b', [8, 248320]);
  const python = interpreter('.data/academy');
  assert.ok(python, 'Set ATLAS_ACADEMY_PYTHON to a Python with NumPy');
  const signal = AbortSignal.timeout(12 * 60_000);
  await verifyBase(model, signal);
  const base = readParts(model);
  const output = base.parts.find(p => p.name === 'output.weight');
  assert.ok(output && output.kind === 'Q8_0' && output.dims.join() === '2048,248320');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'academy-parity-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4 }));
  const key = path.join(temp, 'test.key');
  newEngineKey(key);

  // Only the layer FIT split. Exercise letters and digits, once each per topic.
  const seen = new Set<string>();
  const tasks = layerWeb(4201, false, ['design', 'react', 'node', 'data']).map(q => {
    const numeric = seen.has(q.topic);
    seen.add(q.topic);
    const pair = numeric ? '01' : 'AB';
    const content = numeric ? q.prompt.replace('only A or B.', 'only 0 or 1.').replace('\nA: ', '\n0: ').replace('\nB: ', '\n1: ') : q.prompt;
    return { name: q.topic + '-' + pair, pair, messages: [{ role: 'user', content }] };
  });
  assert.equal(tasks.length, 8);
  for (const [i,topic] of (['design','react','node','data'] as const).entries()) {
    for (const serial of [303+i,384+i]) {
      const r=review(topic,serial,i);
      tasks.push({name:topic+'-review-'+serial,pair:r.answer+r.rejected,messages:[{role:'user',content:r.prompt}]});
    }
  }
  const samples = await serve(model, key, ['--embeddings', '--pooling', 'none', '--embd-normalize', '-1', '-b', '1024', '-ub', '1024'],
    signal, async (_, post) => {
      const samples = [];
      for (const task of tasks) {
        const prompt = await render(post, task.messages);
        const plain = await tokenize(post, prompt), special = await tokenize(post, prompt, true);
        const tokens = [];
        for (const letter of task.pair) {
          const ids = await tokenize(post, letter);
          assert.equal(ids.length, 1, 'Expected single-token alternatives');
          assert.deepEqual(await tokenize(post, prompt + letter), [...plain, ids[0]], 'Merged answer boundary');
          tokens.push(ids[0]);
        }
        assert.notEqual(tokens[0], tokens[1]);
        const prefixes = [plain];
        if (special.join() !== plain.join()) {
          assert.deepEqual(special, [base.meta.get('tokenizer.ggml.bos_token_id'), ...plain], 'Unexpected special-token policy');
          prefixes.push(special);
        }
        const contexts: Context[] = [];
        for (const ids of prefixes) {
          // Match teacher forcing, including the answer but reading the row
          // immediately BEFORE it. Passing IDs prevents a second BOS insertion.
          async function vector(content: number[]): Promise<number[]> {
            const [reply] = await post('/embeddings', { content, embd_normalize: -1 });
            assert.equal(reply?.embedding?.length, content.length);
            const x = reply.embedding[ids.length - 1];
            assert.ok(Array.isArray(x) && x.length === 2048 && x.every(Number.isFinite));
            return x;
          }
          const x = await vector([...ids, tokens[0]]);
          const prefixOnly = await vector(ids);
          const suffixDrift = Math.hypot(...x.map((v, i) => v - prefixOnly[i])) / Math.hypot(...prefixOnly);
          assert.ok(Number.isFinite(suffixDrift), 'Invalid prefix embedding norm');
          const alternative = await vector([...ids,tokens[1]]);
          const alternateDrift=Math.hypot(...x.map((v,i)=>v-alternative[i]))/Math.hypot(...x);
          contexts.push({ids,bos:ids !== plain,x,prefixOnly,suffixDrift,alternateDrift});
        }
        samples.push({ ...task, prompt, tokens, contexts });
      }
      return samples;
    });

  check();
  const observed = await serve(model, key, ['--lora', /[",]/.test(file) ? '"' + file.replaceAll('"', '""') + '"' : file],
    signal, async (url, post) => {
      await verifyLoaded(url, file, signal);
      const rows = [];
      for (const [i, sample] of samples.entries()) {
        const { name, messages, pair, prompt, contexts, tokens } = sample;
        assert.equal(await render(post, messages), prompt, 'Chat template changed');
        for (const ctx of contexts) assert.deepEqual(await tokenize(post, prompt, ctx.bos), ctx.ids);
        for (const [j, label] of Array.from(pair).entries()) assert.deepEqual(await tokenize(post, label), [tokens[j]]);
        async function ask(scale: number, measure: boolean) {
          const r = await post('/v1/chat/completions', {
            ...template, messages, grammar: 'root ::= [' + pair + ']', max_tokens: 2,
            seed: 4201, cache_prompt: false, stream: false, lora: [{ id: 0, scale }],
            temperature: measure ? 1 : 0, top_k: 0, top_p: 1, min_p: 0, repeat_penalty: 1,
            logprobs: true, top_logprobs: 64, post_sampling_probs: measure,
          });
          const c = r.choices?.[0], text = c?.message?.content;
          assert.ok(c?.finish_reason === 'stop' && typeof text === 'string' && text.length === 1 && pair.includes(text));
          assert.ok(!c.message.reasoning_content?.trim() && !c.message.thinking?.trim());
          const context = contexts.find(ctx => ctx.ids.length === r.usage?.prompt_tokens);
          assert.ok(context, `${name}: chat prompt tokens ${r.usage?.prompt_tokens}, expected ${contexts.map(ctx => ctx.ids.length).join(' or ')}`);
          const first = c.logprobs?.content?.[0];
          assert.equal(first?.token, text, 'Unexpected token preceding the decision');
          return { context, text, value: gap(measure ? first.top_probs : first.top_logprobs, pair, measure) };
        }
        const order = i % 2 ? [1, 0] : [0, 1];
        const greedy = [];
        for (const scale of order) greedy[scale] = await ask(scale, false);
        const context = greedy[0].context;
        const fallback = greedy.some(g => g.value === undefined);
        const values: number[] = [];
        for (const scale of order) {
          const g = greedy[scale], result = fallback ? await ask(scale, true) : g;
          assert.ok(g.context === context && result.context === context, 'Prompt context changed between requests');
          const value = result.value;
          assert.ok(value !== undefined && Number.isFinite(value), name + ': missing reliable probabilities for both tokens');
          assert.ok(Math.abs(value) < .02 || g.text === pair[Number(value < 0)], name + ': probabilities disagree with greedy token');
          values[scale] = value;
        }
        // Separate four-way stock request as used by real feedback. Do not
        // calibrate with either response under test, particularly the adapter.
        const gapMeasurement=/^[0-3]{2}$/.test(pair) ?
          await repairGap(url,messages[0].content,pair[0],pair[1],signal) : undefined;
        rows.push({ name, tokens, context, gapMeasurement, fallback, greedy: greedy.map(g => g.text).join('→'), values });
      }
      await verifyLoaded(url, file, signal);
      return rows;
    });
  check();
  const job = { head: output.at, a, b, alpha, rows: observed.flatMap(r=>[r.context.x,r.context.prefixOnly].map(x=>({tokens:r.tokens,x,gap:r.gapMeasurement}))) };
  const result = spawnSync(python, ['-I', '-B', '-c', projection, model, file], {
    input: JSON.stringify(job), encoding: 'utf8', windowsHide: true, timeout: 60_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  check();
  const expected: Projection[] = JSON.parse(result.stdout);
  assert.equal(expected.length, observed.length*2);
  const calibratedErrors:number[]=[];
  const shifts = observed.map((row, i) => {
    const { norm, base, shift } = expected[2*i];
    const prefix=expected[2*i+1];
    assert.ok(norm > 0 && [norm, base, shift].every(Number.isFinite));
    const [stock, adapted] = row.values, actual = adapted - stock;
    const measured=expected[2*i].calibrated;
    if (measured!==null) {
      assert.ok(Math.abs(measured-stock)<.05,'Calibrated stock gap disagrees with the live engine');
      calibratedErrors.push(adapted-measured-shift);
    }
    t.diagnostic(JSON.stringify({ name: row.name, tokens: row.tokens, extraBos: row.context.bos,
      calibrated:measured,noSuffix:prefix.base,alternateDrift:row.context.alternateDrift,
      promptTokens: row.context.ids.length, norm, suffixDrift: row.context.suffixDrift,
      greedy: row.greedy, unitTemperatureFallback: row.fallback,
      python: [base, base + shift], llama: row.values, expectedShift: shift, observedShift: actual }));
    return { base, baseError: stock - base, shift, actual, error: actual - shift };
  });
  t.diagnostic(JSON.stringify({prefixOnlyRMSE:Math.sqrt(observed.reduce((s,r,i)=>s+(r.values[0]-expected[2*i+1].base)**2,0)/observed.length)}));
  const rms = (key: keyof typeof shifts[number]) => Math.sqrt(shifts.reduce((s, r) => s + r[key] ** 2, 0) / shifts.length);
  const reversed = shifts.filter(r => r.actual * r.shift < 0 && Math.min(Math.abs(r.actual), Math.abs(r.shift)) > .05);
  const slope = (key: 'base' | 'shift') => {
    const energy = shifts.reduce((s, r) => s + r[key] ** 2, 0);
    return energy ? shifts.reduce((s, r) => s + r[key] * (key === 'base' ? r.base + r.baseError : r.actual), 0) / energy : null;
  };
  t.diagnostic(JSON.stringify({ stockGapRMSE: rms('baseError'), expectedShiftRMS: rms('shift'),
    observedShiftRMS: rms('actual'), shiftRMSE: rms('error'), materialReversals: reversed.length,
    stockScale: slope('base'), adapterScale: slope('shift') }));
  // Raw Q8_0 GEMM can differ across backends. Most of that error cancels
  // in the paired change. Allow an absolute noise floor plus relative error.
  assert.equal(reversed.length, 0, 'Material reversal of a predicted adapter shift');
  assert.ok(rms('shift') < .01 || rms('actual') > 1e-6, 'Adapter scale changed but every measured gap stayed fixed');
  assert.ok(rms('error') <= .035 + .35 * rms('shift'), 'Adapter gap shifts differ materially from the exported head');
  // The raw projection is an approximation. Retain the drift diagnostic
  // and explicitly test the measured baseline used for repair feedback.
  if (rms('baseError') > .35 + .08 * rms('base'))
    t.diagnostic('Raw stock projection differs from inference. Use live scoring for checkpoint decisions.');
  assert.equal(calibratedErrors.length,12,'Missing measured review odds');
  const calibratedRMSE = Math.sqrt(calibratedErrors.reduce((s,v)=>s+v*v,0)/calibratedErrors.length);
  t.diagnostic(JSON.stringify({calibratedPairs:calibratedErrors.length,calibratedRMSE}));
  assert.ok(calibratedRMSE<=.05,'Calibrated adapter gap differs from actual inference');
  if (rms('shift') < .035) t.diagnostic('Small adapter signal: agreement within the noise floor is inconclusive.');
});
