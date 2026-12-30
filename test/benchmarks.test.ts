import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import fs, { readFileSync } from 'node:fs';
import { problems, compare } from '../src/core/academy/problems.ts';
import { diagnose, diagnosticCases, diagnosticAnswers } from '../src/core/academy/diagnostic.ts';
import { breakdown, runPairs, pairedDecision, complete, part, probeAnswer, verifyLoaded } from '../src/core/parts/benchmarks.ts';
import { freshGrammar } from '../src/core/academy/exam.ts';
import { functionalProblems } from '../src/core/academy/functional.ts';

test('each regression exercise accepts an exposing test with controls and rejects duplicate or incorrect results', () => {
  const fixtures = JSON.parse(readFileSync(new URL('../src/core/academy/regression.json', import.meta.url), 'utf8'));
  assert.equal(new Set(problems.map((t) => t.id)).size, 32);
  assert.equal(fixtures.length, 16);
  for (const f of fixtures) {
    const t = problems.find((x) => x.id === f.id)!;
    const hit = f.hits[0],
      control = f.answers.findIndex((_: unknown, i: number) => !f.hits.includes(i));
    const other = f.answers.findIndex((_: unknown, i: number) => i !== hit && i !== control);
    const rows = [hit, control, other].map((i) => [i, f.answers[i]]);
    assert.ok(t.formatted(rows), f.id);
    assert.ok(!t.formatted([[hit, {}], rows[1], rows[2]]));
    assert.ok(t.grade(JSON.stringify(rows)), f.id);
    assert.ok(!t.grade(JSON.stringify([rows[0], rows[0], rows[1]])));
    assert.ok(!t.grade(JSON.stringify([[hit, {}], rows[1], rows[2]])));
    assert.ok(!t.grade('Here is a solution: ' + JSON.stringify(rows)));
  }
  assert.ok(!problems[0].grade('[[0,[1,3,5]],[2,[]],[4,[1,3]]]'));
  assert.ok(problems[1].grade('{"before":"-","after":"+"}'));
  assert.ok(!problems[1].grade('{"before":"-","after":"+" ,"extra":"ignored"}'));
});

test('paired evidence requires all 32 tasks and a clear improvement', () => {
  assert.equal(compare(10, 0, 31).verdict, 'too-small');
  assert.equal(compare(0, 0, 32).p, 1);
  assert.equal(compare(5, 0, 32).verdict, 'unclear');
  assert.equal(compare(6, 0, 32).verdict, 'better');
  assert.equal(compare(0, 6, 32).verdict, 'worse');
  assert.equal(compare(9, 0, 32).p, 0.00390625);
  assert.equal(compare(10, 7, 32).verdict, 'unclear');
});

test('pairs alternate order, record format failures and discard interrupted comparisons', async () => {
  const ac = new AbortController(),
    requests: string[] = [],
    progress: number[] = [];
  const report = await runPairs(
    async (task, side) => {
      requests.push(task.id + ' ' + side);
      return { text: side === 'adapter' ? '{"before":"-","after":"+"}' : 'invalid', tokens: 10 };
    },
    (n) => progress.push(n),
    ac.signal,
  );
  assert.equal(report.setups.stock.unreadable, 60);
  assert.equal(report.setups.adapter.solved, 1);
  assert.equal(report.against.adapter.verdict, 'unclear');
  assert.equal(progress.at(-1), 120);
  assert.equal(new Set(requests).size, 120);
  assert.deepEqual(requests.slice(0, 6), [
    'stride-tests stock',
    'stride-tests adapter',
    'offset stock',
    'offset adapter',
    'utf-index-tests adapter',
    'utf-index-tests stock',
  ]);
  await assert.rejects(
    runPairs(
      async () => {
        ac.abort();
        return { text: '{}', tokens: 1 };
      },
      () => assert.fail(),
      ac.signal,
    ),
    { name: 'AbortError' },
  );
});

test('format failures, truncation and answer accuracy are separate, with a fallback for old records',async()=>{
  const r=await runPairs(async(task,side)=>{
    const text=task.id==='offset'?JSON.stringify({before:'-',after:side==='adapter'?'+':'?'}):side==='stock'?'[]':'';
    return {text,tokens:20,truncated:!text};
  },()=>{},new AbortController().signal);
  const d=breakdown(r)!;
  assert.equal(d.paired?.of,1);
  assert.equal(d.paired?.stock.correct,0);
  assert.equal(d.paired?.adapter.correct,1);
  assert.equal(d.paired?.stock.shape,59);
  assert.equal(d.paired?.adapter.limit,59);
  assert.equal(d.groups[1].adapter,1);
  for(const c of r.checks)delete c.format;
  assert.equal(breakdown(r)?.paired,undefined);
  assert.equal(compare(7,1,32).p,0.0703125);
});

