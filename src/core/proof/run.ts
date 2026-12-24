// Atlas Proof: planning, writing the exam, trying and marking. Pure of Atlas: models are reached through `ask`, work through a Marker.
//
// The one rule that everything here keeps: what the secret checks are, how many there are, and how they went never reaches a
// prompt for the model that does the work. Work is marked in two rounds. In the first the test room is given only the open checks, so
// that not even an error seen while a secret check ran can slip into a mend. Only work that passes all of that is marked with everything,
// and that ends the try, whatever comes out.
import crypto from 'node:crypto';
import { LIMITS, type Ask, type Check, type Exam, type Kind, type Marked, type Marker, type Plan, type Report, type TryNote, type Work } from './types.ts';
import { agreed, unreached, settlePrompt, settled, type Dispute, astray, examPrompt, line, mendPrompt, planPrompt, planReviewPrompt, print, readExam, readPlan, readStart, readWork, sameSteps, secondPrompt, sentencePrompt, skeleton, startPrompt, untouched, workPrompt, wrongs, type Turn } from './exam.ts';

/** fewest: an exam with fewer checks than this proves too little. */
/** still: so many checks may be about something that stays as it is at the start. moving: so many must not. */
export const EXAM = { fewest: 6, want: 12, asks: 4, stricter: 4, still: 3, moving: 3, settle: 6 } as const;
const ROOM = { plan: 5000, exam: 12_000, strict: 16_000, work: 16_000 };       // the longest answers, hidden thinking included
const WARMTH = [0.3, 0.7, 0.5, 0.9, 0.2, 1, 0.6, 0.8];       // a different start for each try
export const MENDS = 2;

/** Said in the owner's words: something could not be done, and why. */
export class ProofError extends Error {}
const stop = (signal?: AbortSignal) => { if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('stopped'); };

// ---------- the plan

export async function makePlan(o: { ask: Ask; request: string; signal?: AbortSignal }): Promise<Plan> {
  let problem = '';
  for (let i = 0; i < 2; i++) {
    stop(o.signal);
    const a = await o.ask(planPrompt(o.request, problem), { maxTokens: ROOM.plan, temperature: i ? 0.5 : 0.2, signal: o.signal });
    let plan: Plan | undefined;
    try { plan = readPlan(a.text); } catch (e) { problem = (e as Error).message + (a.cut ? ' The answer was cut off because it was too long. Write a shorter one.' : ''); continue; }
    stop(o.signal);
    // Followed step by step for what does not fit together, and a corrected one once more. Without a usable answer the plan stands: the owner reads it anyway.
    for (let k = 0; k < 2; k++) try {
      const b = await o.ask(planReviewPrompt(o.request, plan), { maxTokens: ROOM.plan * 2, temperature: 0.2, signal: o.signal }), better = b.cut ? plan : readPlan(b.text);
      if (better.kind !== plan.kind || print(better) === print(plan)) break;
      plan = better;
    } catch { stop(o.signal); break; }
    return plan;
  }
  throw new ProofError('The model did not write a plan that can be used. Try again, say it in other words, or choose another model.');
}

// ---------- the exam

/** Which of so many are open: about a third, at least two. */
export const openCount = (n: number) => Math.min(n, Math.max(2, Math.round(n / 3)));
/**
 * Asks the examiner for checks, throws away what cannot be used and what a page that does nothing passes too, and seals the rest.
 * Then it works out once more what must happen in each, without seeing what it expected, and only checks with the same answer twice stay.
 * Last, one or two sample answers, made from the plan alone and never handed over, take the exam. A check that none of them passes stays only if the plan bears it out.
 * weak: the checks that proved nothing. against: those that no sample passed and the plan does not bear out. unsure: those with two different answers. other: those whose steps do something else than they say. open: how many the worker is shown, when that is chosen from outside.
 */
