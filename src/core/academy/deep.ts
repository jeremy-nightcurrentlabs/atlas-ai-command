import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { engineAuth } from '../engines/key.ts';
import { readParts } from '../engines/gguf.ts';
import { fits, readAdapter } from '../adapters.ts';
import { checkedFile } from './night-worker.ts';
import { diagnosticCases } from './diagnostic.ts';
import { subjectsFor, topics, type Goal } from './goals.ts';
import { layerWeb, shuffled, type WebTopic } from './layer-web.ts';
import { interpreter, type Adapter } from './worker.ts';

export const layers = [31,35,39];
const offsets = [31826506528,33906149408,35985792288];
export const attempts = 13 * 16 + 2 * 32;
type Question = { prompt: string; subject: number; label: 'A' | 'B'; topic?: WebTopic };
type Stats = { loss: number; correct: number[] };
export type Tuning = { scales: number[]; kept: boolean; subjects?: string[]; before?: Stats; after?: Stats; reason?: string };
type Ask = (q: Question, scales: number[]) => Promise<number>;
type Engine = (files: string[], use: (url: string) => Promise<void>) => Promise<void>;

function distractor(family: ReturnType<typeof diagnosticCases>[number], index: number) {
  const correct = family.expected[index];
  const length = family.inputs[index].length;
  // Prefer a nearby result observed on an equally long input, especially
  // for indices and counts. Only use an off-by-one if all results agree.
  const alternatives = family.expected.flatMap((value, i) => value === correct ? [] : [{
    value, sameLength: family.inputs[i].length === length, distance: Math.abs(value - correct),
  }]);
  alternatives.sort((a, b) => Number(b.sameLength) - Number(a.sameLength) || a.distance - b.distance);
  return alternatives[0]?.value ?? (correct > 0 ? correct - 1 : correct + 1);
}

function generalQuestions(families: ReturnType<typeof diagnosticCases>, seed: number, held: boolean, mixed: boolean) {
  const result: Question[] = [];
  for (let subject = 0; subject < 4; subject++) {
    const key = `layers/${seed >>> 0}/${held ? 'validation' : 'fit'}/${subject}`;
    const rows: Question[] = [];
    // Match probe()'s rotation. Only its first four families can receive
    // practice corrections. Stride three visits all eight without repeats.
    const offset = (seed >>> (subject * 3)) & 7;
    const labels = shuffled<Question['label']>(mixed && !held ? ['A', 'B'] : ['A', 'A', 'B', 'B'], key + '/labels');
    for (const [j, first] of labels.entries()) {
      const slot = (held ? 4 : 0) + j;
      const family = families[8 * subject + (offset + 3 * slot) % 8];
      const indices = shuffled(family.inputs.map((_, i) => i), key + '/inputs/' + j);
      // Mixed runs keep all four held families with one check apiece.
      const sides: Question['label'][] = held && !mixed ? [first, first === 'A' ? 'B' : 'A'] : [first];
      for (const [sample, label] of sides.entries()) {
        const index = indices[sample];
        const correct = family.expected[index];
        const other = distractor(family, index);
        const [a, b] = label === 'A' ? [correct, other] : [other, correct];
        rows.push({
          subject, label,
          prompt: family.instruction + '\nxs = ' + JSON.stringify(family.inputs[index]) +
            '\nWhich result is correct? Reply with only A or B.\nA: ' + a + '\nB: ' + b,
        });
      }
    }
    shuffled(rows, key + '/order').forEach((q, i) => { result[4 * i + subject] = q; });
  }
  return result;
}

function layerPlan(seed: number, goal?: Goal) {
  const families = diagnosticCases((seed ^ 0x7103fcda) >>> 0);
  // Match usesWebLabs: the AI preset includes Node but isn't a web run.
  const web = goal === 'ai' ? [] : subjectsFor(goal).filter(t => t !== 'ai');
  const general = [...new Set(families.map(f => f.category))];
  const subjects = [...general, ...web.map(t => topics[t])];
  const split = (held: boolean): Question[] => {
    const rows = generalQuestions(families, seed, held, web.length > 0);
    if (!web.length) return rows;
    const reviews = layerWeb(seed, held, web);
    return rows.flatMap((q, i) => [q, { ...reviews[i], subject: general.length + web.indexOf(reviews[i].topic) }]);
  };
  return { subjects, split };
}

