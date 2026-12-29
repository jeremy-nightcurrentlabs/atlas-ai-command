export const API_VERSION=1;
export const VERSION='2.0.0-alpha.4';
import {runJob} from './engine.mjs';
import {fileJob} from './files.mjs';
export {runJob,fileJob,fileJob as codingJob};
export {revision} from './revision.mjs';

// Operational boundary. Atlas owns all writes, undo and fallback decisions.
export async function repairInAtlas(input,host,options={}) {
  const decline=reason=>({owner:'atlas',status:'not-suitable',reason,fallbackAllowed:true,
    calls:0,probes:0,checks:0,trace:[],omitted:[],proposal:null});
  if (options.enabled!==true) return decline('disabled');
  if (options.apiVersion!==API_VERSION) return decline('incompatible-interface');
  if (!options.draft) return decline('missing-draft');
  if (![options.contextTokens,options.maxTokens,options.deadlineMs,options.attempts].every(Number.isSafeInteger))
    return decline('missing-host-limits');
  if (options.attempts<1||options.deadlineMs<=0||options.maxTokens<1||options.contextTokens<=options.maxTokens)
    return decline('no-host-budget');
  const job=fileJob({onOmit:'decline',...input},options);
  const result=await runJob(job,host,options);
  return {...result,owner:result.fallbackAllowed?'atlas':'codeforge'};
}