export async function makeExam(o: { ask: Ask; plan: Plan; marker: Marker; open?: number; random?: () => number; signal?: AbortSignal; doing?: (what: string) => void }): Promise<{ exam: Exam; weak: Check[]; unsure: Check[]; other: Check[]; against: Check[] }> {
  const { plan } = o, inert = skeleton(plan), good: Check[] = [], weak: Check[] = [], unsure: Check[] = [], other: Check[] = [], against: Check[] = [];
  let bad: string[] = [], begun: Work | undefined, still = 0, short = false;
  const enough = () => good.length - still >= EXAM.fewest;
  const random = o.random ?? (() => crypto.randomInt(2 ** 32) / 2 ** 32), samples: (Work | null)[] = [];
  /** Samples are an extra: when one cannot be made, the exam stands without. But when it was stopped, or the model is gone for good, it ends here. */
  const gone = (e: unknown) => { stop(o.signal); if ((e as { final?: boolean }).final) throw e; };
  /** What a sample answer fails, and what it showed. Nothing when there is no sample that opens and works at all. */
  const fails = async (n: number, l: Check[]): Promise<Map<string, Dispute> | undefined> => {
    if (samples[n] === undefined) try {
      o.doing?.('Making a sample to try the exam on');
      const a = await o.ask(workPrompt({ plan, open: [] }), { maxTokens: ROOM.work, temperature: n ? 0.7 : 0.2, signal: o.signal }), got = readWork(a.text, plan.kind, a.cut);
      samples[n] = 'work' in got ? got.work : null; stop(o.signal);
    } catch (e) { gone(e); samples[n] = null; }
    const w = samples[n]; if (!w) return;
    o.doing?.('Trying the exam on a sample');
    const r = await o.marker.mark({ work: w, names: plan.names, checks: l }, o.signal);
    // One that does not open, or passes nothing at all, says nothing about the checks. Nor does a check in which it froze or closed: there is nothing seen then.
    if (!allOk(r.basics) || (l.length >= 4 && !oks(r.checks))) { samples[n] = null; return; }
    return new Map(r.checks.filter(m => !m.ok && m.saw).map(m => { const check = l.find(c => c.id === m.id)!; return [m.id, { check, at: Math.min(m.at ?? check.steps.length - 1, check.steps.length - 1), saw: m.saw! }]; }));
  };
  /** The checks that neither sample passes and that the plan does not bear out either. unclear: there was no readable answer to that. */
  const doubtful = async (l: Check[]): Promise<Map<string, 'work' | 'open' | 'unclear'>> => {
    const one = l.length ? await fails(0, l) : undefined; if (one && !one.size) return new Map();
    const two = l.length ? await fails(1, one ? [...one.values()].map(d => d.check) : l) : undefined, both = [...(one ?? two ?? new Map<string, Dispute>()).values()].filter(d => !one || !two || two.has(d.check.id));
    if (!both.length) return new Map();
    o.doing?.('Settling what the exam and the sample disagree on');
    const said = new Map<string, 'check' | 'work' | 'open'>(), left = () => both.filter(d => !said.has(d.check.id));
    // A few at a time, so that an answer comes to its end. What has no readable answer is asked once more, in smaller parts.
    for (let round = 0; round < 2; round++) for (const l = left(); l.length;) {
      const some = l.splice(0, round ? 2 : EXAM.settle), flip = some.map(() => random() < 0.5);
      try { for (const [id, who] of settled((await o.ask(settlePrompt(plan, some, flip), { maxTokens: ROOM.exam, temperature: 0.2, signal: o.signal })).text, some, flip)) said.set(id, who); } catch (e) { gone(e); return new Map(); }
      stop(o.signal);
    }
    return new Map(both.flatMap(d => { const who = said.get(d.check.id) ?? 'unclear'; return who === 'check' ? [] : [[d.check.id, who] as const]; }));
  };
  // Once there are enough, it is asked one last time for the mistakes that are easy to miss.
  for (let i = 0, strict = false; !strict && (i < EXAM.asks || enough()); i++) {
    strict = enough();
    stop(o.signal);
    o.doing?.(strict ? 'Making the exam stricter' : 'Writing the exam');
    const want = short ? 4 : strict ? EXAM.stricter : i ? Math.max(6, EXAM.want - good.length) : EXAM.want;     // short: the last answer did not get to its end
    // Without the stricter round there is still an exam. A model that fails here does not throw it away.
    const made = async () => {
      const a = await o.ask(examPrompt(plan, want, good.map(c => c.says), strict ? [] : bad, strict, strict ? untouched(plan, good) : []), { maxTokens: strict ? ROOM.strict : ROOM.exam, temperature: [0.3, 0.6, 0.8, 0.9][i] ?? 0.5, signal: o.signal });
      const got = readExam(a.text, plan);
      bad = got.bad;
      short = a.cut === true;
      if (a.cut) bad.push('The last answer was cut off because it was too long. Think only briefly about each check, and write short ones.');
      const had = [...good, ...weak, ...unsure, ...other, ...against];
      const fresh = got.checks.filter(c => !had.some(h => sameSteps(h, c) || h.says.toLowerCase() === c.says.toLowerCase())).map((c, n) => ({ ...c, id: 'c' + (had.length + n + 1) }));
      if (!fresh.length) { if (!bad.length) bad.push('All of the checks in the last answer were there already.'); return; }
      stop(o.signal);
      o.doing?.('Trying the checks on an empty page');
      const r = await o.marker.mark({ work: inert, names: plan.names, checks: fresh }, o.signal);
      const passes = new Set(r.checks.filter(c => c.ok).map(c => c.id));
      const real = fresh.filter(c => !passes.has(c.id));
      // The same with what the page shows at the start: "pressing Right keeps lives at 3" is true of a game whose keys are dead.
      if (plan.kind === 'page' && !begun && real.length) { const s = readStart((await o.ask(startPrompt(plan), { maxTokens: ROOM.plan, temperature: 0.2, signal: o.signal })).text, plan); begun = s.size ? skeleton(plan, s) : inert; }
      const stays = begun && begun !== inert && real.length ? new Set((await o.marker.mark({ work: begun, names: plan.names, checks: real }, o.signal)).checks.filter(c => c.ok).map(c => c.id)) : new Set<string>();
      for (const c of fresh) if (passes.has(c.id)) { weak.push(c); bad.push(`"${c.says}": something that does nothing at all passes this too.`); }
      if (!real.length) return;
      stop(o.signal);
      o.doing?.('Working out every answer a second time');
      // An answer that is cut off says nothing about the checks it did not come to. Those are asked again, fewer at a time.
      const same = new Set<string>(), late = new Set<string>();
      for (const todo = [real]; todo.length;) {
        const l = todo.shift()!, a = await o.ask(secondPrompt(plan, l), { maxTokens: ROOM.exam, temperature: 0.2, signal: o.signal }), rest = a.cut ? unreached(a.text, l) : [];
        for (const id of agreed(a.text, l)) if (!rest.some(c => c.id === id)) same.add(id);
        if (l === real && rest.length > 1) { const half = Math.ceil(rest.length / 2); todo.push(rest.slice(0, half), rest.slice(half)); } else for (const c of rest) late.add(c.id);
        stop(o.signal);
      }
      const sure = real.filter(c => same.has(c.id));
      stop(o.signal);
      o.doing?.('Comparing what each check says with what it does');
      const no = sure.length ? astray((await o.ask(sentencePrompt(plan, sure), { maxTokens: ROOM.exam, temperature: 0.2, signal: o.signal })).text, sure) : new Set<string>();
      stop(o.signal);
      const lost = await doubtful(sure.filter(c => !no.has(c.id)));
      for (const c of real) if (no.has(c.id)) { other.push(c); bad.push(`"${c.says}": its steps do not do what this sentence says. Something has to happen first that no step brings about, or the sentence claims too much.`); } else if (!same.has(c.id)) { unsure.push(c); bad.push(late.has(c.id) ? `"${c.says}": working it out took too long. Write a simpler one.` : `"${c.says}": worked out twice, with two different answers. Leave out what the plan does not settle.`); } else if (lost.has(c.id)) { against.push(c); bad.push(`"${c.says}": ${lost.get(c.id) === 'unclear' ? 'it could not be settled whether the plan says so. Write a simpler one.' : 'somebody who follows the plan could do this differently. Check only what the plan says plainly.'}`); } else if (stays.has(c.id) && still >= EXAM.still) { weak.push(c); bad.push(`"${c.says}": a page that only shows what is there at the start passes this too. See something become different.`); } else if (good.length < LIMITS.checks) { good.push(c); if (stays.has(c.id)) still++; }
    };
    if (strict) await made().catch(() => stop(o.signal)); else await made();
  }
  if (good.length < EXAM.fewest) throw new ProofError(`The examiner wrote only ${good.length} check${good.length === 1 ? '' : 's'} that can be used, and ${EXAM.fewest} are needed. Try again, or start over with a clearer plan or another examiner.`);
  if (good.length - still < EXAM.moving) throw new ProofError('The examiner wrote almost only checks that something stays as it was, and those would pass broken work. Start over with a clearer plan: say what must happen, and by when.');
  const checks = good.map((c, i) => ({ ...c, id: 'c' + (i + 1) }));
  const ids = checks.map(c => c.id), open: string[] = [];
  const n = Math.min(ids.length, Math.max(1, o.open ?? openCount(ids.length)));
  while (open.length < n) open.push(...ids.splice(Math.floor(random() * ids.length), 1));
  // The seal is a random number inside the exam: its fingerprint can be shown at once and gives nothing away.
  const exam: Exam = { v: 1, planPrint: print(plan), seal: crypto.randomBytes(24).toString('base64url'), checks, open: checks.filter(c => open.includes(c.id)).map(c => c.id) };
  return { exam, weak, unsure, other, against };
}

