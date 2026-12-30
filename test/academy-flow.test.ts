// Exercise the real scheduling, correction, checkpoint and grading transitions.
// This file runs in its own Node test process. No GPU, server or real model.
import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosticCases } from '../src/core/academy/diagnostic.ts';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mocks = new Map([
  ['./night-worker.ts', `
    export const verifyBase = () => {}, checkedFile = (_,hash) => hash;
    export const features = () => async (_,validation,fix,correction) => {
      if (correction) globalThis.academySim.correct(validation,correction);
      return {labels:[0],x:"synthetic"};
    };
    export const nightWorker = () => globalThis.academySim.worker;
  `],
  ['./deep.ts', `
    export const attempts = 272;
    export async function tune(dir,model,row,seed,engine,signal,progress) {
      await engine(['head.gguf','layer.gguf'], async () => progress(1));
      return globalThis.academySim.select(row);
    }
  `],
  ['./worker.ts', 'export const capabilities=()=>({cuda:true}), validAdapter=()=>true;'],
  ['../engines/gguf.ts', 'export const readParts=()=>({parts:[{name:"output.weight",kind:"Q8_0",dims:[2048,248320],at:1}]});'],
  ['../adapters.ts', 'export const modelMark=()=>"mark";'],
  ['../brains/adapters.ts', 'export class BuiltinTextBrain { constructor(row){ this.row=row; } }'],
  ['../parts/benchmarks.ts', 'export const verifyLoaded=()=>{}, probeAnswer=(_,prompt,scale)=>globalThis.academySim.reply(prompt,scale);'],
]);

