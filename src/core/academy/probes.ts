import { transferCheck } from './transfer-check.ts';
import { webCheck } from './web-checks.ts';
import { skillPrompts, skillTest, type SkillResult } from './transfer.ts';
import { isGoal, subjectsFor, type Goal } from './goals.ts';
import { diagnosticCases } from './diagnostic.ts';

export const interval = 20;
export const patience = 3;
export const replies = 32;
export type Probe = { round: number; base: number[]; adapter: number[]; misses?: number[]; skills?: SkillResult[];
  workflows?: {topic:SkillResult['topic'];base:number;adapter:number}[] };
export const total = (xs: number[]) => xs.reduce((a,b) => a+b, 0);

// The same 16 families and inputs throughout one night, independent of the
// training examples and the final exam. Four prompts per subject, four inputs each.
export async function probe(seed: number, round: number,
  ask: (prompt: string, scale: 0 | 1) => Promise<string>, signal: AbortSignal,
  progress: (n: number) => void, goal?: Goal, expanded = false, practical = false, transfer = false): Promise<Probe> {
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
  const workflows: NonNullable<Probe['workflows']> = [];
  for (const [i,topic] of subjectsFor(goal).entries()) {
    const count = expanded ? skillPrompts : 1;
    const skill:SkillResult = {topic,base:0,adapter:0};
    if (expanded) { skill.of = 4*count; skill.misses = []; }
    const complete = {topic,base:0,adapter:0};
    const linked = transfer && expanded && practical && topic !== 'ai';
    for (let variant=0;variant<count;variant++) {
      const key = (seed+i*137+variant*7919)>>>0;
      const {prompt,expected} = linked ? transferCheck(topic,key,variant) :
        practical && topic!=='ai' ? webCheck(topic,key,variant) : skillTest(topic,key,variant);
      for (const scale of ((i+variant)%2 ? [1,0] as const : [0,1] as const)) {
        signal.throwIfAborted();
        const values = JSON.parse(await ask(prompt,scale))?.answers;
        signal.throwIfAborted();
        if (!Array.isArray(values) || values.length!==4 || !values.every(Number.isSafeInteger))
          throw new Error('Incomplete training goal check.');
        const hits = values.filter((v,j)=>v===expected[j]).length;
        skill[scale ? 'adapter' : 'base'] += hits;
        if (hits===4) complete[scale ? 'adapter' : 'base']++;
        if (scale) skill.misses?.push(4-hits);
        progress(++done);
      }
    }
    if (linked) workflows.push(complete);
    skills.push(skill);
  }
  if (workflows.length) return {...result, misses, skills, workflows};
  return skills.length ? {...result, misses, skills} : {...result, misses};
}

const generalBand = 4; // One general prompt has four answers.

function practiceScore(p: Probe) {
  const skills = p.skills ?? [];
  const valid = (n: number, of: number) => Number.isInteger(n) && n >= 0 && n <= of;
  if (![p.base, p.adapter].every(xs => Array.isArray(xs) && xs.length === 4 &&
    Array.from(xs).every(n => valid(n, 16)))) return;
  if (!Array.isArray(skills) || (skills.length && !isGoal(Array.from(skills, s => s?.topic)))) return;
  for (const s of skills) {
    const of = s.of ?? 4;
    if ((of !== 4 && of !== 4 * skillPrompts) || !valid(s.base, of) || !valid(s.adapter, of)) return;
  }

  const general = p.adapter.map((n, i) => n - p.base[i]);
  const goal = skills.map(s => s.adapter - s.base);
  const workflows = p.workflows ?? [];
  if (p.workflows !== undefined) {
    const web = skills.filter(s => s.topic !== 'ai');
    if (!Array.isArray(p.workflows) || !web.length || workflows.length !== web.length ||
        !web.every((s,i) => {
          const row=workflows[i];
          const possible=(n:number,hits:number) => valid(n,skillPrompts) &&
            n*4 <= hits && hits <= n*4 + 3*(skillPrompts-n);
          return row?.topic===s.topic && s.of===4*skillPrompts &&
            possible(row.base,s.base) && possible(row.adapter,s.adapter);
        })) return;
  }
  const changes = [...general, ...goal];
  return {
    skills,
    workflows, complete:total(workflows.map(w=>w.adapter-w.base)),
    deficit: total(changes.map(n => Math.max(0, -n))),
    band: Math.floor(total(general) / generalBand),
    gain: total(changes),
    goal: total(goal),
  };
}