// ---------- one try

export type Results = { basics: Marked[]; checks: Marked[] };
/** full: every check was tried, not only the open ones. */
export type Attempt = { work?: Work; report?: Report; full: boolean; note: Omit<TryNote, 'n'> };

/** What the test room says, one line for each check that was asked for. A check it says nothing about did not pass. */
export const tally = (r: Report, checks: Check[]): Marked[] => checks.map(c => { const m = r.checks.find(x => x.id === c.id); return m ? tidy(m) : { id: c.id, ok: false, why: 'The test room did not come to this check.' }; });
/** Words that come out of the test room can hold anything the work wrote: one plain line is kept. */
export const tidy = (m: Marked): Marked => ({ id: m.id, ok: m.ok === true, ...(m.why && m.ok !== true ? { why: line(m.why, 300) } : {}) });
const oks = (l: Marked[]) => l.filter(m => m.ok).length;
const allOk = (l: Marked[]) => l.length > 0 && oks(l) === l.length;
/** Better work first: passed, then the basics, the open checks, the secret ones. */
export const better = (a: Pick<TryNote, 'passed' | 'basics' | 'open' | 'secret'>, b: typeof a): number => Number(b.passed) - Number(a.passed) || b.basics - a.basics || b.open - a.open || b.secret - a.secret;

