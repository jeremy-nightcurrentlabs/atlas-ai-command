import { engineAuth } from '../engines/key.ts';
import { createHash } from 'node:crypto';
import { decisionLab } from './decision-labs.ts';
import { subjectsFor, type Goal, type Topic } from './goals.ts';

type Web = Exclude<Topic, 'ai'>;
export type Feedback = {topic: Web; serial: number; variant: number; pick: number; baselineGap?:number};
export const feedbackTopics = (goal?: Goal) => subjectsFor(goal).filter(t=>t!=='ai');

// Only training exercises appear here. The four combinations of these two
// edits are checked against passing and failing cases in decision-labs.test.
// The model never supplies code, instructions, tests or the accepted answer.
export function review(topic: Web, serial: number, variant: number) {
  const lab = decisionLab(topic,serial,variant);
  const [x,y] = JSON.parse(lab.answer), [a,b] = JSON.parse(lab.rejected);
  const fixes = [[a,b],[a,y],[x,b],[x,y]].map(pair=>JSON.stringify(pair));
  const priority = createHash('sha256').update([topic,serial,variant].join('/')).digest();
  const order = [0,1,2,3].sort((i,j)=>priority[i]-priority[j] || i-j);
  const prompt = lab.prompt.split('\n').slice(0,-1).join('\n') +
    '\nWhich replacement pair passes all the tests? Answer only with the digit 0, 1, 2 or 3.\n' +
    order.map((index,i)=>i+') '+fixes[index]).join('\n');
  return {topic,prompt,answer:String(order.indexOf(3)),rejected:String(order.indexOf(0))};
}

// Use the stock engine's measured log odds on the very same training
// prefix. Quantized inference can rank close choices differently from an
// offline float projection. Missing scores never become invented odds.
export async function repairGap(url:string, prompt:string, good:string, bad:string, signal:AbortSignal) {
  const u=new URL(url);
  if (u.protocol!=='http:' || u.hostname!=='127.0.0.1' || u.username || u.password)
    throw new Error('A local engine is required.');
  if (!/^[0-3]$/.test(good) || !/^[0-3]$/.test(bad) || good===bad)
    throw new Error('Expected two different repair options.');
  // Greedy pre-sampling top-k can omit even valid digits. Score all four
  // allowed options at unit temperature, without truncation. The common
  // normalization cancels in the log odds. Ignore the sampled answer.
  const response=await fetch(u.origin+'/v1/chat/completions',{
    method:'POST',headers:{...engineAuth(),'Content-Type':'application/json'},redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
    body:JSON.stringify({
      messages:[{role:'user',content:prompt}],chat_template_kwargs:{enable_thinking:false},
      grammar:'root ::= [0-3]',max_tokens:4,seed:4201,temperature:1,cache_prompt:false,
      top_k:0,top_p:1,min_p:0,post_sampling_probs:true,
      logprobs:true,top_logprobs:64,repeat_penalty:1,lora:[{id:0,scale:0}],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return;
  }
  const choice=(await response.json() as any)?.choices?.[0];
  const first=choice?.logprobs?.content?.[0];
  if (choice?.finish_reason!=='stop' || first?.token!==choice?.message?.content ||
      !/^[0-3]$/.test(first?.token) || !Array.isArray(first?.top_probs)) return;
  const scores=new Map<string,number>();
  for (const item of first.top_probs) {
    if (!/^[0-3]$/.test(item?.token)) continue;
    if (scores.has(item.token) || !Number.isFinite(item.prob) || item.prob<0 || item.prob>1) return;
    scores.set(item.token,item.prob);
  }
  if ([...scores.values()].reduce((sum,p)=>sum+p,0)>1.001) return;
  const gap=Math.log(scores.get(good) ?? 0)-Math.log(scores.get(bad) ?? 0);
  if (Number.isFinite(gap) && Math.abs(gap)<=80) return gap;
}

// Unscored attempts only. Keep small identifiers, never raw model replies.
// No information from the selection checks or final exams is copied back.
export async function practiceFeedback(goal:Goal|undefined, cursor:number,
  ask:(prompt:string)=>Promise<string>, signal:AbortSignal,
  measure?:(prompt:string, good:string, bad:string)=>Promise<number|undefined>) {
  const missed: Feedback[] = [];
  for (const [i,topic] of feedbackTopics(goal).entries()) {
    signal.throwIfAborted();
    const serial = cursor*3+i;
    const variant = (Math.floor(cursor/640)+i)%4;
    const task = review(topic,serial,variant);
    const raw = (await ask(task.prompt)).trim();
    signal.throwIfAborted();
    if (!/^[0-3]$/.test(raw)) throw new Error('Incomplete practice repair.');
    if (raw!==task.answer) {
      const baselineGap=await measure?.(task.prompt,task.answer,raw);
      signal.throwIfAborted();
      missed.push({topic,serial,variant,pick:Number(raw),baselineGap});
    }
  }
  return missed;
}

export function replay(row:Feedback) {
  if (![row.serial,row.variant,row.pick].every(n=>Number.isSafeInteger(n)&&n>=0) || row.variant>3 || row.pick>3)
    throw new Error('Invalid saved practice repair.');
  const task = review(row.topic,row.serial,row.variant);
  if (String(row.pick)===task.answer) throw new Error('A correct repair cannot be a negative example.');
  return {...task,rejected:String(row.pick),baselineGap:row.baselineGap};
}
