import test from 'node:test';
import assert from 'node:assert/strict';
import { goalValidation, practicePlan, skillTest, worked } from '../src/core/academy/transfer.ts';
import { probe } from '../src/core/academy/probes.ts';
import { regressions } from '../src/core/academy/night.ts';
import { subjectsFor, topics, type Topic } from '../src/core/academy/goals.ts';

test('new full-stack checks pair 16 answers per topic and keep scores separate',async()=>{
  const seed = 45109;
  const answers = new Map<string,number[]>();
  for (const [i,t] of subjectsFor('fullstack').entries()) for (let j=0;j<4;j++) {
    const q = skillTest(t,seed+i*137+j*7919,j);
    answers.set(q.prompt,q.expected);
  }
  assert.equal(answers.size,16);
  let done = 0;
  const score = await probe(seed,10,async(prompt,scale)=>{
    const values = answers.get(prompt);
    return JSON.stringify({answers:values && scale ? values : [-999,-999,-999,-999]});
  },new AbortController().signal,n=>assert.equal(n,++done),'fullstack',true);
  assert.equal(done,64);
  assert.deepEqual(score.adapter,[0,0,0,0]);
  for (const result of score.skills!) {
    assert.equal(result.adapter,16);
    assert.equal(result.base,0);
    assert.deepEqual(result.misses,[0,0,0,0]);
  }
});

test('weak React gets more examples while all topics keep code-writing slots',()=>{
  const tasks = practicePlan('fullstack',64,[{topic:'react',base:10,adapter:7,of:16,misses:[1,4,2,2]}]);
  assert.equal(tasks.length,32);
  for (const topic of subjectsFor('fullstack')) {
    const group = tasks.filter(t=>t.topic===topic);
    assert.equal(group.length,8);
    assert.equal(group.filter(t=>t.answer.startsWith('{"answers"')).length,topic==='react'?4:2);
  }
  assert.ok(tasks.some(t=>t.prompt.includes('In one React event')));
  assert.deepEqual(practicePlan('general',0),[]);
});

test('validation inputs never repeat a training prompt and skill results match reference cases',()=>{
  const ids = Object.keys(topics) as Topic[];
  const held = goalValidation(ids,0xffffffff);
  assert.equal(new Set(held.map(t=>t.prompt)).size,20);
  for (const t of ids) for (let i=0;i<128;i++) {
    const task = worked(t,i,i%4);
    assert.ok(!held.some(v=>v.prompt===task.prompt));
    assert.ok(JSON.parse(task.answer).answers.every(Number.isSafeInteger));
    assert.ok(skillTest(t,i,i%4).expected.every(Number.isSafeInteger));
  }
  assert.deepEqual(skillTest('react',0,1).expected,[1,5,9,17]);
  assert.deepEqual(skillTest('data',0,2).expected,[1,2,3,5]);
  assert.deepEqual(skillTest('design',0,1).expected,[0,0,0,3]);
  assert.deepEqual(skillTest('node',0,2).expected,[3,6,9,15]);
});

test('a specialty regression blocks a checkpoint even with strong general results',()=>{
  const ref = Array.from({length:6},()=>({exact:2,loss:.4}));
  const candidate = ref.map(s=>({...s,loss:.3}));
  candidate[5].exact=1;
  const scores={base:ref,previous:ref,candidate};
  assert.deepEqual(regressions(scores,['React','SQL']),['SQL']);
  candidate[5].exact=5;
  assert.throws(()=>regressions(scores,['React','SQL']));
  assert.throws(()=>regressions(scores,['React']));
});
