import assert from 'node:assert/strict';
import test from 'node:test';
import {assessWeb, webAnswers} from '../src/core/academy/web-assessment.ts';
import {webExam} from '../src/core/academy/web-exam.ts';
import {webWorkflows} from '../src/core/academy/web-workflows.ts';
import {webRepairs} from '../src/core/academy/web-repairs.ts';
import {part} from '../src/core/parts/benchmarks.ts';

const signal = new AbortController().signal;

test('paired review and code completion cover every subject and reject both wrong and partially correct fixes',async()=>{
  for(const seed of [0,1,293,0xffffffff]) {
    const cases = new Map([...webExam(seed),...webRepairs(seed),...webWorkflows(seed)].map(t=>[t.prompt,t]));
    const order = new Map<string,number[]>();
    let progress = 0;
    const report = await assessWeb(async(prompt,grammar,scale)=>{
      const item=cases.get(prompt)!;
      assert.ok(item);
      const list=order.get(prompt) ?? [];
      list.push(scale);
      order.set(prompt,list);
      if (typeof item.correct==='number') {
        assert.equal(grammar,'root ::= [0-3]');
        return String(scale ? item.correct : (item.correct+1)%4);
      }
      if(item.correct.length===4) {
        assert.match(grammar,/answers/);
        return JSON.stringify({answers:scale ? item.correct : [999,...item.correct.slice(1)]});
      }
      assert.match(grammar,/^root ::= .*token.*token/);
      return JSON.stringify(scale ? item.correct : [item.correct[0],'wrong']);
    },n=>assert.equal(n,++progress),signal,seed);
    assert.equal(progress,webAnswers);
    assert.equal(order.size,64);
    for (const first of [0,1]) assert.equal([...order.values()].filter(v=>v.join()===[first,1-first].join()).length,32);
    assert.equal(report.comparison.verdict,'better');
    assert.equal(report.comparison.gained,64);
    assert.equal(report.changed,64);
    assert.deepEqual(report.steps,{stock:48,adapter:64,of:64});
    assert.equal(report.comparison.lost,0);
    assert.deepEqual(report.review,{stock:0,adapter:32,of:32});
    assert.deepEqual(report.workflows,{stock:0,adapter:16,of:16});
    assert.deepEqual(report.repairs,{stock:0,adapter:16,of:16});
    assert.ok(report.groups.every(g=>g.of===16 && g.adapter===16 && !g.stock));
  }
});

test('different wrong answers and partial steps are visible without inflating results or saving replies',async()=>{
  const seed=57;
  const jobs=new Map(webWorkflows(seed).map(job=>[job.prompt,job.correct]));
  const report=await assessWeb(async(prompt,grammar,scale)=>{
    const target=jobs.get(prompt);
    if(target) return JSON.stringify({answers:scale?[...target.slice(0,3),-999999]:Array(4).fill(-999999)});
    if(grammar.includes('token'))return scale?'["secretA", "secretB"]':'[ "secretA","secretB" ]';
    return '2';
  },()=>{},signal,seed);
  assert.equal(report.changed,16);
  assert.equal(report.comparison.gained,0);
  assert.equal(report.comparison.lost,0);
  assert.deepEqual(report.workflows,{stock:0,adapter:0,of:16});
  assert.deepEqual(report.steps,{stock:0,adapter:48,of:64});
  assert.doesNotMatch(JSON.stringify(report),/secretA|999999/);
});

test('malformed or interrupted web checks never return a partial score',async()=>{
  for (const reply of ['bad','[1,2]','["x"]','["x","y","z"]','["x","x()"]','["x","'+ 'a'.repeat(41)+'"]']) {
    await assert.rejects(assessWeb(async(_,grammar)=>grammar.includes('token')?reply:'1',()=>{},signal),/Incomplete web repair/);
  }
  for(const reply of ['4','oops','01','1.0','[0]']) await assert.rejects(
    assessWeb(async()=>reply,()=>{},signal),/Incomplete web review/);
  for (const reply of ['null','{}','{"answers":[1,2,3]}','{"answers":[1,2,3,4.5]}','{"answers":[1,2,"3",4]}','{"answers":[1,2,3,4],"bonus":1}']) {
    await assert.rejects(assessWeb(async(_,g)=>g.includes('answers')?reply:g.includes('token')?'["a","b"]':'0',()=>{},signal),/Incomplete workflow/);
  }
  const c=new AbortController();
  await assert.rejects(assessWeb(async(_,g)=>g.includes('answers')?'{"answers":[1,2,3,4]}':g.includes('token')?'["a","b"]':'0',n=>{
    if(n===128)c.abort();
  },c.signal),{name:'AbortError'});
});

test('local web assessment verifies identity twice, pairs identical requests and never gives points for formatting alone',async t=>{
  const core:any={paths:{root:'unused-test-folder'},parts:{},ownerSwitch:{on(){}}};
  await part.install({core,routes:{}} as any);
  const calls = new Map<string,any>();
  let verified = 0, changed=false;
  t.mock.method(globalThis,'fetch',async(endpoint:string,init:RequestInit)=>{
    assert.equal(init.redirect,'error');
    if (endpoint.endsWith('/lora-adapters')) {
      verified++;
      return Response.json([{id:0,path:changed && verified%2===0?'wrong.gguf':'expected.gguf'}]);
    }
    const {lora,...body}=JSON.parse(String(init.body));
    const prompt=body.messages[0].content;
    assert.equal(body.temperature,0);
    assert.equal(body.cache_prompt,false);
    const previous=calls.get(prompt);
    if(previous) {
      assert.deepEqual(previous.body,body);
      assert.equal(previous.scale,1-lora[0].scale);
      calls.delete(prompt);
    } else calls.set(prompt,{body,scale:lora[0].scale});
    const content=body.grammar.includes('answers')?'{"answers":[999,999,999,999]}':body.grammar.includes('token')?'["wrong","wrong"]':'2';
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  });
  const run=()=>core.parts.benchmarks.evaluateWeb('http://127.0.0.1:7500','expected.gguf',signal,()=>{});
  const result=await run();
  assert.equal(verified,2);
  assert.equal(calls.size,0);
  assert.equal(result.stock,8);
  assert.equal(result.changed,0);
  assert.deepEqual(result.steps,{stock:0,adapter:0,of:64});
  assert.equal(result.adapter,8);
  assert.equal(result.comparison.verdict,'unclear');
  changed=true;
  await assert.rejects(run(),/verify/);
});