// Rank whole checks, never individual topics from different rounds. Minimize
// summed subject losses against stock first. For goal runs, compare general
// gains in fixed four-answer bands relative to stock (0–3, 4–7, ...). A
// moving tolerance against the last winner could accumulate losses. Within
// a band prefer complete workflows, then goal steps and combined gain. Ties keep the incumbent.
// General-only checks retain the original deficit, then net gain ordering.
function compare(next: Probe, best?: Probe) {
  const a = practiceScore(next);
  if (!a) return { improved: false, reason: 'The new practice check has incomplete or invalid scores.' };
  if (!best) return { improved: true, reason: `Round ${next.round} was the first complete practice check.` };
  const b = practiceScore(best);
  const decide = (improved: boolean, why: string) => ({
    improved, reason: `Round ${improved ? next.round : best.round} ${why}`,
  });
  if (!b) return decide(true, 'has complete scores and the previous check did not.');

  // Topic position determines the prompt seed. A legacy general check may
  // acquire goal coverage, but a candidate cannot drop or swap existing tests.
  if (b.skills.length && (a.skills.length !== b.skills.length || b.skills.some((s, i) =>
    s.topic !== a.skills[i].topic || (s.of ?? 4) !== (a.skills[i].of ?? 4))))
    return decide(false, 'was kept because the new check covered different goal questions.');

  if (a.workflows.length !== b.workflows.length)
    return decide(false, 'was kept because workflow coverage changed.');
  if (a.deficit !== b.deficit)
    return decide(a.deficit < b.deficit, 'lost fewer correct answers across subjects compared with the original model.');
  if (a.skills.length && a.band !== b.band)
    return decide(a.band > b.band, 'did better on general questions. General gains are grouped in steps of four answers.');
  if (a.complete !== b.complete)
    return decide(a.complete > b.complete, 'did better on complete app workflows.');
  if (a.goal !== b.goal)
    return decide(a.goal > b.goal, a.gain === b.gain
      ? 'did better on the training goal with the same overall gain.'
      : 'did better on the training goal. Both general gains were in the same four-answer range.');
  if (a.gain !== b.gain)
    return decide(a.gain > b.gain, 'had the better overall result compared with the original model.');
  return decide(false, 'was kept because the practice scores tied.');
}

export function beats(next: Probe, best?: Probe) {
  return compare(next, best).improved;
}

/** Explain the same decision as beats, passing the new check first. */
export function selectionReason(next: Probe, best?: Probe): string {
  return compare(next, best).reason;
}

// Tuning runs a different objective. Its exported weights must retain the
// selected checkpoint's actual accuracy on every practice subject.
export function preservesPractice(next:Probe, selected:Probe) {
  const a = practiceScore(next), b = practiceScore(selected);
  return !!a && !!b && a.workflows.length===b.workflows.length &&
    a.workflows.every((w,i)=>w.topic===b.workflows[i].topic && w.adapter>=b.workflows[i].adapter) &&
    next.adapter.every((value,i)=>value>=selected.adapter[i]) &&
    a.skills.length===b.skills.length && a.skills.every((skill,i)=>
      skill.topic===b.skills[i].topic && skill.of===b.skills[i].of && skill.adapter>=b.skills[i].adapter);
}

// Convert independent answers to the sampler's 0–8 scale. Weak transfer or a
// drop relative to the original model deserves additional practice.
export function focus(exact: number[], latest?: Probe) {
  if (!latest) return exact;
  return latest.adapter.map((n,i) => Math.max(0, Math.round(
    ((exact[i] ?? 0) + n/2 - Math.max(0,latest.base[i]-n)/2) / 2)));
}

export function updateSelection<T extends { score: Probe }>(best: T | undefined, candidate: T, stale = 0) {
  const { improved, reason } = compare(candidate.score, best?.score);
  if (!best && !improved) throw new Error(reason);
  const misses = improved ? 0 : stale + 1;
  return {
    selected: !best || improved ? candidate : best,
    stale: misses,
    early: misses >= patience ? 'No better practice score in ' + patience + ' checks.' : undefined,
  };
}

export function due(rounds: number, last?: Probe, varied = false, transfer = false) {
  if (transfer && (!last || last.round < 10)) return rounds >= (last ? 10 : 5);
  return rounds >= (last?.round ?? 0) + (varied ? 10 : interval);
}