export const secretOf = (exam: Exam): Check[] => exam.checks.filter(c => !exam.open.includes(c.id));
export const openOf = (exam: Exam): Check[] => exam.checks.filter(c => exam.open.includes(c.id));

const guess = (l: Turn[]) => l.reduce((n, m) => n + m.content.length / 3.2, 0);     // roughly, in tokens

/**
 * A fresh answer, then up to `mends` more to put right what the open checks, the basics and the work's own errors showed.
 * memory: how much the worker keeps in mind, in tokens: a file too long to be read and written again is started afresh.
 * doing: hears which stage it is in, in plain words.
 */
export async function attempt(o: { ask: Ask; plan: Plan; exam: Exam; openChecks?: Check[]; marker: Marker; mends?: number; request?: string; temperature?: number; memory?: number; signal?: AbortSignal; doing?: (what: string) => void }): Promise<Attempt> {
  const { plan, exam, marker, signal } = o, at = Date.now(), kind: Kind = plan.kind;
  const open = o.openChecks ?? openOf(exam), secret = exam.checks.filter(c => !open.some(x => x.id === c.id));
  const asked = { plan, open, request: o.request }, mends = o.mends ?? MENDS, memory = o.memory ?? 8192;
  let best: { work: Work; report: Report; marks: Marked[] } | undefined, trouble = '', hint = '', mended = 0;
  const count = (x: typeof best) => ({ passed: false, basics: x ? oks(x.report.basics) : 0, open: x ? oks(x.marks) : 0, secret: 0 });
  for (let i = 0; i <= mends; i++) {
    stop(signal);
    let prompt = workPrompt(asked, hint);
    if (best) {
      const wrong = wrongs(best.report.basics, best.report.errors, best.marks.flatMap(m => (m.ok ? [] : [{ check: open.find(c => c.id === m.id)!, why: m.why }])));
      const fix = mendPrompt(asked, best.work, wrong);
      prompt = guess(fix) + best.work.content.length / 3 < memory - 200 ? fix : workPrompt(asked, `An earlier answer was wrong in this way. Do not make these mistakes:\n${wrong.map(w => '- ' + w).join('\n')}\nKeep the file short.`);
    }
    o.doing?.(i ? 'Putting right what did not work' : 'Writing');
    const a = await o.ask(prompt, { maxTokens: ROOM.work, temperature: i ? Math.min(0.7, 0.2 + 0.2 * i) : o.temperature ?? WARMTH[0], signal });
    if (i) mended++;
    const got = readWork(a.text, kind, a.cut);
    if (!('work' in got)) {
      trouble = got.cut ? 'The answer was cut off before the end' : 'There was no usable file in the answer';
      hint = `Your last answer could not be used: ${got.problem}${got.cut ? ' Write a much shorter file this time: under 150 lines, no comments, only what is needed.' : ''}`;
      continue;
    }
    if (best && got.work.content === best.work.content) break;             // it changed nothing: asking again would be the same
    stop(signal);
    o.doing?.('Being tried in the test room');
    const report = await marker.mark({ work: got.work, names: plan.names, checks: open }, signal);
    const now = { work: got.work, report, marks: tally(report, open) };
    if (!best || better(count(now), count(best)) <= 0) best = now;          // as good and newer: carry on from there
    if (allOk(best.report.basics) && best.marks.every(m => m.ok)) break;
  }
  const note = { at, ms: 0, mended, basicsOf: best?.report.basics.length ?? 0, openOf: open.length, secretOf: secret.length };
  if (!best) return { full: false, note: { ...note, ms: Date.now() - at, ...count(undefined), trouble } };
  let report = best.report, marks = best.marks, full = false;
  if (allOk(report.basics) && marks.every(m => m.ok)) {
    stop(signal);
    o.doing?.('Taking the whole exam');
    // Everything once more, the open checks too: the card shows one marking of one piece of work, not two put together.
    report = await marker.mark({ work: best.work, names: plan.names, checks: exam.checks, picture: true }, signal);
    marks = tally(report, exam.checks); full = true;
  }
  report = { ...report, basics: report.basics.map(tidy), errors: report.errors.slice(0, 20).map(e => line(e, 300)), checks: marks };
  return { work: best.work, report, full, note: { ...note, ms: Date.now() - at, basicsOf: report.basics.length, ...score(report, exam, full) } };
}
/** How a marking counts, for a try note. */
export function score(r: Results, exam: Exam, full: boolean): Pick<TryNote, 'passed' | 'basics' | 'open' | 'secret'> {
  const ok = (l: Check[]) => l.filter(c => r.checks.find(m => m.id === c.id)?.ok).length, open = ok(openOf(exam)), secret = full ? ok(secretOf(exam)) : 0;
  return { basics: oks(r.basics), open, secret, passed: full && allOk(r.basics) && open + secret === exam.checks.length };
}

