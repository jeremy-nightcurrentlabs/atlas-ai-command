// The counts and the plain words of the Proof experiment, from its results alone. Pure: experiment.ts writes the file.
import type { Exam, Step } from '../../src/core/proof/types.ts';
import { TASKS } from './tasks.ts';
import { stepWords } from '../../src/core/proof/exam.ts';

type Cost = { ms: number; tokens: number; asks: number };
export type Setup = { kind: 'setup'; at: number; worker: string; examiner: string; workerModel?: string; examinerModel?: string; tasks: string[]; tries: number; mends: number; seed: number; room: number; memory: number; parallel: number; think: boolean; minutes?: number; code: string };
/** wrong: the checks a known right solution fails. caughtFairly: caught by a check that is itself right. */
export type ExamRec = { kind: 'exam'; task: string; exam?: Exam; weak?: number; unsure?: number; unsureWrong?: number; other?: number; against?: number; againstRight?: number; trouble?: string; wrong?: { id: string; open: boolean; says: string; steps: Step[]; why: string }[]; broken?: { what: string; caught: boolean; caughtFairly: boolean }[] } & Cost;
type Truth = { ok: boolean; fails: string[] };
/** first: the first answer of the try, as it came. last: what the try ended with, after mends. handed: Proof would hand it over. */
export type TryRec = { kind: 'try'; task: string; n: number; first: Truth; last: Truth; examPass: boolean; handed: boolean; examFails: string[]; openOk?: number; openOf?: number; mended: number; trouble?: string } & Cost;
export type Rec = Setup | ExamRec | TryRec;

/** The range the true share may well lie in, given so few cases (Wilson, 95 in 100). */
export function range(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96, p = k / n, d = 1 + z * z / n, m = (p + z * z / (2 * n)) / d, w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [Math.max(0, m - w), Math.min(1, m + w)];
}
const pc = (x: number) => Math.round(x * 100);
const of = (k: number, n: number) => (n ? `${k} of ${n} (${pc(k / n)}%, could be ${pc(range(k, n)[0])} to ${pc(range(k, n)[1])}%)` : 'none to count');

