import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beats, due, focus, probe, replies, selectionReason, updateSelection, type Probe } from '../src/core/academy/probes.ts';
import { diagnosticCases } from '../src/core/academy/diagnostic.ts';
import { adaptiveIndices } from '../src/core/academy/curriculum.ts';

test('paired practice uses the same prompts on both sides, balances order, and grades trusted answers', async () => {
  const cases = diagnosticCases(909);
  const seen = new Map<string, number[]>();
  let done = 0;
  const score = await probe(909,20,async (prompt,scale) => {
    const family = cases.find(c => prompt.startsWith(c.instruction + '\n'))!;
    assert.ok(family);
    assert.ok(prompt.endsWith(family.inputs.slice(0,4).map(x => JSON.stringify(x)).join('\n')));
    seen.set(prompt,[...(seen.get(prompt) ?? []),scale]);
    return JSON.stringify({answers:family.expected.slice(0,4).map(n=>n+1-scale)});
  }, new AbortController().signal, n => assert.equal(n,++done));
  assert.equal(done,replies);
  assert.equal(seen.size,16);
  assert.equal([...seen.values()].filter(v=>v.join() === '1,0').length,8);
  assert.deepEqual(score,{round:20,base:[0,0,0,0],adapter:[16,16,16,16],misses:Array(32).fill(0)});
});

test('practice never awards a partial score for malformed replies or interruption', async () => {
  const abort = new AbortController();
  for (const bad of ['bad','{}','{"answers":[0,0,0]}','{"answers":[1,2,3,4.5]}'])
    await assert.rejects(probe(1,20,async()=>bad,abort.signal,()=>assert.fail()),/Incomplete/);
  await assert.rejects(probe(1,20,async()=>{
    abort.abort();
    return '{"answers":[0,0,0,0]}';
  },abort.signal,()=>assert.fail()),{name:'AbortError'});
});

test('three checks without progress trigger grading of the earlier file, a gain resets patience', () => {
  const score = { round:20, base:[4,4,4,4], adapter:[5,4,4,4] };
  const first = { score, file:'a' };
  let state = updateSelection(undefined, first);
  for (const round of [40,60,80]) {
    state = updateSelection(state.selected,{score:{...score,round},file:'b'},state.stale);
    assert.equal(state.selected.file,'a');
    assert.equal(!!state.early, round === 80);
  }
  const next = updateSelection(first,{score:{...score,round:80,adapter:[5,5,4,4]},file:'c'},2);
  assert.equal(next.stale,0);
  assert.equal(next.early,undefined);
  assert.equal(next.selected.file,'c');
});

function fullStack(round: number, adapter: number[], goal: number[]) {
  const topics = ['design', 'react', 'node', 'data'] as const;
  return {
    round, base: [4,3,2,1], adapter,
    skills: topics.map((topic, i) => ({ topic, of: 16, base: [9,2,8,6][i], adapter: goal[i] })),
  };
}

test('the four full-stack checks select round 40 on goal gain and reset patience before early stopping', () => {
  const checks = [
    fullStack(10, [5,4,2,6], [9,3,11,10]),
    fullStack(20, [5,4,2,6], [9,3,11,10]),
    fullStack(30, [5,4,2,6], [9,4,11,9]),
    fullStack(40, [4,4,2,6], [10,4,11,9]),
  ].map(score => ({ score, file: 'checkpoint-' + score.round }));
  const [first, second, third, fourth] = checks;
  let state = updateSelection(undefined, first);
  assert.match(selectionReason(first.score), /Round 10.*first/);
  for (const candidate of [second, third]) {
    state = updateSelection(state.selected, candidate, state.stale);
    assert.equal(state.selected, first);
    assert.match(selectionReason(candidate.score, first.score), /Round 10.*tied/);
  }
  assert.equal(state.stale, 2);
  // Both gain 15 answers. The goal gain rises from 8 to 9 and general falls from 7 to 6.
  state = updateSelection(state.selected, fourth, state.stale);
  assert.equal(state.selected, fourth);
  assert.equal(state.stale, 0);
  assert.equal(state.early, undefined);
  assert.equal(beats(first.score, fourth.score), false);
  assert.match(selectionReason(fourth.score, first.score), /Round 40.*goal.*same overall gain/);

  for (const round of [50,60,70]) {
    state = updateSelection(state.selected, { score: { ...first.score, round }, file: 'later' }, state.stale);
    assert.equal(state.selected, fourth);
    assert.equal(!!state.early, round === 70);
  }
});

test('a loss against stock in any general subject or goal topic outranks large gains elsewhere', () => {
  const clean = fullStack(10, [4,3,2,1], [9,2,8,6]);
  const goalLoss = fullStack(20, [16,16,16,16], [16,1,16,16]);
  const generalLoss = fullStack(30, [16,16,1,16], [16,16,16,16]);
  for (const loss of [goalLoss, generalLoss]) {
    assert.equal(beats(loss, clean), false);
    assert.equal(beats(clean, loss), true);
    assert.match(selectionReason(loss, clean), /Round 10.*lost fewer.*original model/);
  }
  const twoLost = fullStack(40, [16,16,1,16], [16,1,16,16]);
  assert.equal(beats(twoLost, goalLoss), false);
});

