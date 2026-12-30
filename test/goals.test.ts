import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { goals, topics, isGoal, lesson, plan, topicCheck, type Topic } from '../src/core/academy/goals.ts';
import { beats, probe } from '../src/core/academy/probes.ts';
import { nightCard } from '../src/ui/academy-night.js';

test('goals preserve general practice and rotate custom topics evenly', () => {
  assert.deepEqual(plan(undefined,0),[]);
  for (const g of goals) {
    assert.ok(isGoal(g.id));
    const tasks = plan(g.id,0);
    assert.equal(tasks.length,g.topics.length ? 32 : 0);
    assert.deepEqual([...new Set(tasks.map(t=>t.topic))],g.topics);
    assert.equal(new Set(tasks.map(t=>t.prompt)).size,tasks.length);
  }
  for (const bad of [[],['ai','ai'],['constructor'],['__proto__'],['node',null],{},'custom']) assert.ok(!isGoal(bad));
  const ids = Object.keys(topics) as Topic[];
  for (const size of [3,5]) {
    const custom = ids.slice(0,size);
    assert.ok(isGoal(custom));
    const tasks = custom.flatMap((_,i)=>plan(custom,64*i));
    for (const id of custom) assert.equal(tasks.filter(t=>t.topic===id).length,32);
  }
});

test('bundled exercises share route limits and use valid SQLite statements', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE projects(id INTEGER PRIMARY KEY, owner_id INTEGER, title TEXT, archived INTEGER)');
    for (let i=0;i<8;i++) db.prepare(lesson('data',i).answer);
    db.prepare(lesson('data',4).answer).get(7,'Example');
    assert.equal(db.prepare(lesson('data',2).answer).run(8,1).changes,0);
    assert.equal(db.prepare(lesson('data',2).answer).run(7,1).changes,1);
  } finally { db.close(); }
  for (let i=0;i<96;i+=8) {
    const limit = /limit=(\d+)/.exec(lesson('react',i+1).answer)![1];
    assert.ok(lesson('node',i).answer.includes('Number(value) > '+limit));
    assert.ok(lesson('node',i+5).answer.includes('start + '+limit));
    assert.ok(lesson('node',i+6).answer.includes('['+limit+']'));
  }
});

test('goal checks score both versions independently and penalize regressions',async()=>{
  const expected = topicCheck('node',0);
  assert.deepEqual(expected.expected,[200,206,400,400]);
  let progress = 0;
  const score = await probe(0,10,async(prompt,scale)=>JSON.stringify({
    answers:prompt===expected.prompt && scale ? expected.expected : [-1,-1,-1,-1],
  }),new AbortController().signal,n=>{progress=n;},['node']);
  assert.equal(progress,34);
  assert.deepEqual(score.skills,[{topic:'node',base:0,adapter:4}]);
  assert.ok(beats(score,{...score,skills:[]}));
  assert.ok(!beats({...score,adapter:[16,16,16,16],skills:[{topic:'node',base:4,adapter:3}]},score));
});

