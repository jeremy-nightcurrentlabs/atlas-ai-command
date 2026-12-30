import assert from 'node:assert/strict';
import test from 'node:test';
import {practiceFeedback, repairGap, replay, review} from '../src/core/academy/feedback.ts';
import {decisionLab} from '../src/core/academy/decision-labs.ts';
import {labPlan, labValidation} from '../src/core/academy/labs.ts';
import {transferCheck} from '../src/core/academy/transfer-check.ts';
import {webExam} from '../src/core/academy/web-exam.ts';
import {webRepairs} from '../src/core/academy/web-repairs.ts';
import {webWorkflows} from '../src/core/academy/web-workflows.ts';
import {beats, due, preservesPractice, probe, type Probe} from '../src/core/academy/probes.ts';
import {regressions} from '../src/core/academy/night.ts';

const topics = ['design','react','node','data'] as const;
const signal = new AbortController().signal;

test('a failed repair is retried once with only the actual wrong choice and a trusted label',async()=>{
  const cursor=320;
  const tasks=topics.map((topic,i)=>review(topic,cursor*3+i,i));
  const seen=new Set();
  const mistakes=await practiceFeedback('fullstack',cursor,async prompt=>{
    const i=tasks.findIndex(t=>t.prompt===prompt);
    assert.ok(i>=0);
    seen.add(i);
    return i===2 ? tasks[i].answer : String((Number(tasks[i].answer)+1)%4);
  },signal);
  assert.equal(seen.size,4);
  assert.deepEqual(mistakes.map(t=>t.topic),['design','react','data']);
  const work=labPlan('fullstack',cursor,undefined,true,mistakes);
  assert.equal(work.length,32);
  for(const item of mistakes){
    const example=replay(item);
    assert.equal(work.filter(t=>t.prompt===example.prompt).length,1);
    assert.ok(work.some(t=>JSON.stringify(t)===JSON.stringify(example)));
    assert.equal(example.rejected,String(item.pick));
    assert.notEqual(example.rejected,example.answer);
  }
  assert.ok(!work.some(t=>t.prompt===tasks[2].prompt));
  assert.throws(()=>replay({...mistakes[0],pick:4}));
  assert.throws(()=>replay({...mistakes[0],pick:Number(tasks[0].answer)}));
  await assert.rejects(practiceFeedback('fullstack',cursor,async()=> 'not a patch',signal),/Incomplete/);
  const controller=new AbortController();
  await assert.rejects(practiceFeedback('fullstack',cursor,async()=>{controller.abort();return '2';},controller.signal),{name:'AbortError'});
});

test('actual stock log odds reach only a matching missed review and malformed odds stay absent',async t=>{
  const top=[{token:'1',prob:.1},{token:'3',prob:.5}];
  t.mock.method(globalThis,'fetch', async (url:string,init:RequestInit)=>{
    assert.equal(url,'http://127.0.0.1:6000/v1/chat/completions');
    assert.equal(init.redirect,'error');
    const body=JSON.parse(String(init.body));
    assert.deepEqual(body.lora,[{id:0,scale:0}]);
    assert.equal(body.temperature,1);
    assert.equal(body.grammar,'root ::= [0-3]');
    assert.equal(body.post_sampling_probs,true);
    assert.deepEqual([body.top_k,body.top_p,body.min_p,body.repeat_penalty],[0,1,0,1]);
    assert.equal(body.cache_prompt,false);
    return Response.json({choices:[{finish_reason:'stop',message:{content:'3'},
      logprobs:{content:[{token:'3',top_probs:top}]}}]});
  });
  const ask=()=>repairGap('http://127.0.0.1:6000','fixture','1','3',signal);
  assert.equal(await ask(),Math.log(.1)-Math.log(.5));
  const row=review('node',320*3,0);
  const feedback=await practiceFeedback(['node'],320,async()=>row.rejected,signal,ask);
  const lesson=replay(feedback[0]);
  assert.equal(lesson.baselineGap,Math.log(.1)-Math.log(.5));
  const other=labPlan(['node'],320,undefined,true,feedback).filter(l=>'baselineGap' in l);
  assert.deepEqual(other,[lesson]);
  top.pop();
  assert.equal(await ask(),undefined);
  for(const bad of [1.2,.99,0,-.1,NaN]){
    top.push({token:'3',prob:bad});
    assert.equal(await ask(),undefined);
    top.pop();
  }
  top.push({token:'3',prob:.1},{token:'1',prob:.1});
  assert.equal(await ask(),undefined);
  await assert.rejects(repairGap('http://127.0.0.1','fixture','1','1',signal),/different/);
  await assert.rejects(repairGap('https://example.test','fixture','1','3',signal),/local/);
});

