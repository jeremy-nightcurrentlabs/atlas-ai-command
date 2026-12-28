// Learning from what worked: when a solution is kept, who is told about which, and the screen where the owner sees them all, deletes
// them or turns it off. The list itself and the look-up are in ../solutions.ts.
import type { Part, PartDeps } from '../parts.ts';
import type { Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { aiLog } from '../log.ts';
import { runsOnInternet } from '../brains/types.ts';
import { Solutions, tell, type By } from '../solutions.ts';
import { asked } from './first-look.ts';

const CODE = /\.(html?|css|m?[jt]sx?|cjs|py|java|kt|cs|c|cc|cpp|h|hpp|go|rs|rb|php|swift|lua|sh|ps1|bat|sql|vue|svelte|json|ya?ml|toml|xml|svg)$/i;
/** The person says that the last answer did not do it. */
const WRONG = /\b(?:does|do|did|is|are|still|was)(?:n't|n’t| not) (?:work|right|fixed|help|do)|\b(?:still (?:broken|wrong|fails?|failing|the same)|not working|not fixed|that (?:broke|was wrong)|worse|undo (?:it|that|this))\b/i;

function install(d: PartDeps) {
  const { core, routes, readJson, pin, changed } = d, kept = new Solutions(core.paths.root);
  const on = () => core.store.getSetting('solutions.on', true) === true;
  /** By answer: what it was told, and how it stood when it ended. */
  const told = new Map<string, Set<string>>(), stood = new Map<string, { by: By; failed?: string }>();
  /** Which solutions this work may see. null: none. A model on another PC gets none, and one on the internet only those of the project it is working in. */
  const may = (ctx: ToolCtx): { only: boolean } | null => {
    if (!on() || !ctx.isOwner || ctx.remote || core.guards.strict(ctx)) return null;
    const job = ctx.jobId ? core.jobs.live.get(ctx.jobId) : undefined, brain = job && core.brains.get(job.awayId ?? job.brainId);
    return brain?.pool ? null : { only: !!brain && runsOnInternet(brain) };
  };
  const mark = (ctx: ToolCtx, id: string) => { const j = ctx.root ?? ctx.jobId; if (!j) return; const s = told.get(j) ?? new Set(); s.add(id); told.set(j, s); };

  core.tools.register({
    name: 'past_solutions', title: 'Look up what solved a problem before', group: 'Code map', risk: 'look',
    description: 'Looks up solutions that worked before, in this project and others on this PC: what was asked, what had failed, and the lines that were changed. Each was confirmed, by the tests or by trying. Use it when an error keeps coming back, or before you build something of a kind that may have been built before. Say in "about" what it is about: the error message, or the thing to build.',
    parameters: { type: 'object', properties: { about: { type: 'string', description: 'The error message, or a few words about the task.' }, id: { type: 'string', description: 'The id of one solution, to read all of it.' } } },
    available: ctx => !!may(ctx) && kept.all().length > 0,
    summary: a => (a.id ? 'Read an earlier solution' : `Look for earlier solutions about "${String(a.about ?? '').slice(0, 120)}"`),
    async run(a, ctx) {
      const who = may(ctx); if (!who) throw new Error('Earlier solutions are not available here.');
      if (typeof a.id === 'string' && a.id.trim()) {
        const s = kept.get(a.id.replace(/[[\]\s]/g, '')); if (!s || (who.only && s.ws !== ctx.workspaceId)) return 'There is no solution with that id.';
        mark(ctx, s.id); return tell(s, s.ws === ctx.workspaceId, 9000);
      }
      if (typeof a.about !== 'string' || !a.about.trim()) throw new Error('Say in "about" what to look for.');
      const l = kept.like(a.about, { ws: ctx.workspaceId, only: who.only, most: 3, least: 0.15 }), m = kept.met(a.about, { ws: ctx.workspaceId, only: who.only }), all = [...new Set([...(m ? [m] : []), ...l.map(x => x.s)])].slice(0, 3);
      if (!all.length) return 'Nothing like that has been solved here before.';
      for (const s of all) mark(ctx, s.id);
      return `${all.map(s => tell(s, s.ws === ctx.workspaceId, 2600)).join('\n')}\nThey are examples from other work. Check what is different here before you use any of it.`;
    },
  });

  core.parts.solutions = {
    list: kept,
    /** For the start of a job: what was solved before and is like this request. '' : nothing. */
    told(job: Job, ctx: ToolCtx, share: number): string {
      const words = asked((job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content ?? '').words;
      // "It still does not work": what the last answer did was not a solution.
      const before = job.after?.at(-1); if (before && WRONG.test(words) && kept.forget(before)) aiLog(job.id, 'an earlier solution was forgotten, because it did not work');
      const who = may(ctx); if (!who || share < 3000) return '';
      let files: string[] = []; try { files = core.workspaces.tree(job.workspaceId!, '').entries.filter((e: any) => !e.dir).map((e: any) => e.path); } catch { /* it works without */ }
      const l = kept.like(words, { ws: job.workspaceId, only: who.only, files }); if (!l.length) return '';
      for (const { s } of l) mark(ctx, s.id);
      aiLog(job.id, 'earlier solutions told', { n: l.length, best: Math.round(l[0].score * 100) });
      const most = Math.min(5000, Math.floor(share * 0.3)), here = (s: { ws: string }) => s.ws === job.workspaceId;
      return `Solved before, and like this request. Take from it what fits, such as the way it was done and what went wrong on the way, and check what is different here. The files of this project count, not these.\n${l.map(({ s }, i) => tell(s, here(s), Math.floor(most * (l.length === 1 ? 1 : i ? 0.35 : 0.65)))).join('\n')}`;
    },
    /** For the retry loop: the same failure was met and solved before. */
    met(job: Job, ctx: ToolCtx, failure: string): string {
      const who = may(ctx); if (!who) return '';
      const s = kept.met(failure, { ws: job.workspaceId, only: who.only, not: [...told.get(job.id) ?? []] }); if (!s) return '';
      mark(ctx, s.id); return `\nA failure like this was met before. This is how it was solved then:\n${tell(s, s.ws === job.workspaceId, 1500)}`;
    },
    /** How an answer stood at its end. `tests`: of the project's tests, when they ran after the last change (see check-project.ts). */
    ends(job: Job, tests: { passed: boolean; failed?: string } | null) {
      if (job.helperOf || job.userId !== 'owner') return;
      const list = job.plan ?? [], own = list.filter(l => l.done && l.by === 'atlas').length;
      const bad = (tests && !tests.passed) || core.parts.blind?.doubt(job) || job.verdict === 'problems';
      let by: By | null = null;
      if (bad) by = null;
      else if (tests?.passed) by = 'tests';
      else if (list.length && list.every(l => l.done) && own >= 2) by = 'list';
      else if (job.verdict === 'good' && job.byTrying) by = 'checker';
      if (by) stood.set(job.id, { by, failed: tests?.failed }); else stood.delete(job.id);
    },
    forget: (id: string) => kept.forget(id),
  };

  core.jobs.on('finished', (job: Job) => {
    const how = stood.get(job.id), was = told.get(job.id); stood.delete(job.id); told.delete(job.id);
    if (job.helperOf || !job.workspaceId || !job.touchedAny?.some(f => CODE.test(f))) return;
    if (was?.size && job.result !== 'stopped') kept.rate([...was], job.result === 'ok' && !!how);
    if (!on() || job.result !== 'ok' || !how) return;
    try {
      const w = core.workspaces.get(job.workspaceId), texts = core.answers.texts(job.id, w.id).filter(t => CODE.test(t.path)); if (!texts.length || w.wide) return;
      const request = (job.messages ?? []).filter(m => m.role === 'user' && !m.own).slice(-2).map(m => asked(m.content).words.trim()), last = request.at(-1) ?? '';
      // "Yes, do that" says nothing by itself: the message before it goes with it.
      const s = kept.add({ id: job.id, ws: w.id, project: w.name, asked: last.length < 60 && request.length > 1 ? `${request[0].slice(-400)}\n${last}` : last, failed: how.failed, by: how.by, texts });
      if (s) { aiLog(job.id, 'the solution was kept', { by: s.by, files: s.files.length, letters: s.change.length }); changed(); }
    } catch (e) { aiLog(job.id, 'the solution could not be kept', { why: (e as Error).message }); }
  });

  const view = () => ({ on: on(), list: kept.all().map(s => ({ id: s.id, at: s.at, project: s.project, asked: s.asked.slice(0, 300), by: s.by, files: s.files, change: s.change, good: s.good })) });
  routes['GET /api/solutions'] = view;
  routes['POST /api/solutions'] = async req => {
    pin(req); const b = await readJson(req);
    if (typeof b?.on === 'boolean') core.store.setSetting('solutions.on', b.on);
    else if (b?.forget === 'all') kept.forget();
    else if (typeof b?.forget === 'string') kept.forget(b.forget);
    else throw d.fail(400, 'Say what to change');
    return view();
  };
}
export const part: Part = { name: 'solutions', install };
