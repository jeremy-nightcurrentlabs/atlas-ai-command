import test from 'node:test';
import assert from 'node:assert/strict';
import { attempts, optimize, probability, questions } from '../src/core/academy/deep.ts';
import { diagnosticCases } from '../src/core/academy/diagnostic.ts';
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

test('local confidence uses relative A/B mass and rejects missing evidence', async t=>{
  const signal = new AbortController().signal;
  const q = {...questions(3,false)[0],label:'B' as const};
  let top = [{token:'A',prob:.2},{token:'B',prob:.6}];
  t.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    assert.deepEqual(body.lora.map((l:any)=>l.scale),[1,.125,0,-.25]);
    return Response.json({choices:[{message:{content:'A'},logprobs:{content:[{top_probs:top}]}}]});
  });
  const ask=(url='http://127.0.0.1:9876')=>probability(url,q,[.125,0,-.25],signal);
  assert.ok(Math.abs(await ask()-.75)<1e-6);
  top=[];
  await assert.rejects(ask(),/Invalid/);
  await assert.rejects(ask('http://example.com'),/Local/);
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
