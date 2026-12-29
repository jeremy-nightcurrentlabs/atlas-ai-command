import {revision} from '../embedded/v2/index.mjs';
import {runRepair} from './files.mjs';
import {scrub} from './diagnostics.mjs';
import {createHash} from 'node:crypto';
import {runFeature} from './feature.mjs';

class Incomplete extends Error {}
function expect(condition,reason='incomplete-observation') {
  if (!condition) throw new Incomplete(reason);
}

const kinds=['build','startup','runtime','browser'];
const idOK=id=>typeof id==='string' && id.trim() && id.length<=500 && scrub(id)===id;

// Only allowlisted public fields enter the feedback. The host must sanitize
// observations before passing them here. Never send command lines or raw logs.
function summarize(report,kind,phase) {
  const gate='scenario/'+kind;
  if (report?.completed===false && (phase==='candidate'||report.timedOut===true))
    return [{id:gate,pass:false,detail:kind+' did not complete before the host limit'}];
  expect(report?.completed===true && Array.isArray(report.errors));
  const {exitCode,ready,exercised,crashed}=report;
  expect(exitCode===undefined || Number.isSafeInteger(exitCode));
  for (const flag of [ready,exercised,crashed]) expect(flag===undefined || typeof flag==='boolean');
  if (kind==='build'||kind==='runtime') expect(exitCode!==undefined || crashed===true);
  if (kind==='startup') expect(ready!==undefined);
  if (kind==='browser') expect(exercised===true || crashed===true);
  const details=[kind];
  if (exitCode!==undefined) details.push('exit code '+exitCode);
  if (crashed) details.push('process crashed');
  if (ready===false) details.push('readiness condition failed');
  if (exercised===false) details.push('scenario failed to run');
  const pass=!(crashed||ready===false||exercised===false||(exitCode!==undefined&&exitCode!==0));
  const rows=[{id:gate,pass,detail:details.join(' ')}],seen=new Set();
  const count=report.errors.length;
  for (const error of report.errors.slice(0,128)) {
    expect(typeof error==='string' && error.trim());
    const detail=scrub(error).slice(0,8192).toWellFormed();
    const identity=detail.replace(/(\.[\w-]+)(?::\d+(?::\d+)?|\(\d+(?:,\s*\d+)?\))/g,'$1')
      .replace(/\b(line|column|col)\s*[:=]?\s*\d+\b/gi,'$1').replace(/\s+/g,' ').trim();
    const id=gate+'/'+createHash('sha256').update(identity).digest('hex').slice(0,24);
    if (!seen.has(id)) rows.push({id,pass:false,detail});
    seen.add(id);
  }
  if(count>128) rows.push({id:kind+'/overflow',pass:false,detail:
    count+' diagnostics, showing first 128, '+(count-128)+' omitted'});
  return rows;
}

function regressions(rows,roster) {
  expect(Array.isArray(rows)&&rows.length>0&&rows.length<=4096,'missing-regression-checks');
  const seen=new Set(),checks=[];
  for (const row of rows) {
    expect(idOK(row?.id) && !seen.has(row.id) && typeof row.pass==='boolean' &&
      (row.detail===undefined||typeof row.detail==='string'),'invalid-regression-checks');
    seen.add(row.id);
    checks.push({id:'project/'+row.id,pass:row.pass,detail:scrub(row.detail??'').slice(0,8192).toWellFormed()});
  }
  if (!roster.size) for (const id of seen) roster.add(id);
  for (const id of roster) if (!seen.has(id))
    checks.push({id:'project/'+id,pass:false,detail:'Expected check did not run'});
  return checks;
}
export async function recoverFailure(input,host,options={}) {
  return runFeature('recoverFailure',host,options,async ctx=>{
    const kind=input?.kind;
    let observations=0,regressionRuns=0;
    const stop=(status,reason)=>({status,reason,proposal:null,observations,regressionRuns});
    if (!kinds.includes(kind)||!options.draft) return stop('not-suitable','missing-scenario-or-draft');
    if (!ctx.remaining()) return stop('budget-exhausted','no-repair-calls');
    if (![host.generate,host.observe,host.accept].every(f=>typeof f==='function') ||
        (host.check!==undefined&&typeof host.check!=='function'))
      return stop('not-suitable','missing-host-callback');
    const ids=options.checkIds??[];
    if (!Array.isArray(ids)||ids.length>4096||!ids.every(idOK)||new Set(ids).size!==ids.length||
        (ids.length&&!host.check)) return stop('not-suitable','invalid-regression-roster');
    const roster=new Set(ids);
    const base=input.units??input.files;
    if (!base) return stop('not-suitable','missing-base');
    const identity=()=>JSON.stringify([revision(input.units??input.files),revision(input.context??{}),
      revision(options.draft),input.create,input.approvedFiles,input.allowDelete,input.allowRename,input.extensions,
      input.kind,options.checkIds]);
    let original;
    try {
      original=identity();
    } catch {return stop('not-suitable','invalid-selection')}
    ctx.watch(()=>{try{return identity()===original}catch{return false}});
    const transition=new Error('build now runs');
    let nextDraft,nextReport,repairDraft=options.draft;
    async function inspect(units,limits,phase) {
      if (nextReport && phase==='candidate' && revision(units)===revision(nextDraft)) {
        const cached=nextReport;
        nextReport=null;
        return cached;
      }
      await ctx.progress({phase,kind});
      observations++;
      const report=await ctx.invoke(host.observe,units,Object.freeze({...limits,kind,phase}));
      const scenario=summarize(report,kind,phase);
      const green=scenario.every(row=>row.pass);
      if (phase==='reproduce' && green) throw new Incomplete('not-reproduced');
      if (!host.check || !green) return scenario;
      regressionRuns++;
      const rows=regressions(await ctx.invoke(host.check,units,limits),roster);
      // Establish a new baseline only when the program first becomes runnable.
      // This is still the same job, deadline, and remaining generation budget.
      if (phase==='candidate' && regressionRuns===1 && rows.some(r=>!r.pass) && ctx.remaining()) {
        nextDraft=units;
        nextReport=[...scenario,...rows];
        throw transition;
      }
      return [...scenario,...rows];
    }
    for (;;) try {
      const offset=(options.attempts??3)-ctx.remaining();
      const result=await runRepair({...input,onOmit:'decline'},{
        generate:messages=>ctx.generate(messages,'recover-'+kind),
        countTokens:host.countTokens?(messages,limits)=>ctx.invoke(host.countTokens,messages,limits):undefined,
        check:(units,limits)=>inspect(units,limits,observations?'candidate':'reproduce'),
        async accept(units,limits) {
          const final=await inspect(units,limits,'confirm');
          if (!final.every(row=>row.pass)) return false;
          return ctx.invoke(host.accept,units,limits);
        }
      },{
        enabled:true,draft:repairDraft,attempts:ctx.remaining(),
        checkIds:['scenario/'+kind,...Array.from(roster,id=>'project/'+id)],
        contextTokens:ctx.limits.contextTokens,maxTokens:ctx.limits.maxTokens,
        deadlineMs:ctx.limits.deadlineMs,signal:ctx.signal,probes:0
      });
      return {status:result.status,reason:result.reason,proposal:result.proposal,
        observations,regressionRuns,trace:result.trace.map(e=>({...e,call:e.call+offset}))};
    } catch (error) {
      if (error===transition) {repairDraft=nextDraft;continue}
      if (!(error instanceof Incomplete)) throw error;
      return stop(error.message==='not-reproduced'?'not-suitable':'inconclusive',error.message);
    }
  });
}