test('training controls default to full stack and block an empty custom goal',t=>{
  const nodes = new Map<string,any>();
  const labels:string[]=[];
  class Element {
    style = {};
    get textContent(){ return ''; }
    set textContent(text:string){ labels.push(text); }
    append() {}
    setAttribute(k:string,v:string) { if (k==='data-key') nodes.set(v,this); }
    addEventListener(name:string,fn:(...args:any[])=>unknown) { (this as any)[name]=fn; }
  }
  const env = globalThis as any;
  env.Node = Element;
  env.document = {createElement:()=>new Element(),createTextNode:()=>new Element()};
  t.after(()=>{delete env.Node; delete env.document;});
  const state:any = {night:{goals,topics,previous:[],model:'mock'},devices:{cuda:true},available:true,adapters:[]};
  let request;
  function render() {
    labels.length=0;
    nodes.clear();
    nightCard(state,(action:string,options:object)=>{request=[action,options];},render,()=>{});
  }
  render();
  nodes.get('night-start').click();
  assert.deepEqual(request,['night-start',{hours:2,goal:'fullstack'}]);
  nodes.get('training-goal').change({target:{value:'custom'}});
  for (const id of goals[0].topics) nodes.get('topic-'+id).change({target:{checked:false}});
  assert.ok(nodes.get('night-start').disabled);
  nodes.get('topic-ai').change({target:{checked:true}});
  nodes.get('night-start').click();
  assert.deepEqual(request,['night-start',{hours:2,goal:['ai']}]);
  const scores = Array(8).fill({exact:1});
  const score = {round:10,adapter:[2,3,4,5],base:[1,2,3,4],
    skills:goals[0].topics.map(topic=>({topic,of:16,base:10,adapter:12}))};
  state.night.run = {goal:'fullstack',phase:'done',started:Date.now(),rounds:10,examples:640,
    kept:6,rejected:4,tokens:120,protectedRounds:2,curriculum:2,balancedPractice:true,
    checks:[score],selected:{score},topicMix:{design:8,react:8,node:8,data:8},
    subjects:{base:scores,candidate:scores},grade:{stock:10,adapter:11,tasks:60,gained:2,lost:1}};
  render();
  assert.ok(nodes.has('night-start'));
  const run=state.night.run;
  Object.assign(run,{practical:true,phase:'grading',progress:66,selectionNote:'Round 10 performed best.'});
  state.night.busy=true;
  state.night.webAnswers=128;
  render();
  assert.ok(labels.includes('Full-stack check · 66 / 128'));
  state.night.busy=false;
  run.phase='done';
  const group={of:16,stock:8,adapter:9};
  run.web={stock:32,adapter:36,of:64,groups:goals[0].topics.map(topic=>({...group,topic})),
    review:{stock:16,adapter:18,of:32},repairs:group,workflows:group,
    checks:[{topic:'node',id:'flow-range-response',stock:false,adapter:true},
      {topic:'react',id:'flow-stale-replies',stock:false,adapter:false}],
    comparison:{gained:5,lost:1,p:.22,verdict:'unclear'}};
  render();
  assert.ok(labels.includes('Full-stack check · Original 32/64 → adapter 36/64 · Inconclusive'));
  assert.ok(labels.includes('Trace app behavior'));
  assert.ok(labels.includes('Round 10 performed best.'));
  assert.ok(labels.includes('Practice checks · Selected at round 10 · Goal 48/64 · General 14/64'));
  assert.ok(labels.includes('Gained · Node.js & APIs · range response'));
  assert.ok(labels.includes('Both missed · 1 task'));
  assert.ok(labels.includes('React & TypeScript · stale replies'));
  assert.ok(!labels.some(v=>v.includes('Workflow steps correct')));
  Object.assign(run.web,{changed:9,steps:{of:64,stock:32,adapter:38}});
  Object.assign(run,{transfer:true,restarts:1,replays:3,preferences:6});
  Object.assign(score,{workflows:goals[0].topics.map(topic=>({topic,base:1,adapter:2}))});
  render();
  assert.ok(labels.includes('Complete workflows · 4 → 8 out of 16'));
  assert.ok(labels.includes('Answers changed on 9 of 64 tasks. Workflow steps correct · 32 → 38 out of 64. Only complete tasks count toward the score.'));
  assert.ok(labels.includes('Passed validation'));
  assert.ok(labels.includes('Repair choices practiced · 6 · Mistakes revisited · 3'));
  Object.assign(run,{reviewing:true,phase:'probing',progress:2});
  Object.assign(state.night,{busy:true,feedbackReplies:4});
  render();
  assert.ok(labels.includes('Practicing repairs · 2 / 4'));
  state.night.busy=false;
  delete state.night.run;
  delete state.night.goals;
  render();
  assert.ok(!nodes.has('training-goal'));
  nodes.get('night-start').click();
  assert.deepEqual(request,['night-start',{hours:2}]);
});
