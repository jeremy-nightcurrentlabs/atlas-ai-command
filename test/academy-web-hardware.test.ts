// Opt in with a path to the exact supported Qwen model. Never start Atlas or
// use its database, adapter history, live engine or model settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {newEngineKey,engineAuth} from '../src/core/engines/key.ts';
import {readParts} from '../src/core/engines/gguf.ts';
import {engine,interpreter} from '../src/core/academy/worker.ts';
import {checkedFile,verifyBase,features,nightWorker} from '../src/core/academy/night-worker.ts';
import {labPlan,labValidation} from '../src/core/academy/labs.ts';
import {part} from '../src/core/parts/benchmarks.ts';
import {regressions} from '../src/core/academy/night.ts';

const model = process.env.ATLAS_TEST_WEB_MODEL;
test('isolated RTX rounds and paired coding and web assessments on the pinned Qwen model',{skip:!model}, async t=>{
  assert.ok(model && path.isAbsolute(model));
  const python = interpreter('.data/academy');
  assert.ok(python,'Set ATLAS_ACADEMY_PYTHON to a working Python with NumPy.');
  process.env.ATLAS_ACADEMY_PYTHON ??= python;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'atlas-lab-test-'));
  t.after(()=>fs.rmSync(temp,{force:true,recursive:true,maxRetries:4}));
  const signal = AbortSignal.timeout(12*60_000);
  await verifyBase(model,signal);
  const output = readParts(model).parts.find(p=>p.name==='output.weight');
  assert.ok(output && output.kind==='Q8_0' && output.dims.join()==='2048,248320');
  const keyFile = path.join(temp,'test.key');
  newEngineKey(keyFile);

  async function serve<T>(args:string[],use:(url:string)=>Promise<T>) {
    const portServer = createServer();
    portServer.listen(0,'127.0.0.1');
    await once(portServer,'listening');
    const address = portServer.address();
    assert.ok(address && typeof address==='object');
    const url = 'http://127.0.0.1:'+address.port;
    portServer.close();
    await once(portServer,'close');
    const server = spawn(path.join(engine,'llama-server.exe'),[
      '-m',model!, '--host','127.0.0.1','--port',String(address.port),'--api-key-file',keyFile,
      '-c','4096','-np','1','--no-webui','--jinja','--cache-ram','0',
      '--moe-cache-fit','--fit','on','--fit-target','1792','--load-mode','mmap',...args,
    ],{windowsHide:true,stdio:'ignore',signal});
    let failed=false;
    server.on('error',()=>{failed=true;});
    const closed = new Promise<void>(resolve=>server.once('close',()=>resolve()));
    try {
      for (;;) {
        signal.throwIfAborted();
        if (failed || server.exitCode!==null) throw new Error('Test engine could not start.');
        const health = await fetch(url+'/health',{headers:engineAuth(),signal,redirect:'error'}).catch(()=>undefined);
        await health?.body?.cancel();
        if (health?.ok) break;
        await wait(500,undefined,{signal});
      }
      return await use(url);
    } finally {
      if (server.exitCode===null && !server.killed) server.kill();
      await closed;
    }
  }

  const result = await serve(['--embeddings','--pooling','none','--embd-normalize','-1','-b','1024','-ub','1024'],async url=>{
    const worker=nightWorker(temp,model,output.at,signal);
    try {
      const ready=await worker.next();
      assert.ok(ready.ready && ready.card.includes('RTX'));
      const extract=await features(url,signal,true,true);
      const validation=[];
      for (let i=0;i<32;i++) validation.push(await extract(i,true));
      for (const task of labValidation('fullstack',123)) validation.push(await extract(validation.length,true,false,task));
      let start:string|null=null, candidate='', best=Infinity;
      for (const round of [0,1]) {
        const batch=[];
        const cursor=round*64;
        for (let i=0;i<32;i++) batch.push(await extract(cursor+i,false));
        for (const task of labPlan('fullstack',cursor)) batch.push(await extract(cursor+batch.length,false,false,task));
        const row=await worker.next({validation:round===0?validation:undefined,batch,start,seed:821+round,
          rate:.0015/Math.sqrt(1+Number(!!start)/12),balanced:true,topicCount:4});
        assert.equal(row.tokens,batch.reduce((n,r)=>n+r.labels.length,0));
        assert.ok(row.gpu>0 && row.cpu===0 && Number.isFinite(row.after));
        const blocked=regressions(row.subjects,['design','react','node','data']);
        fs.renameSync(worker.temp,path.join(temp,'qwen4-'+row.sha256+'.gguf'));
        candidate=checkedFile(temp,row.sha256);
        if (start) assert.ok(Math.abs(row.previous-best)<1e-4,'reloaded validation score changed');
        if (!blocked.length && row.after+1e-5 < Math.min(row.previous,best)) {
          start=candidate;
          best=row.after;
        }
        t.diagnostic(JSON.stringify({round:round+1,card:row.card,tokens:row.tokens,initial:row.initial,final:row.final,previous:row.previous,after:row.after,blocked,kept:start===candidate}));
      }
      return start ?? candidate;
    } finally { await worker.close(); }
  });
  // This intentionally exercises the transport even for a rejected round.
  // A disposable candidate is never published, enabled or recorded as a win.
  const core:any={paths:{root:temp},parts:{},ownerSwitch:{on(){}}};
  await part.install({core,routes:{}} as any);
  await serve(['--lora',result],async url=>{
    let done=0;
    const standard=await core.parts.benchmarks.evaluateNight(url,result,signal,(n:number)=>{done=n;});
    assert.equal(done,120);
    t.diagnostic(JSON.stringify({stock:standard.setups.stock.solved,adapter:standard.setups.adapter.solved,of:standard.checks.length}));
    done=0;
    const report=await core.parts.benchmarks.evaluateWeb(url,result,signal,(n:number)=>{done=n;});
    assert.equal(done,128);
    assert.equal(report.of,64);
    t.diagnostic(JSON.stringify({stock:report.stock,adapter:report.adapter,of:report.of,groups:report.groups,workflows:report.workflows}));
  });
});