test('all review labels match the working pair and no lesson sees a check or exam prompt',()=>{
  for(let seed=0;seed<64;seed++) {
    const unseen=new Set([...labValidation('fullstack',seed),...webExam(seed),...webRepairs(seed),...webWorkflows(seed)].map(q=>q.prompt));
    for(const topic of topics) for(let variant=0;variant<4;variant++) {
      const q=review(topic,seed,variant);
      const repair=decisionLab(topic,seed,variant);
      const options=q.prompt.split('\n').slice(-4).map(line=>line.slice(3));
      assert.equal(new Set(options).size,4);
      assert.equal(options[Number(q.answer)],repair.answer);
      assert.equal(options[Number(q.rejected)],repair.rejected);
      unseen.add(transferCheck(topic,seed,variant).prompt);
    }
    const batch=labPlan('fullstack',seed*64,undefined,true);
    assert.equal(batch.length,32);
    for(const lesson of batch) assert.ok(!unseen.has(lesson.prompt));
  }
});

test('persistent misses target a weak family while keeping all four in rotation',()=>{
  for (const topic of topics) {
    const seen=[0,0,0,0];
    for(let round=0;round<12;round++) {
      const lessons=labPlan('fullstack',round*64,[{topic,of:16,base:8,adapter:4,misses:[0,0,4,0]}],true);
      const variant=seen.findIndex((_,i)=>lessons.some(r=>r.prompt===decisionLab(topic,17*round+1,i).prompt));
      assert.notEqual(variant,-1);
      seen[variant]++;
    }
    assert.deepEqual(seen,[1,1,9,1]);
  }
});

test('practice scores complete app workflows separately from individual steps',async()=>{
  const tasks=new Map<string,number[]>();
  for(const [i,topic] of topics.entries())for(let variant=0;variant<4;variant++){
    const row=transferCheck(topic,77+i*137+variant*7919,variant);
    tasks.set(row.prompt,row.expected);
  }
  let count=0;
  const score=await probe(77,5,async(prompt,scale)=>{
    const answers=[...(tasks.get(prompt)??[1,2,3,4])];
    if(!scale) answers[3]+=1;
    return JSON.stringify({answers});
  },signal,n=>assert.equal(n,++count),'fullstack',true,true,true);
  assert.equal(count,64);
  assert.deepEqual(score.workflows,topics.map(topic=>({topic,base:0,adapter:4})));
  assert.ok(score.skills!.every(s=>s.adapter===16 && s.base===12));
  assert.ok(due(5,undefined,true,true));
  assert.ok(!due(5,undefined,true,false));
  assert.ok(!due(9,score,true,true));
  assert.ok(due(10,score,true,true));
  assert.ok(!due(19,{...score,round:10},true,true));
});

test('more complete workflows win when steps tie, missing or impossible scores cannot win',()=>{
  function check(n:number):Probe {
    return {round:10,base:[5,5,5,5],adapter:[6,6,6,6],
      skills:[{topic:'react',base:8,adapter:12,of:16}],
      workflows:[{topic:'react',base:1,adapter:n}]};
  }
  assert.ok(beats(check(3),check(2)));
  assert.ok(!beats(check(2),check(3)));
  assert.ok(!beats(check(4),check(3)));
  assert.ok(!beats({...check(3),workflows:undefined},check(2)));
  assert.ok(!preservesPractice(check(1),check(2)));
});

test('small losses across all web subjects can no longer be masked by a general gain',()=>{
  const before=Array(8).fill({loss:.5,exact:1});
  const after=[...Array(4).fill({loss:.48,exact:1}),...Array(4).fill({loss:.504,exact:1})];
  const result={base:before,previous:before,candidate:after};
  assert.deepEqual(regressions(result,[...topics]),[]);
  assert.deepEqual(regressions(result,[...topics],true),['Training goal']);
  assert.deepEqual(regressions({...result,candidate:after.reverse()},[...topics],true),['General coding']);
});