test('new overnight runs keep trusted corrections out of validation and grade the right file', async t => {
  const hook = registerHooks({
    resolve(specifier,context,next) {
      const source = mocks.get(specifier);
      if (source && context.parentURL?.endsWith('/academy/night.ts'))
        return {url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true};
      return next(specifier,context);
    },
  });
  t.after(() => { hook.deregister(); delete (globalThis as any).academySim; });
  const { Night } = await import('../src/core/academy/night.ts');
  for (const outcome of ['accepted','unavailable','late win','late loss','short budget','layer regression','interrupted web','web deadline','transfer','transfer unavailable']) await t.test(outcome, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'academy-flow-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const temp = path.join(dir,'round.part');
    const hashes:string[] = [];
    const transfer = outcome.startsWith('transfer');
    const starts = new Map<number,string>();
    const rates:number[]=[];
    let reviewCount=0;
    const full = transfer || ['accepted','layer regression','interrupted web','web deadline','transfer'].includes(outcome);
    let webCalls = 0, validationExamples = 0;
    const early = outcome.startsWith('late') || outcome==='short budget';
    const cases = diagnosticCases(27);
    let boundaries = 0, lessons = 0, corrections = 0, graded:string|undefined, published:string|undefined, tuning = 0;
    (globalThis as any).academySim = {
      reply(prompt:string,scale:number) {
        if (prompt.includes('Which replacement pair passes')) {
          assert.equal(scale,1);
          assert.ok(transfer && !tuning);
          reviewCount++;
          if (outcome==='transfer unavailable') throw new Error('Optional review failed');
          return '0';
        }
        const task = cases.find(c=>prompt.startsWith(c.instruction+'\n'));
        const wins = (outcome==='layer regression' && !tuning) || early && hashes.length===20 ? outcome!=='late win' : hashes.length===29 && outcome==='late win';
        return JSON.stringify({answers:task && scale && wins ? task.expected.slice(0,4) : [999,999,999,999]});
      },
      correct(validation:boolean,task:{answer:string;topic?:string}) {
        if (validation && task.topic) {
          validationExamples++;
          assert.ok(full);
          return;
        }
        assert.equal(validation,false);
        if (task.topic) { lessons++; return; }
        if (Array.isArray(JSON.parse(task.answer))) { boundaries++; return; }
        assert.equal(JSON.parse(task.answer).answers.length,4);
        corrections++;
      },
      worker: {
        temp, close:async()=>{},
        async next(msg:any) {
          if (!msg) return {ready:true,card:'RTX'};
          if (early && hashes.length===29) {
            if (outcome==='short budget') night.state.end=Date.now()+21*60000;
            night.stop('finish');
            throw new Error('User finished practice');
          }
          assert.equal(msg.batch.length,64);
          assert.equal(msg.contrast,transfer);
          if (transfer) {
            starts.set(hashes.length,msg.start);
            rates.push(msg.rate);
          }
          assert.equal(msg.balanced,full);
          if (hashes.length%10===0) assert.equal(msg.validation.length,full ? 48 : 32);
          assert.ok(hashes.length<40,'early stopping did not fire');
          const bytes = Buffer.from('GGUF'+hashes.length);
          fs.writeFileSync(temp,bytes);
          const sha256 = createHash('sha256').update(bytes).digest('hex');
          hashes.push(sha256);
          const scores = Array(4+msg.topicCount).fill({loss:.1,exact:3});
          return {sha256,preferences:0,calibrated:0,tokens:64,card:'RTX',cpu:0,gpu:1,previous:1,before:1,after:1-hashes.length/1000,
            initial:1,final:.5,subjects:{base:scores,candidate:scores,previous:scores}};
        },
      },
      select(row:any) {
        tuning++;
        if (!full) throw new Error('Unavailable');
        return {report:{kept:true,scales:[.125,0,0]},row:{...row,sha256:'combined'}};
      },
    };
    const brain = {row:{id:'b',name:'q',config:{modelPath:'fixture'}}};
    const core:any = {
      brains:{get:()=>brain,list:()=>[]},
      governor:{cancel(){},acquire:async()=>({engineUrl:'http://127.0.0.1',release(){}}),unload:async()=>{}},
      safety:{allowBrain:async()=>{}}, gpu:{measure:async()=>({kind:'nvidia',name:'RTX'})},
      engineInfo:async()=>({text:{backends:[{installed:true,backend:'cuda'}]}}),
      store:{getSetting:(_:string,d:unknown)=>d,setSetting:()=>{}},
      parts:{benchmarks:{
        repairGap:async()=>-.22,
        evaluateNight:async(_:string,file:string)=>{
          graded=file;
          if (outcome==='web deadline') night.state.end=Date.now()+10000;
        },saveNight:()=>({tasks:60}),
        evaluateWeb:async(_:string,file:string)=>{
          webCalls++;
          assert.equal(graded,file);
          assert.equal(night.state.grade.tasks,60);
          if (outcome==='interrupted web') throw new Error('Simulated truncated reply');
          return {of:64};
        },
      }},
    };
    const coach:any = {publishNight:(row:any)=>{published=row.sha256;}};
    const night:any = new Night(core,dir,()=>coach);
    night.state = {phase:'checking',end:Date.now()+3600000,brainId:'b',rounds:0,cursor:0,validation:0,kept:0,
      practical:full,transfer,balancedPractice:full,goal:full ? 'fullstack' : undefined,rejected:0,examples:0,tokens:0,checks:[],probeSeed:27,varied:true,curriculum:2};
    night.work = night.run(night.state);
    await night.work;
    assert.equal(night.state.phase,'done');
    if (early) {
      const winner = outcome==='late win' ? 29 : 20;
      assert.equal(hashes.length,29);
      assert.deepEqual(night.state.checks.map((c:any)=>c.round),outcome==='short budget' ? [10,20] : [10,20,29]);
      assert.equal(night.state.selected.score.round,winner);
      assert.equal(graded,hashes[winner-1]);
      assert.equal(published,graded);
      assert.equal(!!night.state.finalCheckNote,outcome==='short budget');
      return;
    }
    if (transfer) {
      assert.equal(hashes.length,30);
      assert.deepEqual(night.state.checks.map((s:any)=>s.round),[5,10,20,30]);
      assert.equal(night.state.restarts,2);
      assert.equal(night.state.selected.score.round,5);
      assert.equal(night.state.selected.score.workflows.length,4);
      assert.equal(starts.get(10),hashes[4]);
      assert.equal(starts.get(20),hashes[4]);
      assert.ok(rates[10] < rates[9]*.75 && rates[20] < rates[19]*.75);
      assert.equal(reviewCount,outcome==='transfer' ? 12 : 3);
      assert.equal(night.state.replays>0,outcome==='transfer');
      assert.equal(night.state.skippedReviews ?? 0,outcome==='transfer' ? 0 : 3);
      assert.equal(night.state.feedback,undefined);
      assert.equal(graded,'combined');
      assert.equal(night.state.web.of,64);
      return;
    }
    assert.equal(hashes.length,40);
    assert.equal(webCalls,full && outcome!=='web deadline' ? 1 : 0);
    assert.equal(validationExamples,full ? 16 : 0);
    if (full) {
      assert.equal(night.state.layerCheck.skills.length,4);
      assert.match(night.state.selectionNote,/Round 10/);
      if (outcome==='interrupted web' || outcome==='web deadline') {
        assert.equal(night.state.web,undefined);
        assert.match(night.state.webNote,outcome==='web deadline' ? /No time left/ : /incomplete/);
      } else assert.equal(night.state.web.of,64);
    }
    assert.equal(boundaries,full ? 160 : 0);
    assert.equal(lessons,full ? 40*32 : 0);
    assert.equal(night.state.checks[0].skills?.length,full ? 4 : undefined);
    if (full) assert.equal(night.state.checks[0].skills[0].of,16);
    if (full) assert.deepEqual(night.state.topicMix,{design:8,react:8,node:8,data:8});
    assert.equal(night.state.checks.length,4);
    assert.equal(night.state.selected.row.sha256,hashes[9]);
    if (outcome==='layer regression') assert.equal(corrections,0);
    else assert.ok(corrections>0);
    assert.equal(night.state.corrections,corrections);
    assert.equal(tuning,1);
    const promoted = full && outcome!=='layer regression';
    assert.equal(graded,promoted?'combined':hashes[9]);
    assert.equal(published,graded);
    assert.equal(night.state.grade.tasks,60);
    assert.equal(night.state.tuning.kept,promoted);
  });
});
