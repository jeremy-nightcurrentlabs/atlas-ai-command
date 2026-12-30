import { randomInt } from 'node:crypto';
import {webWorkflows} from './web-workflows.ts';
import { compare, integerRule } from './problems.ts';
import { webExam } from './web-exam.ts';
import { webRepairs, type WebTopic } from './web-repairs.ts';

type WebAnswer = (prompt: string, grammar: string, scale: 0 | 1) => Promise<string>;
type Outcome = { id:string; topic:WebTopic; kind:'review'|'repair'|'workflow'; stock:boolean; adapter:boolean };
type Count = { of:number; stock:number; adapter:number };
export type WebReport = Count & {
  seed:number;
  review: Count;
  repairs: Count;
  workflows: Count;
  groups: Array<Count & {topic:WebTopic}>;
  checks: Outcome[];
  comparison: ReturnType<typeof compare>;
};

export const webAnswers = 128;
const topics: WebTopic[] = ['design','react','node','data'];
const workflowGrammar = 'root ::= "{\\"answers\\":[" integer "," integer "," integer "," integer "]}"\n'+integerRule;
const reviewGrammar = 'root ::= [0-3]';
const repairGrammar = 'root ::= "[" token "," token "]"\ntoken ::= "\\"" [-A-Za-z0-9_<>!=]{1,40} "\\""';

function count(rows: Outcome[]): Count {
  return {of:rows.length,stock:rows.filter(c=>c.stock).length,adapter:rows.filter(c=>c.adapter).length};
}

function matches(reply:string, correct:number | [string,string] | number[], ignoreCase:boolean) {
  if (typeof correct === 'number') {
    if (!/^[0-3]$/.test(reply.trim())) throw new Error('Incomplete web review reply.');
    return Number(reply) === correct;
  }
  let tokens:unknown;
  try { tokens = JSON.parse(reply); } catch { /* Do not expose model text. */ }
  if (correct.length===4) {
    const values = (tokens as {answers?:unknown})?.answers;
    if (!Array.isArray(values) || values.length!==4 || !values.every(Number.isSafeInteger) || Object.keys(tokens as object).length!==1)
      throw new Error('Incomplete workflow reply.');
    return values.every((v,i)=>v===correct[i]);
  }
  if (!Array.isArray(tokens) || tokens.length!==2 ||
      !tokens.every(v=>typeof v==='string' && /^[-A-Za-z0-9_<>!=]{1,40}$/.test(v))) {
    throw new Error('Incomplete web repair reply.');
  }
  return tokens.every((v,i)=>ignoreCase ? v.toLowerCase()===String(correct[i]).toLowerCase() : v===correct[i]);
}

// One observation per scenario, even for a two-hole fix. Alternate the
// first side within each topic and task type. Return only a complete result.
export async function assessWeb(ask:WebAnswer, progress:(n:number)=>void, signal:AbortSignal, seed=randomInt(2**32)):Promise<WebReport> {
  const jobs = [...webExam(seed),...webRepairs(seed),...webWorkflows(seed)];
  if (jobs.length*2 !== webAnswers || new Set(jobs.map(t=>t.id)).size !== jobs.length)
    throw new Error('Incomplete web assessment.');
  const checks: Outcome[] = [];
  let done = 0;
  for (const job of jobs) {
    const kind = typeof job.correct === 'number' ? 'review' : job.correct.length===4 ? 'workflow' : 'repair';
    const prior = checks.filter(t=>t.topic===job.topic && t.kind===kind).length;
    const row: Outcome = {id:job.id,topic:job.topic,kind,stock:false,adapter:false};
    for (const scale of (prior%2 ? [1,0] as const : [0,1] as const)) {
      signal.throwIfAborted();
      const text = await ask(job.prompt,kind==='review' ? reviewGrammar : kind==='workflow' ? workflowGrammar : repairGrammar,scale);
      signal.throwIfAborted();
      row[scale===0?'stock':'adapter'] = matches(text,job.correct,'ignoreCase' in job && job.ignoreCase);
      progress(++done);
    }
    checks.push(row);
  }
  signal.throwIfAborted();
  const groups = topics.map(topic=>({topic,...count(checks.filter(c=>c.topic===topic))}));
  if (groups.some(g=>g.of!==16)) throw new Error('Unbalanced web assessment.');
  const gained = checks.filter(c=>c.adapter && !c.stock).length;
  const lost = checks.filter(c=>c.stock && !c.adapter).length;
  return {seed,checks,...count(checks),groups,review:count(checks.filter(c=>c.kind==='review')),
    repairs:count(checks.filter(c=>c.kind==='repair')),workflows:count(checks.filter(c=>c.kind==='workflow')),comparison:compare(gained,lost,checks.length)};
}
