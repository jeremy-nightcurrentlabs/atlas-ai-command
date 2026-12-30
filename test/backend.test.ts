import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { internalLayerPreflight } from '../src/core/academy/backend.ts';

test('unavailable inventory is distinct from absent packages', () => {
  for (const dir of ['.', import.meta.filename]) {
    const result = internalLayerPreflight(dir);
    assert.equal(result.ready, false);
    assert.equal(result.versions, null);
    assert.equal(result.missing, null);
    assert.match(result.blockers.join(' '), /inventory unavailable/);
  }
});

test('package metadata alone never enables internal training on the pinned GGUF', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'academy-backend-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  for (const name of ['numpy-2.3.5.dist-info', 'torchvision-1.dist-info', 'peft', 'unrelated-1.dist-info']) {
    fs.mkdirSync(path.join(dir, name));
  }
  fs.writeFileSync(path.join(dir, 'torch-1.dist-info'), '');
  const partial = internalLayerPreflight(dir);
  assert.deepEqual(partial.versions, { numpy: ['2.3.5'] });
  assert.deepEqual(partial.missing, ['torch', 'transformers', 'peft']);
  assert.equal(partial.ready, false);

  for (const name of ['Torch-2.8.0+cu128', 'transformers-5.0.0', 'peft-0.17.0']) {
    fs.mkdirSync(path.join(dir, name + '.dist-info'));
  }
  const result = internalLayerPreflight(dir);
  assert.deepEqual(result.versions?.torch, ['2.8.0+cu128']);
  assert.deepEqual(result.missing, []);
  assert.equal(result.ready, false);
  assert.match(result.blockers.join(' '), /output\.weight/);
  assert.match(result.blockers.join(' '), /qwen4exp/);
  assert.equal(result.base.sha256, 'e460b427a02773d2efb8f7c267460763333991ef46fb7e6db632894f7a2da3e7');
});
