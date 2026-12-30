import test from 'node:test';
import assert from 'node:assert/strict';
import { attempts, optimize, probability, questions } from '../src/core/academy/deep.ts';
import { diagnosticCases } from '../src/core/academy/diagnostic.ts';
import { subjectsFor, topics, type Goal } from '../src/core/academy/goals.ts';
import { probe } from '../src/core/academy/probes.ts';
import { spawnSync } from 'node:child_process';
import { interpreter } from '../src/core/academy/worker.ts';

const seeds = [...Array.from({ length: 32 }, (_, i) => i), 0x12345678, 0x80000000, 0xffffffff];
const instruction = (q: ReturnType<typeof questions>[number]) => q.prompt.split('\nxs = ')[0];

test('layer checks reserve four families per subject and never reuse a fitting or practice family', async () => {
  for (const seed of seeds) {
    const training = questions(seed, false), validation = questions(seed, true);
    assert.equal(training.length, 16);
    assert.equal(validation.length, 32);
    const practice = new Set<string>();
    await probe(seed, 10, async prompt => {
      practice.add(prompt.split('\nSolve separately')[0]);
      return '{"answers":[0,0,0,0]}';
    }, new AbortController().signal, () => {});
    assert.equal(practice.size, 16);
    assert.deepEqual(new Set(training.map(instruction)), practice);
    const mixed = questions(seed, true, 'fullstack').filter(q => !q.topic);
    assert.deepEqual(new Set(mixed.map(instruction)), new Set(validation.map(instruction)));
    for (let subject = 0; subject < 4; subject++) {
      const held = validation.filter(q => q.subject === subject);
      const families = new Set(held.map(instruction));
      assert.equal(families.size, 4);
      for (const family of families) {
        assert.ok(!practice.has(family));
        assert.deepEqual(held.filter(q => instruction(q) === family).map(q => q.label).sort(), ['A', 'B']);
      }
    }
  }
});

test('web runs halve each general subject and use only the selected web topics', () => {
  const goals: Goal[] = ['fullstack', 'frontend', 'backend', ['react'], ['data', 'ai', 'design', 'node']];
  for (const held of [false, true]) {
    const original = questions(17, held);
    for (const goal of ['general', 'ai', ['ai']] as Goal[]) assert.deepEqual(questions(17, held, goal), original);
    for (const goal of goals) {
      const web = subjectsFor(goal).filter(t => t !== 'ai');
      const rows = questions(17, held, goal);
      assert.equal(rows.length, original.length);
      assert.deepEqual(rows, questions(17, held, goal));
      for (let subject = 0; subject < 4; subject++) {
        const general = rows.filter(q => q.subject === subject);
        assert.equal(general.map(q => q.label).sort().join(''), held ? 'AABB' : 'AB');
        assert.ok(general.every(q => !q.topic && original.some(r => instruction(r) === instruction(q))));
      }
      const reviews = rows.filter(q => q.topic);
      assert.equal(reviews.length, rows.length / 2);
      assert.deepEqual(new Set(reviews.map(q => q.topic)), new Set(web));
      for (const q of reviews) assert.equal(q.topic, web[q.subject - 4]);
    }
  }
});

test('layer answer positions are reproducible, balanced and shuffled independently between splits', () => {
  const patterns = Array.from({ length: 4 }, () => new Map<string, Set<string>>());
  for (const seed of seeds) {
    const training = questions(seed, false), validation = questions(seed, true);
    assert.deepEqual(questions(seed, true), validation);
    assert.deepEqual(questions(seed, false), training);
    for (const [subject, byFit] of patterns.entries()) {
      const labels = (rows: typeof training) => rows.filter(q => q.subject === subject).map(q => q.label).join('');
      const fit = labels(training), held = labels(validation);
      assert.equal([...fit].sort().join(''), 'AABB');
      assert.equal([...held].sort().join(''), 'AAAABBBB');
      if (!byFit.has(fit)) byFit.set(fit, new Set());
      byFit.get(fit)!.add(held.slice(0, fit.length));
    }
  }
  for (const byFit of patterns) {
    assert.ok(byFit.size > 1);
    // The first four validation labels used to copy the fitting labels.
    assert.ok([...byFit.values()].some(orders => orders.size > 1));
  }
});

