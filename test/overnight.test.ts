import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from './helpers.ts';
import { improves, nightTimers, regressions } from '../src/core/academy/night.ts';
import { practice } from '../src/core/academy/practice.ts';
import { problems } from '../src/core/academy/problems.ts';
import type { Adapter } from '../src/core/academy/worker.ts';
import { Coach } from '../src/core/academy/coach.ts';

test('all four time limits switch to grading and cut off unfinished work even after resuming', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const minute = 60000;
  for (const hours of [2, 4, 8, 12]) {
    const events: string[] = [];
    const end = Date.now() + hours * 60 * minute;
    const schedule = () =>
      nightTimers(
        end,
        () => events.push('grade'),
        () => events.push('stop'),
      );
    const pause = schedule();
    t.mock.timers.tick(30 * minute);
    pause();
    t.mock.timers.tick(10 * minute);
    const close = schedule();
    t.mock.timers.tick(end - Date.now() - 30 * minute - 1);
    assert.deepEqual(events, []);
    t.mock.timers.tick(1);
    assert.deepEqual(events, ['grade']);
    t.mock.timers.tick(30 * minute);
    assert.deepEqual(events, ['grade', 'stop']);
    close();
  }
});

test('thousands of reproducible coding problems, disjoint training, validation and final benchmark', () => {
  const prompts = new Set(problems.map((p) => p.prompt));
  for (const validation of [false, true]) {
    for (let i = 0; i < 8192; i++) {
      const t = practice(i, validation);
      assert.deepEqual(t, practice(i, validation));
      assert.ok(!prompts.has(t.prompt));
      prompts.add(t.prompt);
      const answer = JSON.parse(t.answer);
      if (i % 16 >= 8) {
        assert.ok(t.prompt.split('\n').at(-1)!.includes(answer.before));
        assert.notEqual(answer.before, answer.after);
      } else assert.ok(Array.isArray(answer) || Number.isSafeInteger(answer));
    }
  }
  assert.throws(() => practice(-1));
  assert.throws(() => practice(64000000));
  const xs = JSON.parse(/xs = (\[.*?\])/.exec(practice(5).prompt)![1]);
  let sum = 0;
  assert.deepEqual(
    JSON.parse(practice(5).answer),
    xs.map((n: number) => (sum += n)),
  );
});

test('only a verified improvement may replace the previous overnight checkpoint', () => {
  const sha256 = 'a'.repeat(64);
  const good: Adapter = {
    night: true,
    mode: 'rtx',
    sha256,
    file: 'qwen4-' + sha256 + '.gguf',
    at: 1,
    ms: 5,
    before: 1,
    after: 0.8,
    initial: 2,
    final: 1.5,
    tokens: 790,
    heldTokens: 392,
    wins: 23,
    regressions: 9,
    cpu: 0,
    gpu: 695,
    card: 'NVIDIA GeForce RTX 4080',
  };
  assert.ok(improves(good, 0.9));
  for (const patch of [
    { after: 0.91 },
    { after: 0.9 },
    { after: 0.899999 },
    { initial: 1 },
    { gpu: 0 },
    { tokens: -1 },
    { after: NaN },
    { file: 'other.gguf' },
  ]) {
    assert.equal(improves({ ...good, ...patch }, 0.9), false);
  }
  assert.ok(!improves(good, 0.9, 0.7));
  const rows: Adapter[][] = [];
  const c = new Coach(
    [],
    () => {},
    () => true,
    { dir: '', adapters: [], save: (list) => rows.push(list) },
  );
  c.publishNight(good);
  c.close();
  const restored = new Coach(
    [],
    () => {},
    () => true,
    { dir: '', adapters: rows[0], save: () => {} },
  );
  assert.equal(restored.view().adapters[0].sha256, sha256);
  restored.close();
});

test('night controls require owner, valid duration, open switch and compatible hardware', async () => {
  const r = await makeRig();
  try {
    const post = async (body: object, ticket?: string) => {
      const res = await fetch(r.core.url + '/api/academy/night', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + r.core.token,
          'Content-Type': 'application/json',
          ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}),
        },
        body: JSON.stringify(body),
      });
      await res.text();
      return res.status;
    };
    const start = { action: 'start', hours: 8 };
    for (const hours of [0, 1, 6, '8', 24]) assert.equal(await post({ ...start, hours }), 400);
    for (const goal of [[],['node','node'],'custom',['unknown'],null]) assert.equal(await post({...start,goal}),400);
    assert.equal(await post({action:'resume',goal:'backend'}),400);
    for (const goal of ['fullstack',['react','node']]) assert.equal(await post({...start,goal}),409);
    assert.equal(await post({ ...start, modelPath: 'bad' }), 400);
    assert.equal(await post({ action: 'finish' }), 409);
    assert.equal(await post({ action: 'resume', hours: 12 }), 400);
    const { ticket } = r.core.safety.setPin('4701');
    assert.equal(await post(start), 423);
    await r.core.ownerSwitch.pause();
    assert.equal(await post(start, ticket), 409);
    await r.core.ownerSwitch.resume();
    for (const hours of [2, 4, 8, 12]) assert.equal(await post({ ...start, hours }, ticket), 409);
    assert.ok(!r.core.parts.academy.busy());
    assert.deepEqual(r.sup.started, []);
  } finally {
    await r.close();
  }
});

test('interrupted night restores as paused and never restarts the GPU on its own', async () => {
  let r = await makeRig();
  try {
    const end = Date.now() + 3600000;
    r.core.store.setSetting('academy.overnight.v1', { phase: 'training', hours: 4, end, cursor: 128, examples: 128, rounds: 2 });
    await r.close();
    r = await makeRig({ dir: r.dir });
    const saved = r.core.store.getSetting<any>('academy.overnight.v1', null);
    assert.equal(saved.phase, 'paused');
    assert.equal(saved.cursor, 128);
    assert.equal(saved.end, end);
    assert.equal(r.core.parts.academy.busy(), false);
    assert.deepEqual(r.sup.started, []);
  } finally {
    await r.close();
  }
});

test('subject checks prevent SQL or exact-answer losses from hiding behind better averages', () => {
  const make = () => Array.from({length:4}, () => ({loss:0.5, exact:3}));
  const scores = {base:make(), previous:make(), candidate:make()};
  scores.candidate[0].loss=0.2;
  assert.deepEqual(regressions(scores), []);
  scores.candidate[2].loss=0.51;
  assert.deepEqual(regressions(scores), ['SQL']);
  scores.candidate[2].loss=0.49;
  scores.previous[1].exact=4;
  assert.deepEqual(regressions(scores), ['JavaScript']);
  scores.candidate[2].exact=2;
  assert.deepEqual(regressions(scores), ['JavaScript','SQL']);
  scores.candidate[2].loss=NaN;
  assert.throws(()=>regressions(scores));
  assert.throws(()=>regressions({...scores,candidate:[]}));
});
