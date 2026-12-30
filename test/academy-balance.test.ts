import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { interpreter, engine } from '../src/core/academy/worker.ts';

test('balanced fitting on synthetic features improves held-out predictions and reloads exported weights',t=>{
  const py = interpreter('.data/academy') || (process.platform === 'win32' ? 'python' : 'python3');
  const result = spawnSync(py,['-I','-B','-c',`
import base64, pathlib, sys, tempfile
sys.path.insert(0,str(pathlib.Path('src/core/academy').resolve()))
import overnight as o, train
np = o.np
np.testing.assert_allclose(np.add.reduceat(o.example_weights([2,8,20]),[0,2,10]),[10,10,10],rtol=1e-6)
ref = [dict(loss=.5,exact=3)] * 4
assert o.guarded_step(ref,ref,ref,.6,.5)
for change in [dict(loss=.4,exact=2),dict(loss=.506,exact=4)]:
    assert not o.guarded_step(ref,ref,[change]+ref[1:],.6,.5)
o.WIDTH = train.WIDTH = 96
o.VOCAB = train.VOCAB = 48
rng = np.random.default_rng(601)
centers = rng.standard_normal((6,o.WIDTH),dtype='f')
def example(length):
    ids = rng.integers(0,6,length)
    x = centers[ids] + .08 * rng.standard_normal((length,o.WIDTH),dtype='f')
    return dict(labels=ids.tolist(),x=base64.b64encode(x).decode())
valid = o.unpack([example(6) for _ in range(48)])
batch = [example(4 + 8*(j%4)) for j in range(64)]
head = rng.standard_normal((o.VOCAB,o.WIDTH),dtype='f') * .003
mm = o.Matrix(sys.argv[1],pathlib.Path(sys.argv[2]))
with tempfile.TemporaryDirectory() as d:
    src = None
    for i in range(2):
        dest = pathlib.Path(d)/('balanced%d.gguf'%i)
        o.round_fit(mm,head,valid,batch,src,dest,501+i,.0015,True)
        src = dest
`,process.env.ATLAS_SYNTHETIC_RTX==='1'?'rtx':'cpu',engine],{windowsHide:true,encoding:'utf8'});
  if (result.error && 'code' in result.error && result.error.code==='ENOENT') return t.skip('Python unavailable');
  assert.ifError(result.error);
  if (/No module named 'numpy'/.test(result.stderr)) return t.skip('NumPy unavailable. GitHub\'s tests on Linux have it.');
  assert.equal(result.status,0,result.stderr);
  const rows = result.stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s));
  assert.equal(rows.length,2);
  for (const row of rows) {
    assert.equal(row.subjects.candidate.length,8);
    assert.ok(row.wins+row.regressions<=32);
    assert.ok(row.after<row.previous);
    assert.ok(row.final<row.initial);
    if (process.env.ATLAS_SYNTHETIC_RTX==='1') assert.ok(row.gpu>0 && !row.cpu);
  }
  assert.ok(Math.abs(rows[0].after-rows[1].previous)<1e-5);
});