export function questions(seed: number, held: boolean, goal?: Goal): Question[] {
  return layerPlan(seed, goal).split(held);
}

// Optimize the coefficients of three rank-eight internal updates by coordinate
// search through the actual quantized forward pass. No frozen-feature gradient
// is attributed to a transformer layer.
export async function optimize(seed: number, ask: Ask, progress: (n:number)=>void, goal?: Goal): Promise<Tuning> {
  let done = 0;
  const { subjects, split } = layerPlan(seed, goal);
  const train = split(false), held = split(true);
  const evaluate = async (rows: Question[], scales: number[]) => {
    const correct = subjects.map(() => 0);
    const groupLoss = [0, 0];
    for (const q of rows) {
      const p = await ask(q,scales);
      if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error('Invalid engine probability.');
      if (p > .5) correct[q.subject]++;
      groupLoss[q.topic ? 1 : 0] -= Math.log(Math.max(1e-6,p));
      progress(++done);
    }
    return {loss:(groupLoss[0]+groupLoss[1])/rows.length, correct, groupLoss};
  };
  const zero = [0,0,0];
  let scales = zero, best = await evaluate(train,zero);
  for (let axis=0; axis<layers.length; axis++) {
    const prior = scales;
    for (const strength of [.125,-.125,.25,-.25]) {
      const trial = [...prior];
      trial[axis] = strength;
      const score = await evaluate(train,trial);
      if (score.loss + .001 < best.loss) {
        best = score;
        scales = trial;
      }
    }
  }
  if (scales === zero) return {scales, kept:false, reason:'No lower training loss.'};
  const {groupLoss: base, ...before} = await evaluate(held,zero);
  const {groupLoss: candidate, ...after} = await evaluate(held,scales);
  // A gain in one half cannot pay for higher loss in the other, even if
  // every subject still gets the same number of answers right.
  const kept = after.loss + .005 < before.loss && after.correct.every((n,i)=>n >= before.correct[i]) &&
    candidate.every((loss,i)=>loss <= base[i]);
  return {scales, before, after, kept, ...(subjects.length > 4 ? {subjects} : {}),
    reason:kept ? undefined : 'No clear gain on separate layer checks.'};
}

export async function probability(url: string, q: Question, scales: number[], signal: AbortSignal) {
  const u = new URL(url);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') throw new Error('Local engine required.');
  const r = await fetch(u.origin + '/v1/chat/completions', {
    method:'POST', redirect:'error', headers:{...engineAuth(),'Content-Type':'application/json'},
    signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)]),
    body: JSON.stringify({
      messages:[{role:'user',content:q.prompt}], grammar:'root ::= [AB]',
      temperature:1, top_k:0, top_p:1, min_p:0, seed:42, post_sampling_probs:true,
      logprobs:true, top_logprobs:64, max_tokens:2, cache_prompt:false,
      chat_template_kwargs:{enable_thinking:false},
      lora:[1,...scales].map((scale,id)=>({id,scale})),
    }),
  });
  if (!r.ok) throw new Error('The local engine rejected layer scoring.');
  const choice = (await r.json() as any).choices?.[0];
  const top = choice?.logprobs?.content?.[0]?.top_probs;
  if (!Array.isArray(top) || !/^[AB]$/.test(choice.message?.content ?? ''))
    throw new Error('Missing local token probabilities.');
  const scores = new Map<string, number>();
  for (const item of top) {
    const token = item?.token;
    if (token !== 'A' && token !== 'B') continue;
    const p = item.prob;
    if (scores.has(token) || !Number.isFinite(p) || p < 0 || p > 1) throw new Error('Invalid choice scores.');
    scores.set(token, p);
  }
  // Raw top-k scores can include other vocabulary. Normalize just A and B
  // when both are known. A single option must account for the entire mass
  // within the same rounding tolerance as the upper bound.
  const mass = (scores.get('A') ?? 0) + (scores.get('B') ?? 0);
  if (mass <= 0 || mass > 1.001 || (scores.size < 2 && mass < .999)) throw new Error('Invalid choice scores.');
  return (scores.get(q.label) ?? 0) / mass;
}