// ---------- many tries

/** same: several tries passed everything they were given but the same one or two checks. Then it is likely that a check is wrong, and the owner is asked instead of trying on all night, once for the same checks. */
export type Ended = 'passed' | 'tries' | 'time' | 'same';
const SAME = 3;
/**
 * Tries until one passes everything, the tries are used up or the time is over. from: tries made earlier. A try under way when the time
 * ends is finished. asked: the checks the owner was asked about already, and said to keep trying. Throws when it is stopped, and when a model or the test room fails several times in a row.
 */
export async function runProof(o: { ask: Ask; plan: Plan; exam: Exam; marker: Marker; tries: number; from?: number; asked?: string[]; until?: number; mends?: number; request?: string; memory?: number; signal?: AbortSignal;
  onTry?: (note: TryNote, made: Attempt) => void | Promise<void>; doing?: (what: string, n: number) => void }): Promise<{ why: Ended; tries: number; about?: string }> {
  let n = o.from ?? 0, fails = 0, only = '', times = 0;
  while (true) {
    stop(o.signal);
    if (n >= o.tries) return { why: 'tries', tries: n };
    if (o.until !== undefined && Date.now() >= o.until) return { why: 'time', tries: n };
    const k = n + 1;
    let made: Attempt;
    try {
      made = await attempt({ ...o, temperature: WARMTH[(k - 1) % WARMTH.length], doing: w => o.doing?.(w, k) });
      fails = 0;
    } catch (e) {
      stop(o.signal);
      // Nothing came of this try because a model or the test room failed, not because the work was bad. It does not count as one.
      if (++fails >= 3 || (e as any).final) throw e;
      await new Promise(r => setTimeout(r, 200 * fails));
      continue;
    }
    n = k;
    await o.onTry?.({ n, ...made.note }, made);
    if (made.note.passed) return { why: 'passed', tries: n };
    // An open check can be the wrong one too: then no try gets as far as the whole exam.
    if (made.report && allOk(made.report.basics)) {
      const now = made.report.checks.filter(c => !c.ok).map(c => c.id).join();
      times = now === only ? times + 1 : 1; only = now;
      if (times >= SAME && now.split(',').length <= Math.min(2, oks(made.report.checks)) && !o.asked?.includes(now)) return { why: 'same', tries: n, about: now };
    } else { times = 0; only = ''; }
  }
}
