import { subjectsFor, topicCheck, type Goal, type Topic } from './goals.ts';
import { diagnosticCases } from './diagnostic.ts';

export const interval = 20;
export const patience = 3;
export const replies = 32;
export type Probe = { round: number; base: number[]; adapter: number[]; misses?: number[]; skills?: { topic:Topic; base:number; adapter:number }[] };
export const total = (xs: number[]) => xs.reduce((a,b) => a+b, 0);

// The same 16 families and inputs throughout one night, independent of the
// training examples and the final exam. Four prompts per subject, four inputs each.
export async function probe(seed: number, round: number,
  ask: (prompt: string, scale: 0 | 1) => Promise<string>, signal: AbortSignal,
  progress: (n: number) => void, goal?: Goal): Promise<Probe> {
  const cases = diagnosticCases(seed);
  const result = { round, base: [0,0,0,0], adapter: [0,0,0,0] };
  const misses = Array<number>(32).fill(0);
  let done = 0;
  for (let i = 0; i < 16; i++) {
    const subject = i % 4;
    const offset = (seed >>> (subject * 3)) & 7;
    const family = subject * 8 + (offset + Math.floor(i / 4) * 3) % 8;
    const task = cases[family];
    const prompt = task.instruction + '\nSolve separately for each xs. Return only a JSON object with key "answers" containing four integers in input order.\n' +
      task.inputs.slice(0,4).map(x => JSON.stringify(x)).join('\n');
    for (const scale of (Math.floor(i/4) % 2 ? [1,0] as const : [0,1] as const)) {
      signal.throwIfAborted();
      const raw = await ask(prompt, scale);
      signal.throwIfAborted();
      let values: unknown;
      try { values = JSON.parse(raw)?.answers; } catch {}
      if (!Array.isArray(values) || values.length !== 4 || !values.every(Number.isSafeInteger))
        throw new Error('Incomplete practice check. No score was recorded.');
      const scores = scale ? result.adapter : result.base;
      const hits = values.filter((v,j) => v === task.expected[j]).length;
      scores[subject] += hits;
      if (scale) misses[family] = 4 - hits;
      progress(++done);
    }
  }
  const skills = [];
  for (const [i,topic] of subjectsFor(goal).entries()) {
    const {prompt,expected} = topicCheck(topic,(seed+i*137)>>>0);
    const skill = {topic,base:0,adapter:0};
    for (const scale of (i%2 ? [1,0] as const : [0,1] as const)) {
      signal.throwIfAborted();
      const values = JSON.parse(await ask(prompt,scale))?.answers;
      signal.throwIfAborted();
      if (!Array.isArray(values) || values.length!==4 || !values.every(Number.isSafeInteger))
        throw new Error('Incomplete training goal check.');
      skill[scale ? 'adapter' : 'base'] = values.filter((v,j)=>v===expected[j]).length;
      progress(++done);
    }
    skills.push(skill);
  }
  return skills.length ? {...result, misses, skills} : {...result, misses};
}

// Prefer no subject losses, then the smallest combined deficit, then net gain.
// Keep the earlier checkpoint on ties. Repeated samples are selection data only.
export function beats(next: Probe, best?: Probe) {
  if (!best) return true;
  const changes = (p:Probe) => [...p.adapter.map((v,i)=>v-p.base[i]),...(p.skills ?? []).map(x=>x.adapter-x.base)];
  const deficit = (p:Probe) => total(changes(p).map(x=>Math.max(0,-x)));
  const gain = (p:Probe) => total(changes(p));
  return deficit(next) === deficit(best) ? gain(next) > gain(best) : deficit(next) < deficit(best);
}

// Convert independent answers to the sampler's 0–8 scale. Weak transfer or a
// drop relative to the original model deserves additional practice.
export function focus(exact: number[], latest?: Probe) {
  if (!latest) return exact;
  return latest.adapter.map((n,i) => Math.max(0, Math.round(
    ((exact[i] ?? 0) + n/2 - Math.max(0,latest.base[i]-n)/2) / 2)));
}

export function updateSelection<T extends { score: Probe }>(best: T | undefined, candidate: T, stale = 0) {
  const improved = beats(candidate.score, best?.score);
  const misses = improved ? 0 : stale + 1;
  return {
    selected: !best || improved ? candidate : best,
    stale: misses,
    early: misses >= patience ? 'No better practice score in ' + patience + ' checks.' : undefined,
  };
}

export function due(rounds: number, last?: Probe, varied = false) {
  return rounds >= (last?.round ?? 0) + (varied ? 10 : interval);
}