function python(dir:string, action:string, source:string, temp:string, signal:AbortSignal, scales?:number[]) {
  return new Promise<any>((resolve,reject)=>{
    const child = execFile(interpreter(dir), ['-I','-B',path.join(import.meta.dirname,'deep.py'),action,source,temp],
      {signal,timeout:90000,windowsHide:true}, (err,out)=>{
        if (err) return reject(new Error('Layer preparation failed.'));
        try { resolve(JSON.parse(out)); } catch { reject(new Error('Missing layer report.')); }
      });
    child.stdin?.on('error',()=>{});
    child.stdin?.end(JSON.stringify(scales ?? [])+'\n');
  });
}
const hash = (file:string)=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// Called only after Night has verified the model digest. Work outside the
// engine lifetime during SVD and packing so memory peaks do not overlap.
export async function tune(dir:string, model:string, row:Adapter, seed:number, engine:Engine,
  signal:AbortSignal, progress:(n:number)=>void, goal?:Goal):Promise<{report:Tuning; row?:Adapter}> {
  if (os.freemem() < 1024**3) throw new Error('Too little free RAM for layer preparation.');
  const {parts} = readParts(model);
  for (const [i,layer] of layers.entries()) {
    const t = parts.find(x=>x.name==='blk.'+layer+'.attn_output.weight');
    if (t?.kind!=='Q8_0' || t.at!==offsets[i] || t.dims.join()!=='4096,2048') throw new Error('Unsupported internal projection.');
  }
  dir = path.resolve(dir);
  const head = checkedFile(dir,row.sha256);
  const temp = fs.mkdtempSync(path.join(dir,'tune-'));
  try {
    const {hashes} = await python(dir,'prepare',model,temp,signal);
    const files = layers.map(n=>path.join(temp,n+'.gguf'));
    const verify = () => {
      checkedFile(dir,row.sha256);
      if (!files.every((file,i)=>hash(file)===hashes[i] && fits(file,model))) throw new Error('Invalid layer basis.');
    };
    verify();
    const result:{ report?: Tuning } = {};
    const list = [head,...files];
    await engine(list,async url=>{
      if (new URL(url).hostname!=='127.0.0.1') throw new Error('Local engine required.');
      const loaded = await fetch(url+'/lora-adapters',{headers:engineAuth(),redirect:'error',signal});
      const ids = loaded.ok ? await loaded.json() as any : null;
      if (!Array.isArray(ids) || ids.length!==list.length ||
          !list.every((f,i)=>ids[i]?.id===i && path.resolve(ids[i].path)===f)) throw new Error('Unexpected layer order.');
      result.report = await optimize(seed,(q,s)=>probability(url,q,s,signal),progress,goal);
    });
    signal.throwIfAborted();
    const {report} = result;
    if (!report) throw new Error('No layer scores.');
    if (!report.kept) return {report};
    verify();
    const {sha256} = await python(dir,'pack',head,temp,signal,report.scales);
    const file = path.join(temp,'selected.gguf');
    signal.throwIfAborted();
    if (hash(file)!==sha256 || readAdapter(file).parts!==1+report.scales.filter(Boolean).length || !fits(file,model))
      throw new Error('Combined adapter did not verify.');
    const name = 'qwen4-'+sha256+'.gguf';
    const dest = path.join(dir,name);
    if (!fs.existsSync(dest)) fs.renameSync(file,dest);
    checkedFile(dir,sha256);
    return {report,row:{...row,sha256,file:name,at:Date.now()}};
  } finally {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3,retryDelay:150});
  }
}
