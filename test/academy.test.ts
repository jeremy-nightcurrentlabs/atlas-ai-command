import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { Coach } from '../src/core/academy/coach.ts';
import { makeRig, tmpDir, until, type Rig } from './helpers.ts';

test('Academy is idle until requested and respects owner pause, stop and shutdown', async () => {
  let open = false;
  const coach = new Coach(
    [],
    () => assert.fail('No checkpoint expected'),
    () => open,
  );
  assert.equal(coach.view().stage, 'idle');
  assert.equal(coach.start(), false);
  open = true;
  assert.ok(coach.start());
  assert.ok(!coach.start());
  assert.ok(coach.pause());
  open = false;
  assert.ok(!coach.resume());
  open = true;
  assert.ok(coach.resume());
  open = false;
  await wait(100);
  assert.equal(coach.view().stage, 'paused');
  assert.ok(coach.stop());
  assert.equal(coach.view().history.length, 0);
  coach.close();
  assert.ok(!coach.start());
});

test('Native CPU training reproduces the CodeForge Academy v1 held-out scores', async () => {
  let saves = 0;
  const coach = new Coach(
    [],
    (records) => {
      assert.equal(records[0].weights.length, 18);
      assert.ok(records[0].weights.every(Number.isFinite));
      const record = records[0];
      const restored = new Coach(
        [{ ...record, score: {} as typeof record.score }, { ...record, digest: 'old' }, record],
        () => {},
        () => true,
      );
      assert.equal(restored.view().history.length, 1);
      restored.close();
      saves++;
    },
    () => true,
  );
  try {
    assert.equal(coach.view().total, 3360);
    assert.deepEqual(coach.view().counts, { train: 2144, validation: 608, test: 608 });
    assert.ok(coach.start());
    const until = Date.now() + 15_000;
    while (coach.view().stage === 'training' && Date.now() < until) await wait(100);
    const report = coach.view();
    assert.equal(report.stage, 'done');
    assert.equal(saves, 1);
    assert.equal(report.history[0].pairs, 21418);
    assert.equal(report.history[0].validation.hits, 536);
    assert.equal(report.history[0].score.hits, 320);
    assert.equal(report.history[0].score.random, 270.08);
    assert.equal(report.history[0].score.missedFamilies.length, 2);
    assert.ok(!('weights' in report.history[0]));
    assert.ok(!('projected' in report));
  } finally {
    coach.close();
  }
});

async function academy(rig: Rig, body?: unknown, ticket?: string) {
  const res = await fetch(rig.core.url + '/api/academy', {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: 'Bearer ' + rig.core.token,
      'Content-Type': 'application/json',
      ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}

test('Academy controls require owner access, obey the switch and never start an engine', async () => {
  const rig = await makeRig();
  try {
    const { core } = rig;
    const response = await fetch(core.url + '/api/academy');
    assert.equal(response.status, 401);
    await response.text();
    const { ticket } = core.safety.setPin('4071');
    const run = (action: string) => academy(rig, { action }, ticket);
    assert.equal((await academy(rig)).data.stage, 'idle');
    assert.equal((await academy(rig, { action: 'start' })).status, 423);
    assert.equal((await academy(rig, { action: 'start', extra: true }, ticket)).status, 400);
    assert.equal((await run('close')).status, 400);
    assert.equal((await run('start')).data.stage, 'training');
    assert.equal((await run('start')).status, 409);
    await core.ownerSwitch.pause();
    const paused = (await academy(rig)).data;
    assert.equal(paused.stage, 'paused');
    assert.equal(paused.available, false);
    assert.equal((await run('resume')).status, 409);
    await core.ownerSwitch.resume();
    assert.equal((await run('resume')).data.stage, 'training');
    await core.ownerSwitch.stop();
    assert.equal((await academy(rig)).data.stage, 'stopped');
    assert.equal((await run('start')).status, 409);
    assert.deepEqual(rig.sup.started, []);
  } finally {
    await rig.close();
  }
});

test('Atlas keeps completed scores across restarts and discards unfinished runs', async () => {
  const dir = tmpDir('academy');
  const first = await makeRig({ dir });
  try {
    assert.equal((await academy(first, { action: 'start' })).status, 200);
    await until(async () => (await academy(first)).data.stage === 'done', 15_000, 'Academy to finish');
    assert.equal((await academy(first, { action: 'start' })).status, 200);
    assert.deepEqual(first.sup.started, []);
  } finally {
    await first.close();
  }
  const second = await makeRig({ dir });
  try {
    const { data } = await academy(second);
    assert.equal(data.stage, 'idle');
    assert.equal(data.history.length, 1);
    assert.equal(data.history[0].score.hits, 320);
    assert.ok(!('weights' in data.history[0]));
    assert.deepEqual(
      second.core.store.all(
        "SELECT id FROM change_log WHERE what = 'setting academy.probeHistory.v1' AND (before IS NOT NULL OR after IS NOT NULL)",
      ),
      [],
    );
    assert.deepEqual(second.sup.started, []);
  } finally {
    await second.close();
  }
});

test('CodeForge offers the selector to local owner jobs only after opt-in', async () => {
  const rig = await makeRig();
  try {
    const { core } = rig;
    const workspaceId = core.workspaces.add(tmpDir('academy-project'), true, 'Selector').id;
    const run = () =>
      core.jobs.submitText({
        brainId: rig.text2,
        space: 'workspace',
        workspaceId,
        messages: [
          { role: 'user', content: 'use codeforge_inputs {"inputs":[[[3,1]]],"variations":["empty","singleton","repeat","reverse"]}' },
        ],
        tools: ['codeforge_inputs'],
      });
    assert.equal((await academy(rig, { action: 'enable' })).status, 409);
    assert.equal((await academy(rig, { action: 'start', mode: 'gpu' })).status, 400);
    assert.equal((await academy(rig, { action: 'start', task: 'adapter' })).status, 409);
    assert.equal((await academy(rig, { action: 'start', mode: 'cpu', task: 'selector' })).status, 200);
    await until(async () => (await academy(rig)).data.stage === 'done');
    const state = (await academy(rig)).data;
    assert.equal(state.live, false);
    assert.deepEqual(state.history[0].check, { cases: 5, foundAt: 2 });
    assert.ok((await academy(rig, { action: 'enable' })).data.live);
    const job = run();
    const ctx = { userId: 'owner', isOwner: true, jobId: job.id, space: 'workspace', workspaceId, signal: new AbortController().signal };
    const offered = (more: object) => core.tools.offer({ ...ctx, ...more }, ['codeforge_inputs']).length;
    assert.equal(offered({}), 1);
    assert.equal(offered({ isOwner: false }), 0);
    assert.equal(offered({ remote: 'other PC' }), 0);
    assert.equal(offered({ workspaceId: 'elsewhere' }), 0);
    await until(() => !!core.jobs.get(job.id)?.result, 10000);
    assert.match(core.jobs.get(job.id)!.partial, /Suggested inputs/);
    assert.equal((await academy(rig)).data.uses, 1);
    assert.equal((await academy(rig, { action: 'disable' })).data.live, false);
    assert.equal(offered({}), 0);
  } finally {
    await rig.close();
  }
});