test('layer inputs are unique and choices match the reference with a plausible alternative', () => {
  for (const seed of seeds) {
    const cases = diagnosticCases((seed ^ 0x7103fcda) >>> 0);
    const seen = new Set<string>();
    for (const q of [...questions(seed, false), ...questions(seed, true)]) {
      const family = cases.slice(8 * q.subject, 8 * q.subject + 8).find(f => f.instruction === instruction(q));
      assert.ok(family);
      const [xs, , a, b] = q.prompt.split('\nxs = ')[1].split('\n');
      assert.ok(!seen.has(xs));
      seen.add(xs);
      const index = family.inputs.findIndex(input => JSON.stringify(input) === xs);
      assert.ok(index >= 0);
      const choices = [Number(a.slice(3)), Number(b.slice(3))];
      assert.ok(choices.every(Number.isSafeInteger));
      const [correct, other] = q.label === 'A' ? choices : choices.reverse();
      // JavaScript formats -0 as 0 in the question.
      assert.equal(String(correct), String(family.expected[index]));
      assert.notEqual(other, correct);
      const alternatives = family.expected.filter(n => n !== correct);
      const similar = family.expected.filter((n, i) =>
        n !== correct && family.inputs[i].length === family.inputs[index].length);
      const candidates = similar.length ? similar : alternatives;
      if (candidates.length) {
        assert.ok(candidates.includes(other));
        assert.equal(Math.abs(other - correct), Math.min(...candidates.map(n => Math.abs(n - correct))));
      } else assert.equal(Math.abs(other - correct), 1);
    }
  }
});

test('coordinate search learns signed coefficients, an unchanged model keeps the output checkpoint', async () => {
  let n=0;
  const result=await optimize(45,async(_,s)=>.9-.2*Math.abs(s[0]-.125)-.1*Math.abs(s[1]+.25)-.3*Math.abs(s[2]),
    i=>assert.equal(i,++n));
  assert.equal(n,attempts);
  assert.ok(result.kept);
  assert.deepEqual(result.scales,[.125,-.25,0]);
  assert.deepEqual(result.after?.correct,[8,8,8,8]);
  assert.equal((await optimize(45,async()=>.6,()=>{})).kept,false);
  await assert.rejects(optimize(45,async()=>NaN,()=>{}),/probability/);
});

test('one subject regression vetoes improved aggregate layer loss', async () => {
  const held = new Set(questions(2,true).map(q=>q.prompt));
  const result = await optimize(2,async(q,s)=>{
    if (held.has(q.prompt) && q.subject===2 && s[0]>0) return .49;
    return .52+s[0];
  },()=>{});
  assert.ok(result.after!.loss < result.before!.loss);
  assert.equal(result.kept,false);
});

test('web scores alone can drive a gain within the original coordinate search budget', async () => {
  const train = questions(73, false, 'frontend'), held = questions(73, true, 'frontend');
  const calls: string[] = [];
  const result = await optimize(73, async (q, s) => {
    calls.push(q.prompt);
    return q.topic ? .5 - s[1] : .7;
  }, n => assert.equal(n, calls.length), 'frontend');
  assert.equal(calls.length, attempts);
  assert.deepEqual(calls, [...Array(13).fill(train), held, held].flat().map(q => q.prompt));
  assert.deepEqual(result.scales, [0, -.25, 0]);
  assert.ok(result.kept);
  assert.deepEqual(result.subjects, ['Python tracing', 'JavaScript tracing', 'SQL results', 'Algorithm edge cases',
    topics.design, topics.react]);
  assert.deepEqual(result.before?.correct, [4, 4, 4, 4, 0, 0]);
  assert.deepEqual(result.after?.correct, [4, 4, 4, 4, 8, 8]);
});

test('mixed validation vetoes a lost subject or increased loss in either half despite a large overall gain', async () => {
  const held = new Set(questions(23, true, 'fullstack').map(q => q.prompt));
  for (const web of [false, true]) {
    for (const accuracy of [false, true]) {
      const subject = web ? 7 : 2;
      const result = await optimize(23, async (q, s) => {
        if (!held.has(q.prompt) || !s[0]) return .6 + s[0];
        if (accuracy) return q.subject === subject ? .49 : .85;
        return Boolean(q.topic) === web ? .58 : .85;
      }, () => {}, 'fullstack');
      assert.ok(result.after!.loss + .005 < result.before!.loss);
      if (accuracy) assert.equal(result.after!.correct[subject], 0);
      else assert.deepEqual(result.after!.correct, result.before!.correct);
      assert.equal(result.kept, false);
    }
  }
});