export function summary(recs: Rec[]): string {
  const s = recs.find((r): r is Setup => r.kind === 'setup'); if (!s) return 'Nothing has been run yet.\n';
  const exams = recs.filter((r): r is ExamRec => r.kind === 'exam'), tries = recs.filter((r): r is TryRec => r.kind === 'try');
  const made = exams.filter(e => e.exam), l = [...new Set(tries.map(t => t.task))].map(id => {
    const mine = tries.filter(t => t.task === id).sort((a, b) => a.n - b.n), e = exams.find(x => x.task === id), handed = mine.find(t => t.handed);
    return { id, mine, e, handed, kind: TASKS.find(t => t.id === id)?.plan.kind ?? '', done: !!handed || !e?.exam || mine.length >= s.tries };
  });
  const jobs = l.filter(j => j.done), half = l.filter(j => !j.done), n = jobs.length;       // a job in the middle of its tries is not counted yet
  const handed = jobs.filter(j => j.handed), right = handed.filter(j => j.handed!.last.ok), all = jobs.flatMap(j => j.mine);
  const blocked = jobs.filter(j => j.mine.some(t => t.last.ok && !t.examPass)), wrongly = blocked.filter(j => { const w = new Set(j.e?.wrong?.map(x => x.id)); return j.mine.some(t => t.last.ok && t.examFails.some(f => w.has(f))); });
  const first = jobs.filter(j => j.mine[0].first.ok), mended = jobs.filter(j => j.mine[0].last.ok), any = jobs.filter(j => j.mine.some(t => t.last.ok));
  const checks = made.reduce((k, e) => k + e.exam!.checks.length, 0), wrong = made.flatMap(e => e.wrong!.map(w => ({ ...w, task: e.task }))), broken = made.flatMap(e => e.broken!);
  // What if a check that no try passes were taken for a wrong one and dropped?
  const sat = (t: TryRec) => !t.last.fails.some(f => /^(?:there was no usable file|(?:opens|shows|answers|alone|named): )/.test(f));     // there was work, and it passed the basics
  const whatIf = jobs.filter(j => j.e?.exam).map(j => {
    const marked = j.mine.filter(sat), dropped = j.e!.exam!.checks.filter(c => marked.length && marked.every(t => t.examFails.includes(c.id))).map(c => c.id);
    const w = new Set(j.e!.wrong!.map(x => x.id));
    return { id: j.id, dropped: dropped.length, rightly: dropped.filter(d => w.has(d)).length, wrong: w.size, rest: j.e!.exam!.checks.length - dropped.length, handed: marked.find(t => t.examFails.every(f => dropped.includes(f))) };
  });
  const given = whatIf.filter(x => x.handed && x.rest > 0);
  const cost = (rs: Cost[]) => { const ms = rs.reduce((k, r) => k + r.ms, 0), tk = rs.reduce((k, r) => k + r.tokens, 0); return `${(ms / 60_000).toFixed(1)} minutes, ${tk} tokens, ${ms ? (tk / (ms / 1000)).toFixed(1) : 0} a second for each job`; };
  const list = (js: { id: string }[]) => (js.length ? ` (${js.map(j => j.id).join(', ')})` : '');
  const o: string[] = [];
  o.push('# Proof experiment', '', `Worker: ${s.workerModel ?? s.worker}. Examiner: ${s.examinerModel ?? s.examiner}. Up to ${s.tries} tries for a job, up to ${s.mends} mends in a try, answers of at most ${s.room} tokens, seed ${s.seed}. Version of the prompts, test room and jobs: ${s.code}.`,
    `${s.tasks.length} jobs chosen, ${exams.length} exams asked for, ${n} jobs finished${half.length ? `, ${half.length} still being tried and not counted` : ''}.`,
    'Right means: it passes the hand-written truth checks, which no model saw. The range after each count shows how little so few cases can say.', '');
  o.push('## Do many tries beat one?', '',
    `- Right with the first single answer: ${of(first.length, n)}${list(first)}`,
    `- Right after the first try with its mends: ${of(mended.length, n)}${list(mended)}`,
    `- Handed over by Proof and truly right: ${of(right.length, n)}${list(right)}`,
    `- At least one try was right, whether or not the exam let it through: ${of(any.length, n)}${list(any)}`,
    '- The worker sees the open checks from its first answer on, so this is not the same as plain asking: right open checks help it, wrong ones mislead it.', '');
  o.push('## Can the exam be trusted?', '',
    `- FALSE PASSES, handed over but not right: ${of(handed.length - right.length, handed.length)} of the results handed over${list(handed.filter(j => !j.handed!.last.ok))}`,
    `- Jobs where right work was turned away: ${of(blocked.length, n)}${list(blocked)}, by a check that is itself wrong in ${wrongly.length}`,
    `- Exams that could not be made at all: ${of(exams.length - made.length, exams.length)}${list(exams.filter(e => !e.exam).map(e => ({ id: e.task })))}`,
    `- Checks that a known right solution fails (wrong, or about something the plan does not say): ${wrong.length} of ${checks}${checks ? ` (${pc(wrong.length / checks)}%)` : ''}. No range: the checks of one exam go wrong together`,
    `- Exams with at least one such check, which can never be passed by right work: ${of(made.filter(e => e.wrong!.length).length, made.length)}${list(made.filter(e => e.wrong!.length).map(e => ({ id: e.task })))}`,
    `- Quietly broken versions that no right check catches: ${of(broken.filter(b => !b.caughtFairly).length, broken.length)}`,
    `- Quietly broken versions the exam as a whole lets through: ${broken.filter(b => !b.caught).length} of ${broken.length}. This looks good only because a wrong check turns everything away, right work too`,
    `- Checks thrown away because a page that does nothing passes them: ${made.reduce((k, e) => k + (e.weak ?? 0), 0)}`,
    `- Checks thrown away because no sample answer passed them and the plan does not bear them out: ${made.reduce((k, e) => k + (e.against ?? 0), 0)}, of which ${made.reduce((k, e) => k + (e.againstRight ?? 0), 0)} were right after all`,
    `- Checks thrown away because the examiner gave two different answers: ${made.reduce((k, e) => k + (e.unsure ?? 0), 0)}, of which ${made.reduce((k, e) => k + (e.unsureWrong ?? 0), 0)} were really wrong`,
    `- Checks thrown away because their steps do something else than their sentence says: ${made.reduce((k, e) => k + (e.other ?? 0), 0)}`, '');
  const cell = (a: boolean, b: boolean) => all.filter(t => t.last.ok === a && t.examPass === b).length;
  o.push('## All tries together', '', '| | exam passed | exam not passed |', '|---|---|---|', `| truly right | ${cell(true, true)} | ${cell(true, false)} |`, `| not right | ${cell(false, true)} | ${cell(false, false)} |`, '', 'Tries at the same job are not independent, so no range is given here.', '');
  o.push('## What if checks that no try passes are dropped as wrong?', '', `Worked out afterwards from the same tries, for the ${whatIf.length} jobs with an exam.`, '',
    `- Dropped: ${whatIf.reduce((k, x) => k + x.dropped, 0)} checks, of which ${whatIf.reduce((k, x) => k + x.rightly, 0)} were really wrong (there were ${whatIf.reduce((k, x) => k + x.wrong, 0)} wrong ones)`,
    `- Handed over then: ${of(given.length, n)}${list(given.map(x => ({ id: `${x.id} with ${x.rest} checks left` })))}`,
    `- Of those, not right: ${of(given.filter(x => !x.handed!.last.ok).length, given.length)}${list(given.filter(x => !x.handed!.last.ok))}`, '');
  o.push('## Job by job', '', '| job | kind | exam (wrong) | tries | first answer | first try | handed over | right |', '|---|---|---|---|---|---|---|---|');
  for (const j of l) o.push(`| ${j.id}${j.done ? '' : ' (not finished)'} | ${j.kind} | ${j.e?.exam ? `${j.e.exam.checks.length} (${j.e.wrong!.length})` : 'none'} | ${j.mine.length} | ${j.mine[0].first.ok ? 'right' : 'wrong'} | ${j.mine[0].last.ok ? 'right' : 'wrong'} | ${j.handed ? `try ${j.handed.n}` : 'no'} | ${j.handed ? (j.handed.last.ok ? 'yes' : 'NO') : '-'} |`);
  if (wrong.length) { o.push('', '## Checks that turn away right work', ''); for (const w of wrong) o.push(`- ${w.task}${w.open ? ' (open)' : ''}: "${w.says}": ${w.steps.map(stepWords).join(', then ')}. The right solution: ${w.why}`); }
  const missed = made.flatMap(e => e.broken!.filter(b => !b.caughtFairly).map(b => `- ${e.task}: ${b.what}`));
  if (missed.length) o.push('', '## Broken versions that no right check catches', '', ...missed);
  const bad = handed.filter(j => !j.handed!.last.ok);
  if (bad.length) { o.push('', '## What was wrong with the false passes', ''); for (const j of bad) o.push(`- ${j.id}: ${j.handed!.last.fails.slice(0, 5).join(' / ')}`); }
  o.push('', '## What it cost', '', `- Exams: ${cost(exams)}`, `- Tries: ${cost(tries)}`, ...(s.parallel > 1 ? [`- ${s.parallel} jobs ran at once, so the time on the clock was shorter than these minutes.`] : []), '', 'Limits: small jobs with a plan already settled by hand, so nothing here says whether a model writes good plans. One seed. How a thing looks was not judged.', '');
  return o.join('\n');
}
