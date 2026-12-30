import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { interpreter } from '../src/core/academy/worker.ts';

test('file-backed Q8_0 projection preserves active logits, frozen maxima and probabilities across tile boundaries', t => {
  const python = interpreter('.data/academy') || (process.platform === 'win32' ? 'python' : 'python3');
  const check = spawnSync(python, ['-I','-B','-c',`
import tempfile, pathlib, sys
sys.path.insert(0,str(pathlib.Path('src/core/academy').resolve()))
import overnight as o
np = o.np
o.VOCAB, o.WIDTH = 27, 96
rng = np.random.default_rng(30)
blocks = np.empty((o.VOCAB,3),dtype=[('d','<f2'),('qs','i1',(32,))])
blocks['d'] = rng.uniform(.001,.05,(o.VOCAB,3))
blocks['qs'] = rng.integers(-127,128,(o.VOCAB,3,32))
head = (blocks['qs'].astype('f') * blocks['d'][...,None]).reshape(o.VOCAB,-1)
with tempfile.TemporaryDirectory() as d:
    model = pathlib.Path(d)/'test.bin'
    model.write_bytes(b'prefix' + blocks.tobytes())
    filebacked = o.load_head(model,6)
    assert isinstance(filebacked,np.memmap)
    # All-active tile, empty tile, and partial tile at the end.
    for active in [np.array([0,1,2,3,4,9,10,18,25,26]),np.array([0]),np.arange(26)]:
        for scale in [.01,1,50]:
            x = rng.standard_normal((31,o.WIDTH),dtype='f')*scale
            result, maximum = o.project(o.Matrix('cpu',None),filebacked,x,active,tile=5,chunk=7)
            logits = x.astype('d')@head.T
            np.testing.assert_allclose(result[:,:-1],logits[:,active],atol=.001,rtol=1e-5)
            logits[:,active] = -np.inf
            np.testing.assert_allclose(maximum,logits.max(axis=1),atol=.001,rtol=1e-5)
            np.testing.assert_allclose(result[:,-1],np.logaddexp.reduce(logits,axis=1),atol=.001,rtol=1e-5)
    del filebacked
`],{encoding:'utf8',windowsHide:true});
  if (check.error && 'code' in check.error && check.error.code === 'ENOENT') return t.skip('Python unavailable');
  if (/No module named 'numpy'/.test(check.stderr)) return t.skip('NumPy unavailable. GitHub\'s tests on Linux have it.');
  assert.ifError(check.error);
  assert.equal(check.status,0,check.stderr);
});
