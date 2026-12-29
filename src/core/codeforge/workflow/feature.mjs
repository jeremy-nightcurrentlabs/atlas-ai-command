// Only the host can enable a feature. Each invocation owns one finite budget.
// A rejection from the host remains an integration error, never a model loss.
class Stop extends Error {
  constructor(status, reason=status) { super(reason); this.status=status; }
}
function budget(n, min, max) {
  if (!Number.isSafeInteger(n) || n<min || n>max) throw new RangeError('Invalid feature budget');
  return n;
}

export const FEATURE_DEFAULTS=Object.freeze({
  deriveChecks:false, recoverFailure:false, competeSolutions:false
});

export async function runFeature(feature,host,options,run) {
  const start=performance.now();
  let calls=0,reasoningCharged=0;
  const diagnostics={stages:{},features:{}};
  const finish=result=>({...result,feature,calls,reasoningCharged,elapsedMs:Math.ceil(performance.now()-start),
    diagnostics:{...diagnostics,outcome:result.reason}});
  if (options?.enabled!==true) return finish({status:'disabled',reason:'disabled',proposal:null});
  const attempts=budget(options.attempts??3,0,8);
  const contextTokens=budget(options.contextTokens??98304,512,1048576);
  const maxTokens=budget(options.maxTokens??Math.min(20480,Math.floor(contextTokens/3)),1,contextTokens-1);
  const reasoningCap=budget(options.reasoningCap??Math.min(maxTokens,8192),0,maxTokens);
  const deadlineMs=budget(options.deadlineMs,1,2147483647);
  const clock=new AbortController();
  const signal=options.signal?AbortSignal.any([options.signal,clock.signal]):clock.signal;
  const limits=Object.freeze({signal,contextTokens,maxTokens,reasoningCap,deadlineMs,context:Object.freeze({})});
  let current,effort,ceiling=attempts;
  function setEffort(risk) {
    effort=risk.route;
    ceiling=Math.min(attempts,effort==='low'?1:3);
    diagnostics.risk=risk;
    (diagnostics.routes??=[]).push({...risk,afterCalls:calls});
  }
  function guard() {
    if (performance.now()-start>=deadlineMs) clock.abort();
    if (signal.aborted) throw new Stop(clock.signal.aborted?'timeout':'cancelled');
    if (current && !current()) throw new Stop('stale-input','source-or-permissions-changed');
  }
  async function invoke(fn,...args) {
    guard();
    const result=await fn(...args);
    guard();
    return result;
  }
  async function progress(event) {
    guard();
    if (host.onProgress) await invoke(host.onProgress,Object.freeze({...event,feature,calls}));
  }
  async function measure(messages) {
    guard();
    const size=Buffer.byteLength(JSON.stringify(messages));
    if (size>8388608) return Infinity;
    const tokens=host.countTokens?await invoke(host.countTokens,structuredClone(messages),limits):size+256;
    if (!Number.isSafeInteger(tokens)||tokens<1) throw new TypeError('Invalid token count');
    return tokens;
  }
  async function fits(messages) {
    return await measure(messages)+maxTokens<=contextTokens;
  }
  async function reply(messages,stage) {
    guard();
    if (calls>=ceiling) throw new Stop('budget-exhausted','call-budget');
    const tokens=await measure(messages);
    if(!Number.isFinite(tokens)) throw new Stop('context-exhausted','input-too-large');
    if (tokens+maxTokens>contextTokens) throw new Stop('context-exhausted','context-budget');
    if (typeof host.generate!=='function') throw new TypeError('Missing host generator');
    await progress({phase:'generate',stage,index:calls,reasoningCap});
    guard();
    const index=calls++;
    const stats=diagnostics.stages[stage]??={calls:0};
    stats.calls++;
    if(host.countTokens) stats.inputTokens=(stats.inputTokens??0)+tokens;
    // Reserve before dispatch so interrupted requests are never free.
    reasoningCharged+=reasoningCap;
    const factor=effort==='low'?0.25:effort==='medium'?0.6:1;
    const suggestion=effort?{effort,maxThinkingTokens:Math.floor(reasoningCap*factor),
      maxTokens:Math.max(1,Math.ceil(maxTokens*factor))}:{};
    const response=await invoke(host.generate,messages,index,Object.freeze({...limits,feature,stage,...suggestion}));
    const text=typeof response==='string'?response:response?.text;
    if (typeof text!=='string'||!text.isWellFormed()||Buffer.byteLength(text)>8388608)
      throw new TypeError('Invalid model response');
    const truncated=response?.truncated===true;
    if (typeof response!=='string') {
      if(response.truncated!==undefined&&typeof response.truncated!=='boolean')
        throw new TypeError('Invalid truncation flag');
      if(truncated) stats.truncated=(stats.truncated??0)+1;
      if(!truncated||response.reasoningTokens!==undefined) {
        const spent=budget(response.reasoningTokens,0,reasoningCap);
        stats.reasoningTokens=(stats.reasoningTokens??0)+spent;
        reasoningCharged-=reasoningCap-spent;
      }
      for(const k of ['tokens','inputTokens','outputTokens']) {
        if(k==='inputTokens'&&host.countTokens) continue;
        const n=response[k]??response.usage?.[k];
        if(Number.isSafeInteger(n)&&n>=0) stats[k]=(stats[k]??0)+n;
      }
    }
    return {text,truncated};
  }
  async function generate(messages,stage) {
    return (await reply(messages,stage)).text;
  }
  const timer=setTimeout(()=>clock.abort(),deadlineMs);
  let interrupt;
  try {
    guard();
    const cancelled=new Promise((_,reject)=>{
      interrupt=()=>reject(new Stop(clock.signal.aborted?'timeout':'cancelled'));
      signal.addEventListener('abort',interrupt,{once:true});
    });
    const ctx=Object.freeze({signal,limits,diagnostics,setEffort,remaining:()=>Math.max(0,ceiling-calls),
      used:()=>calls,invoke,generate,reply,progress,fits,
      watch(isCurrent){current=isCurrent;guard()}});
    const result=await Promise.race([cancelled,run(ctx)]);
    guard();
    return finish(result);
  } catch (error) {
    if (signal.aborted) return finish({status:clock.signal.aborted?'timeout':'cancelled',reason:'interrupted',proposal:null});
    if (error instanceof Stop) return finish({status:error.status,reason:error.message,proposal:null});
    const usage={calls,elapsedMs:Math.ceil(performance.now()-start),reasoningCharged,feature};
    let reported;
    try {
      if (error instanceof Error) reported=Object.assign(error,usage);
    } catch { /* Frozen provider errors still carry usage through a wrapper. */ }
    throw reported??Object.assign(new Error('Feature callback failed',{cause:error}),usage);
  } finally {
    clearTimeout(timer);
    if (interrupt) signal.removeEventListener('abort',interrupt);
  }
}