test('logic check grades 512 distinct cases in matched batches without counting them as independent wins',async()=>{
  const families=diagnosticCases(42);
  assert.equal(families.length,32);
  assert.equal(new Set(families.flatMap(f=>f.inputs.map(xs=>String(xs)))).size,512);
  assert.deepEqual(families,diagnosticCases(42));
  assert.notDeepEqual(families,diagnosticCases(43));
  const prompts=new Map<string,string>();
  let done=0;
  const result=await diagnose(async({prompt},side)=>{
    const i=Math.floor(done/2);
    const f=families[Math.floor(i/4)];
    assert.ok(prompt.startsWith(f.instruction));
    if(done%2===0) prompts.set(prompt,side);
    else assert.equal(prompts.get(prompt),side==='stock'?'adapter':'stock');
    const answers=f.expected.slice(i%4*4,i%4*4+4);
    assert.ok(answers.every(n=>Number.isInteger(n)&&Math.abs(n)<10000));
    return {text:JSON.stringify(side==='adapter'?answers:answers.map(x=>x+1))};
  },n=>{done=n;},new AbortController().signal,42);
  assert.equal(done,diagnosticAnswers);
  assert.equal(prompts.size,128);
  assert.ok(result.rows.every(r=>r.gained===16&&r.lost===0&&r.stock===0&&r.adapter===16));
  assert.ok(!('verdict' in result));
});

test('interrupted and malformed logic checks never produce a score',async()=>{
  const ac=new AbortController();
  for(const text of ['[0,1,2]', '[1,2,3,null]', 'not JSON']){
    await assert.rejects(diagnose(async()=>({text}),()=>assert.fail(),ac.signal));
  }
  await assert.rejects(diagnose(async()=>{ac.abort();return {text:'[1,2,3,4]'};},()=>assert.fail(),ac.signal),{name:'AbortError'});
});

test('SQL answer keys agree with SQLite on duplicate, signed and zero values', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE t(v INTEGER)');
    const add = db.prepare('INSERT INTO t VALUES (?)');
    for (const family of diagnosticCases(42).filter(f => f.category === 'SQL results')) {
      const query = db.prepare(family.instruction.split('\n')[1]);
      family.inputs.forEach((xs, i) => {
        db.exec('DELETE FROM t');
        for (const x of xs) add.run(x);
        assert.equal(Object.values(query.get()!)[0] ?? 0, family.expected[i], family.name);
      });
    }
  } finally {
    db.close();
  }
});

test('a net win cannot hide function failures or regression in a category', () => {
  const pairs = Array.from({ length: 44 }, (_, i) => ({
    id: String(i), category: i < 16 ? 'Regression tests' : i < 32 ? 'Repairs' : 'Function tests',
    stock: false, adapter: i < 14,
  }));
  assert.equal(pairedDecision(pairs).verdict, 'unclear');
  pairs[33].adapter = true;
  assert.equal(pairedDecision(pairs).verdict, 'better');
  pairs[20].stock = true;
  assert.equal(pairedDecision(pairs).verdict, 'unclear');
});

test('legacy results stay readable but a truncated current suite cannot be saved', async () => {
  const result = await runPairs(async () => ({text:'invalid',tokens:5}), () => {}, new AbortController().signal);
  result.checks.length = 44;
  for (const side of Object.values(result.setups)) side.of = side.unreadable = 44;
  const record = {...result, suite:'codeforge-paired-v2', finished:true, tasks:44, lora:{id:'a@1',strength:1}};
  assert.ok(complete(record));
  assert.ok(!complete({...record, suite:'codeforge-paired-v3'}));
  record.checks.length = 32;
  record.tasks = 32;
  for (const side of Object.values(record.setups)) side.of = side.unreadable = 32;
  assert.ok(!complete(record));
  record.suite = 'codeforge-paired-v1';
  assert.ok(complete(record));
});

const url = 'http://127.0.0.1:8765';
const signal = new AbortController().signal;
const completion = (content: string, finish_reason = 'stop', reasoning_content = '') =>
  Response.json({choices: [{message: {content, reasoning_content}, finish_reason}]});

