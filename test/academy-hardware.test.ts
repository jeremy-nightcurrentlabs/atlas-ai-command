import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Coach } from '../src/core/academy/coach.ts';
import { readGguf } from '../src/core/engines/gguf.ts';
import { rank } from '../src/core/academy/codeforge.ts';
import { ROOT, until } from './helpers.ts';

test('CodeForge orders only valid candidate arguments and allowed variations', () => {
  const weights = Array(18).fill(0);
  weights[10] = 1;
  assert.deepEqual(rank(weights, [[2], [-1], [2]]), [[-1], [2]]);
  assert.deepEqual(rank(weights, [[2]], ['neighbors']), [[2], [1], [3]]);
  assert.throws(() => rank(weights, [[2]], ['untrusted']));
  assert.throws(() => rank(weights, [[Infinity]]));
  assert.throws(() => rank(weights, Array(17).fill([])));
  assert.throws(() => rank(weights, [['x'.repeat(5000)]]));
});

// Explicit opt-in only. Requires the private CodeForge cache and writes a local GGUF.
test('Academy hardware comparison and GGUF readback', { skip: process.env.ATLAS_TEST_ACADEMY !== '1' }, async () => {
  const dir = path.join(ROOT, '.data', 'academy');
  const coach = new Coach(
    [],
    () => {},
    () => true,
    { dir, adapters: [], save: () => {} },
  );
  const times = [];
  try {
    for (const mode of ['cpu', 'rtx', 'hybrid'] as const) {
      assert.ok(coach.start(mode, 'all'));
      assert.ok(!coach.start(mode, 'all'));
      assert.ok(coach.pause());
      await delay(80);
      assert.equal(coach.view().stage, 'paused');
      assert.ok(coach.resume());
      await until(() => coach.view().stage !== 'training', 30000);
      const state = coach.view();
      assert.equal(state.stage, 'done');
      assert.equal(state.history[0].score.hits, 320);
      const adapter = state.adapters[0];
      assert.equal(adapter.mode, mode);
      assert.equal(adapter.cpu > 0, mode !== 'rtx');
      assert.equal(adapter.gpu > 0, mode !== 'cpu');
      assert.ok(adapter.after < adapter.before);
      assert.ok(adapter.wins + adapter.regressions <= 32);
      const file = path.join(dir, adapter.file);
      const info = readGguf(file);
      assert.equal(info.architecture, 'qwen4exp');
      assert.equal(info.parameters, 2002944);
      assert.deepEqual(info.partKinds, { F16: 2 });
      assert.equal(fs.statSync(file).size, 4006368);
      times.push({
        mode,
        ms: adapter.ms,
        before: adapter.before,
        after: adapter.after,
        wins: adapter.wins,
        regressions: adapter.regressions,
      });
    }
    console.table(times);
    assert.ok(coach.start('hybrid', 'adapter'));
    await until(() => coach.view().step >= 1);
    assert.ok(coach.pause());
    await delay(200);
    assert.ok(coach.stop());
    await delay(150);
    assert.equal(coach.view().stage, 'stopped');
    assert.equal(coach.view().adapters.length, 3);
  } finally {
    coach.close();
  }
});
