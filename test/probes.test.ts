import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beats, due, focus, probe, replies, updateSelection } from '../src/core/academy/probes.ts';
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