test('within a general band specialist runs prefer goal gain before combined gain', () => {
  const start = fullStack(10, [5,4,2,6], [9,3,11,10]); // +7 general, +8 goal
  const strongerGoal = fullStack(20, [4,3,2,6], [10,3,11,10]); // +5 general, +9 goal
  const sameGoal = fullStack(30, [4,4,2,6], [10,3,11,10]); // +6 general, +9 goal
  assert.equal(beats(strongerGoal, start), true);
  assert.equal(beats(start, strongerGoal), false);
  assert.match(selectionReason(strongerGoal, start), /Round 20.*goal.*same four-answer range/);
  assert.equal(beats(sameGoal, strongerGoal), true);
  assert.equal(beats(strongerGoal, sameGoal), false);
  assert.match(selectionReason(sameGoal, strongerGoal), /Round 30.*overall/);
});

test('fixed general bands prevent specialist gains from masking cumulative general losses', () => {
  const start = fullStack(10, [5,4,2,6], [9,3,11,10]); // +7 general, +8 goal
  const edge = fullStack(30, [4,3,2,5], [13,3,11,10]); // +4 general, +12 goal
  const drop = fullStack(40, [4,3,2,4], [16,16,16,16]); // +3 general
  assert.equal(beats(edge, start), true);
  assert.equal(beats(drop, start), false);
  assert.equal(beats(drop, edge), false);
  assert.equal(beats(edge, drop), true);
  assert.match(selectionReason(drop, edge), /Round 30.*general/);
});

test('general-only checks still compare net gains directly after minimizing subject losses', () => {
  const old: Probe = { round: 20, base: [4,3,2,1], adapter: [5,4,2,6] };
  const lower = { ...old, round: 40, skills: [], adapter: [4,3,2,6] };
  assert.equal(beats(lower, old), false);
  assert.equal(beats(old, lower), true);
  assert.match(selectionReason(lower, old), /Round 20.*overall/);
  const oneLost = { ...old, adapter: [3,3,2,1] };
  const twoLost = { ...old, adapter: [3,2,16,16] };
  assert.equal(beats(oneLost, twoLost), true);
  assert.equal(beats(twoLost, oneLost), false);
});

test('incomplete or incompatible checks cannot win by dropping, swapping or inflating goal scores', () => {
  const best = fullStack(10, [4,3,2,1], [9,2,8,6]);
  const next = fullStack(20, [16,16,16,16], [16,16,16,16]);
  const { skills } = next;
  for (const changed of [
    undefined, [], skills.slice(1), [...skills].reverse(), [skills[0], ...skills.slice(0,3)],
    [{ ...skills[0], of: 4, base: 0, adapter: 4 }, ...skills.slice(1)],
    [{ ...skills[0], adapter: 17 }, ...skills.slice(1)],
  ]) {
    assert.equal(beats({ ...next, skills: changed }, best), false);
  }
  const incomplete = { ...next, adapter: [16,16,16,NaN] };
  assert.equal(beats(incomplete, best), false);
  assert.throws(() => updateSelection(undefined, { score: incomplete }), /invalid/);
  assert.equal(beats(next, best), true);
});

test('legacy four-answer goal checks remain comparable with an explicit denominator', () => {
  const older: Probe = { round: 20, base: [4,3,2,1], adapter: [5,4,2,6],
    skills: [{ topic: 'node', base: 1, adapter: 2 }] };
  const next: Probe = { ...older, round: 40, adapter: [4,4,2,6],
    skills: [{ topic: 'node', of: 4, base: 1, adapter: 3 }] };
  assert.equal(beats(next, older), true);
  assert.equal(beats(older, next), false);
});

test('selection protects weak subjects, ties keep the earlier checkpoint, and training adapts to actual answers', () => {
  const best = {round:20,base:[6,6,6,6],adapter:[7,7,7,6]};
  const worse = {...best,round:40,adapter:[13,14,16,2]};
  assert.equal(due(9,undefined,true),false);
  assert.equal(due(10,undefined,true),true);
  assert.equal(due(30,best,true),true);
  assert.equal(due(19),false);
  assert.equal(due(20),true);
  assert.equal(due(39,best),false);
  assert.equal(due(40,best),true);
  assert.ok(beats(best));
  assert.ok(!beats(worse,best));
  assert.ok(beats(best,worse));
  assert.ok(!beats({...best,round:60},best));
  assert.ok(beats({...best,adapter:[8,7,7,6]},best));
  const batch = adaptiveIndices(128,focus([7,7,7,7],worse));
  assert.ok(batch.filter(i=>i%4===3).length>16);
});