test('probes constrain exactly four integers and only change adapter strength', async t => {
  const calls: any[] = [];
  let reply = () => completion('{"answers":[-7,0,12345,2]}');
  t.mock.method(globalThis, 'fetch', async (endpoint: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    if (endpoint === url + '/lora-adapters') return Response.json([{id:0, path:'trial.gguf'}]);
    assert.equal(endpoint, url + '/v1/chat/completions');
    calls.push(JSON.parse(String(init.body)));
    return reply();
  });
  await verifyLoaded(url, 'trial.gguf', signal);
  await assert.rejects(verifyLoaded(url, 'other.gguf', signal));
  await assert.rejects(probeAnswer('https://example.org', 'task', 1, signal));
  await assert.rejects(probeAnswer(url, 'task', 0.5, signal));
  await assert.rejects(probeAnswer(url, 'task', 1, AbortSignal.abort()), {name:'AbortError'});
  assert.equal(calls.length, 0);
  for (const strength of [0,1]) {
    assert.equal(await probeAnswer(url, 'task', strength, signal), '{"answers":[-7,0,12345,2]}');
    assert.deepEqual(calls[strength].lora, [{id:0, scale:strength}]);
  }
  assert.deepEqual(calls[1], {...calls[0], lora:calls[1].lora});
  assert.equal(calls[0].chat_template_kwargs.enable_thinking, false);
  assert.match(calls[0].grammar, /^root ::= .*answers.*integer.*integer.*integer.*integer/);
  for (const text of ['oops', '[1,2,3,4]', '{"answers":[1,2,3]}', '{"answers":[1,2,3,4,5]}',
    '{"answers":[1,2,3,4.1]}', '{"answers":[1,2,3,4],"extra":1}']) {
    reply = () => completion(text);
    await assert.rejects(probeAnswer(url, 'task', 0, signal));
  }
  reply = () => completion('{"answers":[1,2,3,4]}', 'length');
  await assert.rejects(probeAnswer(url, 'task', 0, signal));
  reply = () => completion('{"answers":[1,2,3,4]}', 'stop', 'reasoning');
  await assert.rejects(probeAnswer(url, 'task', 0, signal));
});

test('overnight pairs share grammar, prompt and decoding settings, and fail closed on invalid JSON', async t => {
  const core: any = {paths:{root:'unused-test-directory'}, parts:{}, ownerSwitch:{on(){}}};
  await part.install({core, routes:{}} as any);
  const fixtures = JSON.parse(readFileSync(new URL('../src/core/academy/regression.json', import.meta.url), 'utf8'));
  const tasks = [...problems, ...functionalProblems];
  const calls = new Map<string, any>();
  let malformed = false;
  t.mock.method(globalThis, 'fetch', async (endpoint: string, init: RequestInit) => {
    if (endpoint === url + '/lora-adapters') return Response.json([{id:0,path:'trial.gguf'}]);
    if (malformed) return completion('private malformed reply');
    const {lora, ...body} = JSON.parse(String(init.body));
    const prompt = body.messages[0].content;
    const task = tasks.find(p => p.prompt === prompt);
    assert.equal(body.grammar, task?.grammar ?? freshGrammar);
    assert.match(body.grammar, /^root ::=/);
    assert.equal(body.temperature, 0);
    assert.equal(body.chat_template_kwargs.enable_thinking, false);
    assert.equal(body.cache_prompt, false);
    const previous = calls.get(prompt);
    if (previous) {
      assert.deepEqual(previous.body, body);
      assert.deepEqual(lora, [{id:0,scale:1-previous.scale}]);
    } else calls.set(prompt, {body, scale:lora[0].scale});
    if (!task) return completion("0");
    const f = fixtures.find((x:any) => x.id === task.id);
    if (f) return completion(JSON.stringify([0,1,2].map(i => [i,f.answers[i]])));
    return completion(functionalProblems.some(p => p.id === task.id) ? '["odd","square"]' : '{"before":"-","after":"+"}');
  });
  const evaluate = () => core.parts.benchmarks.evaluateNight(url, 'trial.gguf', signal, () => {});
  const result = await evaluate();
  assert.equal(calls.size, 60);
  assert.equal(result.setups.adapter.solved, result.setups.stock.solved);
  const report = {...result, suite:'codeforge-paired-v4', finished:true, tasks:60, lora:{id:'a@1',strength:1}};
  assert.ok(complete(report));
  assert.ok(!complete({...report, examSeed:undefined}));
  assert.ok(!complete({...report, examSeed:crypto.randomUUID()}));
  assert.ok(!complete({...report, checks:[...report.checks.slice(0,-1), report.checks[44]]}));
  const prior = {...report, suite:'codeforge-paired-v3', tasks:44, checks:report.checks.slice(0,44), setups:structuredClone(report.setups)};
  for (const side of ['stock','adapter'] as const) {
    prior.setups[side].of = 44;
    prior.setups[side].solved = prior.checks.filter(c => c[side]).length;
  }
  assert.ok(complete(prior));
  const routes: any = {};
  const restored: any = {
    paths: core.paths, parts: {codeforge:{on:()=>true}}, ownerSwitch:core.ownerSwitch,
    brains:{list:()=>[]},
  };
  t.mock.method(fs,'readFileSync', (file: string) =>
    file.endsWith('codeforge-comparisons.json') ? JSON.stringify([prior]) : '[]');
  await part.install({core:restored, routes} as any);
  assert.equal(routes['GET /api/benchmarks']().history[0].outdated, true);
  assert.deepEqual(restored.parts.benchmarks.scoresFor('a@1'), []);
  assert.ok(!complete({...prior, suite:'codeforge-paired-v4'}));
  assert.ok(!functionalProblems[0].formatted(['sum','odd']));
  assert.ok(!functionalProblems[0].formatted(['unknown']));
  malformed = true;
  await assert.rejects(evaluate(), (error: Error) => {
    assert.match(error.message, /JSON shape/);
    assert.doesNotMatch(error.message, /private/);
    return true;
  });
});
