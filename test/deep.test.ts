import test from 'node:test';
import assert from 'node:assert/strict';
import { attempts, optimize, probability, questions } from '../src/core/academy/deep.ts';
import { spawnSync } from 'node:child_process';
import { interpreter } from '../src/core/academy/worker.ts';

test('layer fitting and selection are balanced and use distinct inputs', () => {
  for (let seed=0;seed<32;seed++) {
    const training=questions(seed,false), validation=questions(seed,true);
    assert.equal(new Set([...training,...validation].map(q=>q.prompt)).size,48);
    for (let i=0;i<4;i++) for (const label of ['A','B']) {
      assert.equal(training.filter(q=>q.subject===i && q.label===label).length,2);
      assert.equal(validation.filter(q=>q.subject===i && q.label===label).length,4);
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
