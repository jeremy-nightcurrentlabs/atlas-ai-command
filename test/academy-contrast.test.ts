import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {engine,interpreter} from '../src/core/academy/worker.ts';
import {firstChoice,features} from '../src/core/academy/night-worker.ts';

test('a repair compares only the first decision shared by the two prefixes',async t=>{
  assert.deepEqual(firstChoice([8,9,3,4],[8,9,2,1],0),{index:2,rejected:2});
  assert.deepEqual(firstChoice([8],[8,9],0),{index:1,rejected:9});
  assert.deepEqual(firstChoice([8,9],[8],0),{index:1,rejected:0});
  assert.throws(()=>firstChoice([8,9],[8,9],0));
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url:string,req:RequestInit)=>{
    const data=JSON.parse(String(req.body));
    if(url.endsWith('apply-template'))return Response.json({prompt:'P'});
    if(url.endsWith('tokenize')){
      if(data.content==='abcx') calls++;
      const ids=Array.from(data.content.replace('<|im_end|>','~'),(ch:any)=>ch.charCodeAt(0));
      return Response.json({tokens:ids});
    }
    assert.equal(data.content[0],80);
    return Response.json([{embedding:data.content.map((_:number,i:number)=>Array(2048).fill(i))}]);
  });
  const extract=await features('http://127.0.0.1',new AbortController().signal,true,true,true);
  const task={prompt:'demo',answer:'abcd',rejected:'abcx'};
  const result=await extract(0,false,false,task);
  assert.deepEqual(result.choice,{index:3,rejected:120});
  assert.equal(Buffer.from(result.x,'base64').readFloatLE(result.choice.index*2048*4),3);
  assert.equal((await extract(0,true,false,task)).choice,undefined);
  assert.equal(calls,1);
  const review={prompt:'demo',answer:'1',rejected:'3',baselineGap:0};
  assert.equal((await extract(0,false,false,review)).baselineGap,0);
  assert.equal((await extract(0,true,false,review)).baselineGap,undefined);
  assert.equal((await extract(0,false,false,{...review,answer:'10'})).baselineGap,undefined);
  const pair=await extract(1,false,false,{prompt:'demo',answer:'["max","9"]',rejected:'["min","8"]'});
  assert.deepEqual(pair.choice,{index:3,rejected:105});
  assert.deepEqual(pair.second,{index:8,rejected:56});
});

test('decision weights conserve example mass, pair gradients match finite differences and reload improves a held-out repair',t=>{
  const py=interpreter('.data/academy') || (process.platform==='win32'?'python':'python3');
  const run=spawnSync(py,['-I','-B','-c',`
import sys, pathlib, tempfile, base64
sys.path.insert(0,str(pathlib.Path('src/core/academy').resolve()))
import train, overnight as o
np=o.np
logits=np.array([1.,-2.,4.,-3.])
mass=np.exp(logits).sum()
o.calibrate_pair(logits,1,2,1.3)
assert abs(logits[1]-logits[2]-1.3)<1e-6
np.testing.assert_allclose(np.exp(logits).sum(),mass)
assert logits[0]==1 and logits[-1]==-3
for gap in [float('nan'),float('inf'),-100,False,None]:
    try: o.calibrate_pair(logits,1,2,gap)
    except ValueError: continue
    raise AssertionError('invalid engine score accepted')
assert o.validation_average(np.array([2.]*32+[4.]*4),[1]*36)==3
base=[dict(loss=.5,exact=2)]*8
worse=[dict(loss=.49,exact=2)]*4+[dict(loss=.504,exact=2)]*4
assert o.guarded_step(base,base,worse,.5,.497)
assert not o.guarded_step(base,base,worse,.5,.497,True)
assert not o.guarded_step(base,base,list(reversed(worse)),.5,.497,True)
targets=o.contrast_targets([dict(labels=[1,2,3],choice=dict(index=0,rejected=2),second=dict(index=2,rejected=4))])
assert targets.tolist()==[2,-1,4]
w=o.decision_weights([2,4],-np.log([.5,.999,.9,.8,.6,.05]))
assert w[0]>5*w[1]
np.testing.assert_allclose([w[:2].sum(),w[2:].sum()],[3,3],rtol=1e-6)
z=np.array([[.7,-.2,1.1],[1.,.1,.2],[-1000,1000,1.]])
g=np.zeros_like(z)
o.add_preference_gradient(g,z,np.array([0,1,1]),np.array([2,-1,0]),.4)
objective=lambda v:.4*np.logaddexp(0,v[0,2]-v[0,0])
for ij in np.ndindex(z.shape):
    e=np.zeros_like(z)
    e[ij]=1e-5
    assert abs(g[ij]-(objective(z+e)-objective(z-e))/2e-5)<1e-7
assert g[0,0]<0 and g[0,2]>0
for i,v in [(-1,2),(1,2),(0,-1),(0,o.VOCAB),(0,1),(0,False)]:
    try: o.contrast_targets([dict(labels=[1],choice=dict(index=i,rejected=v))])
    except ValueError: continue
    raise AssertionError('invalid pair accepted')
o.WIDTH=train.WIDTH=80
o.VOCAB=train.VOCAB=24
rng=np.random.default_rng(34)
centers=rng.standard_normal((4,o.WIDTH),dtype='f')
def example(i,paired=False):
    x=centers[i]+.04*rng.standard_normal(o.WIDTH,dtype='f')
    row=dict(labels=[i],x=base64.b64encode(x).decode())
    if paired: row['choice']=dict(index=0,rejected=i+4)
    return row
batch=[example(i%4,True) for i in range(64)]
valid=o.unpack([example(i%4) for i in range(48)])
mm=o.Matrix(sys.argv[1],pathlib.Path(sys.argv[2]))
head=np.zeros((o.VOCAB,o.WIDTH),dtype='f')
with tempfile.TemporaryDirectory() as folder:
    dest=pathlib.Path(folder)/'test.gguf'
    o.round_fit(mm,head,valid,batch,None,dest,325,.01,True,True)
    a,b=o.reload_adapter(dest)
    logit=valid[0]@a.astype('f').T@b.astype('f').T
    row=np.arange(len(logit))
    assert np.all(logit[row,valid[1]]>logit[row,valid[1]+4])
    assert np.any(b[4:8]!=0)
    assert not np.any(b[8:]!=0)
    # A review is a choice followed by its end marker. Exercise both
    # indexing and export for an entire batch, including a measured tie.
    batch2=[]
    for n in range(64):
        i=n%4
        states=np.stack([centers[i],-centers[i]])
        batch2.append(dict(labels=[i,9],choice=dict(index=0,rejected=i+4),
            x=base64.b64encode(states).decode(),baselineGap=-.25*i))
    o.round_fit(mm,head,valid,batch2,None,pathlib.Path(folder)/'review.gguf',325,.01,True,True)
`,process.env.ATLAS_SYNTHETIC_RTX==='1'?'rtx':'cpu',engine],{windowsHide:true,encoding:'utf8'});
  if(run.error && 'code' in run.error && run.error.code==='ENOENT')return t.skip('Python unavailable');
  if(/No module named 'numpy'/.test(run.stderr))return t.skip('NumPy unavailable');
  assert.ifError(run.error);
  assert.equal(run.status,0,run.stderr);
  const [row,review]=run.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(row.calibrated,0);
  assert.equal(review.calibrated,64);
  assert.equal(review.preferences,64);
  assert.ok(review.final<review.initial);
  assert.equal(row.preferences,64);
  assert.ok(row.after<row.previous);
});