test('mixed search skips verification without improvement and rejects invalid web probabilities', async () => {
  let calls = 0;
  const result = await optimize(11, async () => .6, n => { calls = n; }, ['data']);
  assert.equal(calls, 13 * 16);
  assert.equal(result.kept, false);
  assert.equal(result.before, undefined);
  await assert.rejects(optimize(11, async q => q.topic ? 1.01 : .6, () => {}, 'backend'), /probability/);
});

test('local confidence accepts raw vocabulary scores but never normalizes a partial choice to certainty', async t=>{
  const signal = new AbortController().signal;
  const q = questions(3,false)[0];
  let top: unknown = [{token:'A',prob:.2},{token:'B',prob:.6}];
  t.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    assert.deepEqual(body.lora.map((l:any)=>l.scale),[1,.125,0,-.25]);
    return Response.json({choices:[{message:{content:'A'},logprobs:{content:[{top_probs:top}]}}]});
  });
  const ask = (label: 'A' | 'B', url = 'http://127.0.0.1:9876') => probability(url,{...q,label},[.125,0,-.25],signal);
  assert.ok(Math.abs(await ask('B') - .75) < 1e-6);
  top = [{token:'other',prob:.7}, {token:'B',prob:.02}, {token:'A',prob:.08}];
  assert.ok(Math.abs(await ask('A') - .8) < 1e-6);
  top = [{token:'A',prob:.25}, {token:'B',prob:0}];
  assert.equal(await ask('A'), 1);
  for (const incomplete of [
    [{token:'A',prob:.25}], [{token:'B',prob:.25}, {token:'other',prob:.75}],
    [{token:'A',prob:.998}], [{token:'A',prob:.5}, {token:'A',prob:.5}],
    [{token:'A',prob:.25}, {token:'B'}], [{token:'A',prob:1}, {token:'B',prob:null}],
    [{token:'A',prob:0}, {token:'B',prob:0}], [{token:'A',prob:.9}, {token:'B',prob:.2}], [],
  ]) {
    top = incomplete;
    await assert.rejects(ask('A'), /Invalid choice scores/);
    await assert.rejects(ask('B'), /Invalid choice scores/);
  }
  for (const prob of [1, .999999]) {
    top = [{token:'A',prob}];
    assert.equal(await ask('A'), 1);
    assert.equal(await ask('B'), 0);
  }
  await assert.rejects(ask('B','http://example.com'),/Local/);
});

test('SVD reconstructs a known low-rank matrix and packs negative layer scales with the original head', t=>{
  const python=interpreter('.data/academy') || (process.platform==='win32'?'python':'python3');
  const r=spawnSync(python,['-I','-B','-c',`
import sys, pathlib, tempfile, hashlib, io, contextlib, json
sys.path.insert(0,str(pathlib.Path('src/core/academy').resolve()))
import deep, train
np=deep.np
rng=np.random.default_rng(2026)
w=rng.normal(size=(32,8)) @ rng.normal(size=(8,64))
a,b=deep.direction(w,23)
assert np.linalg.norm(b.astype('f')@a.astype('f')-w)/np.linalg.norm(w) < .001
deep.ROWS=32
deep.COLS=64
train.WIDTH=64
train.VOCAB=32
with tempfile.TemporaryDirectory() as d:
    root=pathlib.Path(d)
    head=root/'original.gguf'
    head.write_bytes(train.encode(a,b))
    name='blk.35.attn_output.weight'
    (root/'35.gguf').write_bytes(train.encode_pairs([(name,a,b)]))
    log=io.StringIO()
    with contextlib.redirect_stdout(log):
        deep.pack(head,root,[0,-.125,0])
    packed=(root/'selected.gguf').read_bytes()
    assert packed == train.encode_pairs([('output.weight',a,b),(name,a,-.125*b)])
    assert hashlib.sha256(packed).hexdigest()==json.loads(log.getvalue())['sha256']
    assert head.read_bytes()==train.encode(a,b)
    try:
        deep.pack(head,root,[0,10,0])
        raise AssertionError()
    except ValueError:
        pass
`],{encoding:'utf8',windowsHide:true});
  if (r.error && 'code' in r.error && r.error.code==='ENOENT') return t.skip('Python unavailable');
  if (/No module named 'numpy'/.test(r.stderr)) return t.skip('NumPy unavailable. GitHub\'s tests on Linux have it.');
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr);
});
