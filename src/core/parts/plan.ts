// The list an answer works through: one line for each thing the person asked for. A model likes to say that everything works
// after trying the first two things. So a line can only be ticked together with what was seen, and not while a change is still
// untried; an answer that ends with open lines is sent back; and the person sees which lines nobody confirmed.
import type { Part, PartDeps } from '../parts.ts';
import type { Job, PlanLine } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';

const MOST_LINES = 20, LONG = 220, MOST_BACK = 2;
const TRIES = new Set(['try_page', 'try_site', 'run_command', 'check_project']);
const CODE = /\.(html?|css|m?[jt]sx?|cjs|py|java|cs|c|cc|cpp|go|rs|rb|php|vue|svelte|sh|ps1)$/i;
const flat = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Two lines that say the same in other words: most of the words of the shorter one are in both. */
function alike(a: string, b: string): boolean {
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []), x = words(a), y = words(b);
  return [...x].filter(w => y.has(w)).length >= Math.max(1, Math.min(x.size, y.size) * 0.6);
}
/** Steps of the newest try that changed nothing one can see. See try-page.ts for the words. */
function still(job: Job): string[] {
  const said = (job.messages ?? []).findLast(m => m.role === 'tool' && (m.name === 'try_page' || m.name === 'try_site'))?.content ?? '';
  return said.split(/\n+(?=STEP \d+: )/).filter(p => /^STEP \d/.test(p) && /ONLY THE TEXT CHANGED|NOTHING CHANGED/.test(p)).map(p => p.split('\n')[0].replace(/ NOTHING CHANGED.*$/, '').replace(/\.$/, '').slice(0, 90)).slice(0, 6);
}
/** The list as the model reads it. */
export const planText = (p: PlanLine[]) => p.map((l, i) => `${i + 1}. [${l.done ? 'x' : ' '}] ${l.what}${l.done && l.seen ? ` (seen: ${l.seen})` : ''}`).join('\n');

function install(d: PartDeps) {
  const { core } = d, { tools, jobs } = core;
  /** Changes nobody has tried yet, for each answer. */
  const untried = new Set<string>(), back = new Map<string, number>();
  const canTry = (ctx: ToolCtx) => tools.offer(ctx, [...TRIES]).length > 0;
  const tell = (job: Job) => d.send('plan', { jobId: job.id, plan: job.plan });
  tools.on('used', (u: { tool: string; ok: boolean; jobId?: string; root?: string }) => {
    const id = u.root ?? u.jobId; if (!id || !u.ok) return;
    if (TRIES.has(u.tool)) untried.delete(id);
  });
  // Only what runs or is shown has to be tried. Notes and lists are finished when they are written.
  jobs.on('touched', (job: Job, files: string[]) => { if (files.some(f => CODE.test(f))) untried.add(job.helperOf ?? job.id); });
  tools.on('job ended', (id: string) => { untried.delete(id); back.delete(id); });

  /** How to find out whether a line is really finished. Said when the list is made, because that is when it is read. */
  const HOW = 'Before you tick a line, try it as the person would: open the page anew, with nothing pressed before, and do only what the line says. A label or a status text that changes proves nothing: look at the thing itself, for example the color of a light before and after. What starts must also stop, sound included. When a try reports "ONLY THE TEXT CHANGED" or "NOTHING CHANGED" for the step that should show it, the line is not finished. Compare the notes it lists with the tune that was asked for. A line such as "repair what is wrong" is finished only when you have gone through all other lines and looked for faults in each.';
  tools.register({
    name: 'keep_plan', title: 'Keep the list of what was asked', group: 'Everyday', risk: 'look',
    description: 'Keeps the list of what the person asked for, so that nothing is forgotten. The person sees it. Use it at the start of a job with more than two wishes: one line for each single thing asked for, in the person\'s words, each of which can be checked by itself. Use it again when lines are finished: send the whole list, and for each finished line set "done" and say in "seen" what you saw that proves it, such as "pressed 2: the lights ran from left to right". Reading the code is not seeing.',
    parameters: { type: 'object', required: ['lines'], properties: { lines: { type: 'array', description: `The whole list, up to ${MOST_LINES} lines.`, items: { type: 'object', required: ['what'], properties: {
      what: { type: 'string', description: 'One thing the person asked for.' }, done: { type: 'boolean', description: 'true when it is finished and was seen to work.' }, seen: { type: 'string', description: 'For a finished line: what you did and what you saw.' } } } } } },
    available: ctx => ctx.isOwner && !!ctx.workspaceId && !ctx.root,
    summary: () => 'Keep the list of what was asked',
    async run(a, ctx) {
      const job = ctx.jobId ? jobs.live.get(ctx.jobId) : undefined;
      if (!job) throw new Error('A list can only be kept by an answer in a workspace.');
      const rows = (Array.isArray(a.lines) ? a.lines : []).slice(0, MOST_LINES).map((l: any) => ({ what: flat(l?.what ?? l, LONG), done: l?.done === true, seen: flat(l?.seen, LONG) })).filter(l => l.what);
      if (!rows.length) throw new Error('"lines" must have at least one line, each with "what".');
      const old = job.plan ?? [], same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
      const says: string[] = [], stale = untried.has(job.id) && canTry(ctx);
      const next: PlanLine[] = rows.map(l => {
        const was = old.find(o => same(o.what, l.what));
        if (!l.done) return { what: l.what, done: false };
        if (was?.done && (!l.seen || same(l.seen, was.seen ?? ''))) return was;
        if (!l.seen) { says.push(`"${l.what}" was not ticked: say in "seen" what you did and what you saw.`); return { what: l.what, done: false }; }
        if (stale) { says.push(`"${l.what}" was not ticked: you changed files since you last tried the work. Try it again first.`); return { what: l.what, done: false }; }
        return { what: l.what, done: true, seen: l.seen };
      });
      // A line that is still open does not go away because the model stopped naming it. The same line in other words may take its place.
      const fresh = next.filter(n => !old.some(o => same(o.what, n.what)));
      for (const o of old) if (!o.done && !next.some(n => same(n.what, o.what))) {
        const k = fresh.findIndex(n => alike(n.what, o.what));
        if (k >= 0) { fresh.splice(k, 1); continue; }
        if (next.length < MOST_LINES) { next.push({ what: o.what, done: false }); says.push(`"${o.what}" is still open, so it stays on the list.`); }
        else says.push(`"${o.what}" is still open, but the list is full. Do not forget it.`);
      }
      const doubt = next.some(l => l.done && !old.some(o => o.done && same(o.what, l.what))) ? still(job) : [];
      if (doubt.length) says.push(`In your last try these steps changed nothing on the page but text, or nothing at all: ${doubt.join('; ')}. If a line you ticked is about one of them, it does not work yet: send the list again with that line open, and repair it.`);
      job.plan = next; tell(job);
      const open = next.filter(l => !l.done).length;
      return `The list now, ${open ? `${open} open` : 'all done'}:\n${planText(next)}${says.length ? '\n\n' + says.join('\n') : ''}${old.length ? '' : '\n\n' + HOW}`;
    },
  });

  /** The model wants to end its answer. What it still has to do, or null. */
  const nudge = (job: Job, ctx: ToolCtx): string | null => {
    if (job.helperOf || !job.workspaceId || !tools.offer(ctx, ['keep_plan']).length) return null;
    const n = back.get(job.id) ?? 0; if (n >= MOST_BACK) return null;
    const again = (text: string) => { back.set(job.id, n + 1); return `[Atlas] ${text}`; };
    const open = job.plan?.filter(l => !l.done) ?? [];
    if (open.length) return again(`Your list still has open lines:\n${planText(open)}\nFor each of them: finish it, try it, and tick it with keep_plan. If one cannot be done or tried, leave it open and say so plainly in your answer. Then write your answer.`);
    // Ticked, and then changed once more: what was seen is not what is there now.
    if (job.plan && untried.has(job.id) && canTry(ctx)) return again('You changed code after you last tried it, so nobody knows whether the lines you ticked still work. Try it once more the way the person would, repair what is wrong, and then write your answer.');
    // Code of a project with tests was changed, and they were not run since (see check-project.ts).
    const tests = !n && untried.has(job.id) ? core.parts.checks?.nudge(job, ctx) : null; if (tests) return again(tests);
    if (job.plan || n) return null;
    // A long request whose code was changed, and no list was ever made: small wishes are what gets forgotten.
    const asked = (job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content ?? '';
    if (asked.length < 250 || /\n```/.test(asked) || !job.touchedAny?.some(f => CODE.test(f))) return null;
    return again(`Before you finish, read the request once more and make a list with keep_plan: one line for each single thing that was asked for, also the small ones. Then ${canTry(ctx) ? 'try' : 'check'} each line the way the person would, starting from a freshly opened page or a fresh start. Look at whether the person really gets what was meant, not only at whether something reacts. Repair what is missing, tick what you saw, and then write your answer.`);
  };
  core.parts.plan = { nudge, text: planText, stale: (job: Job) => !!job.plan?.some(l => l.done) && untried.has(job.id) };
}

export const part: Part = { name: 'plan', install };
