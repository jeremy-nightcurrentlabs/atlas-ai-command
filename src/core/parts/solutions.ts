// Learning from what worked: when a solution is kept, who is told about which, and the screen where the owner turns it on, looks at each
// one, deletes them, and names projects that nothing is kept from. The list itself and the look-up are in ../solutions.ts.
//
//   - Off until the owner turns it on. Only a "yes" that was really given counts: beta versions had it on without asking.
//   - Each one waits until the owner has looked at it. Whoever turns that off still sees first what was confirmed least surely.
//   - They are told to models on this PC only: not to one on another PC, and not to one on the internet.
import fs from 'node:fs';
import path from 'node:path';
import type { Part, PartDeps } from '../parts.ts';
import { BENCH_SPACE, type Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { aiLog } from '../log.ts';
import { runsOnInternet } from '../brains/types.ts';
import { Solutions, isTest, tell, type By, type Text } from '../solutions.ts';
import { asked } from './first-look.ts';

const CODE = /\.(html?|css|m?[jt]sx?|cjs|py|java|kt|cs|c|cc|cpp|h|hpp|go|rs|rb|php|swift|lua|sh|ps1|bat|sql|vue|svelte|json|ya?ml|toml|xml|svg)$/i;
/** The person says that the last answer did not do it. */
const WRONG = /\b(?:does|do|did|is|are|still|was)(?:n't|n’t| not) (?:work|right|fixed|help|do)|\b(?:still (?:broken|wrong|fails?|failing|the same)|not working|not fixed|that (?:broke|was wrong)|worse|undo (?:it|that|this))\b/i;

type Never = { path: string; name: string; ids: string[] };
let waiting = () => 0;

function install(d: PartDeps) {
  const { core, routes, readJson, pin, changed } = d;
  const on = () => core.store.getSetting('solutions.on', false) === true, review = () => core.store.getSetting('solutions.review', true) !== false;
  /** Folders that nothing is kept from. ids: the workspaces they were, so that what was kept from them is known when a workspace was removed. */
  const never = () => core.store.getSetting<Never[]>('solutions.never', []);
  const inside = (file: string, dir: string) => { const r = path.relative(dir, file); return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)); };
  const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return p; } };
  const idsOf = (n: Never) => [...n.ids, ...core.workspaces.list().filter(w => inside(real(w.path), n.path)).map(w => w.id)];
  const barred = () => new Set(never().flatMap(idsOf));
  /** What did not work is no solution. An answer never stops because of this list. */
  const drop = (id: string) => { try { return kept.forget(id); } catch (e) { aiLog(id, 'an earlier solution could not be forgotten', { why: (e as Error).message }); return false; } };
  const kept = new Solutions(core.paths.root, { agreed: on(), never: barred });
  waiting = () => (on() ? kept.waiting() : 0);
  /** By answer: what it was told, and how it stood when it ended. */
  const told = new Map<string, Set<string>>(), stood = new Map<string, { by: By; failed?: string }>(), missed = new Map<string, { texts: Text[]; failed: string }>();
  /** What an answer changed, when it may be kept at all. A file inside a folder that nothing is kept from rules out the whole answer. */
  const textsOf = (id: string, ws: string): Text[] => {
    if (!on() || barred().has(ws)) return [];
    const w = core.workspaces.get(ws), l = core.answers.texts(id, w.id).filter(t => CODE.test(t.path)); if (w.wide) return [];
    const files = core.answers.changes(id, w.id), out = never(); return files.some(f => out.some(n => inside(real(path.join(w.path, f.path)), n.path) || inside(path.join(real(w.path), f.path), n.path))) ? [] : l;
  };
  /** May this work see them? Not a model on another PC or on the internet: what was kept here stays here. */
  const may = (ctx: ToolCtx): boolean => {
    if (!on() || ctx.space === BENCH_SPACE || !ctx.isOwner || ctx.remote || core.guards.strict(ctx)) return false;
    const job = ctx.jobId ? core.jobs.live.get(ctx.jobId) : undefined, brain = job && core.brains.get(job.awayId ?? job.brainId);
    return !(brain && (brain.pool || runsOnInternet(brain)));
  };
  const mark = (ctx: ToolCtx, id: string) => { const j = ctx.root ?? ctx.jobId; if (!j) return; const s = told.get(j) ?? new Set(); s.add(id); told.set(j, s); };

  core.tools.register({
    name: 'past_solutions', title: 'Look up what solved a problem before', group: 'Code map', risk: 'look',
    description: 'Looks up solutions that worked before, in this project and others on this PC: what was asked, what had failed, and the lines that were changed. Each was confirmed, by the tests or by trying. Use it when an error keeps coming back, or before you build something of a kind that may have been built before. Say in "about" what it is about: the error message, or the thing to build.',
    parameters: { type: 'object', properties: { about: { type: 'string', description: 'The error message, or a few words about the task.' }, id: { type: 'string', description: 'The id of one solution, to read all of it.' } } },
    available: ctx => may(ctx) && kept.any(),
    summary: a => (a.id ? 'Read an earlier solution' : `Look for earlier solutions about "${String(a.about ?? '').slice(0, 120)}"`),
    async run(a, ctx) {
      if (!may(ctx)) throw new Error('Earlier solutions are not available here.');
      if (typeof a.id === 'string' && a.id.trim()) {
        const s = kept.get(a.id.replace(/[[\]\s]/g, '')); if (!s) return 'There is no solution with that id.';
        mark(ctx, s.id); return tell(s, s.ws === ctx.workspaceId, 9000);
      }
      if (typeof a.about !== 'string' || !a.about.trim()) throw new Error('Say in "about" what to look for.');
      const l = kept.like(a.about, { ws: ctx.workspaceId, most: 3, least: 0.15 }), m = kept.met(a.about), all = [...new Set([...(m ? [m] : []), ...l.map(x => x.s)])].slice(0, 3);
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
      const before = job.after?.at(-1); if (before && WRONG.test(words) && drop(before)) aiLog(job.id, 'an earlier solution was forgotten, because it did not work');
      if (!may(ctx) || share < 3000) return '';
      let files: string[] = []; try { files = core.workspaces.tree(job.workspaceId!, '').entries.filter((e: any) => !e.dir).map((e: any) => e.path); } catch { /* it works without */ }
      const l = kept.like(words, { ws: job.workspaceId, files }); if (!l.length) return '';
      for (const { s } of l) mark(ctx, s.id);
      aiLog(job.id, 'earlier solutions told', { n: l.length, best: Math.round(l[0].score * 100) });
      const most = Math.min(5000, Math.floor(share * 0.3)), here = (s: { ws: string }) => s.ws === job.workspaceId;
      return `Solved before, and like this request. Take from it what fits, such as the way it was done and what went wrong on the way, and check what is different here. The files of this project count, not these.\n${l.map(({ s }, i) => tell(s, here(s), Math.floor(most * (l.length === 1 ? 1 : i ? 0.35 : 0.65)))).join('\n')}`;
    },
    /** For the retry loop: the same failure was met and solved before. */
    met(job: Job, ctx: ToolCtx, failure: string): string {
      if (!may(ctx)) return '';
      const s = kept.met(failure, { not: [...told.get(job.id) ?? []] }); if (!s) return '';
      mark(ctx, s.id); return `\nA failure like this was met before. This is how it was solved then:\n${tell(s, s.ws === job.workspaceId, 1500)}`;
    },
    /** The tests failed on the way: the attempt is remembered, to be kept beside what solved it. The last one before that counts. */
    failed(id: string, ws: string, failed: string) {
      const job = core.jobs.live.get(id); if (!job || job.userId !== 'owner' || job.space === BENCH_SPACE || job.workspaceId !== ws) return;
      try { const texts = textsOf(id, ws); if (texts.length) missed.set(id, { texts, failed }); } catch { /* it is kept without */ }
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
    forget: drop,
  };

  core.jobs.on('finished', (job: Job) => {
    const how = stood.get(job.id), was = told.get(job.id), tried = missed.get(job.id); missed.delete(job.id); stood.delete(job.id); told.delete(job.id);
    if (job.helperOf || job.space === BENCH_SPACE || !job.workspaceId || !job.touchedAny?.some(f => CODE.test(f))) return;
    if (was?.size && job.result !== 'stopped') kept.rate([...was], job.result === 'ok' && !!how);
    if (!on() || job.result !== 'ok' || !how) return;
    try {
      const w = core.workspaces.get(job.workspaceId), texts = textsOf(job.id, w.id); if (!texts.length) return;
      const request = (job.messages ?? []).filter(m => m.role === 'user' && !m.own).slice(-2).map(m => asked(m.content).words.trim()), last = request.at(-1) ?? '';
      // "Yes, do that" says nothing by itself: the message before it goes with it.
      const s = kept.add({ id: job.id, ws: w.id, project: w.name, asked: last.length < 60 && request.length > 1 ? `${request[0].slice(-400)}\n${last}` : last, failed: how.failed, tried, by: how.by, texts,
        // A checker is a model too, and tests that the answer changed itself prove less: these are looked at in any case.
        waits: review() || how.by === 'checker' || texts.some(t => t.before !== null && isTest(t.path)) });
      if (s) { aiLog(job.id, 'the solution was kept', { by: s.by, waits: !!s.waits, files: s.files.length, letters: s.change.length }); changed(); }
    } catch (e) { aiLog(job.id, 'the solution could not be kept', { why: (e as Error).message }); }
  });

  const view = () => {
    const list = core.workspaces.list(), out = never(), all = kept.all(), no = barred();
    return {
      on: on(), review: review(),
      list: all.map(s => ({ id: s.id, at: s.at, project: s.project, asked: s.asked, by: s.by, files: s.files, change: s.change, failed: s.tried?.failed ?? s.failed, tried: s.tried?.change, good: s.good, waits: !!s.waits, never: no.has(s.ws) })),
      projects: [...list.filter(w => !w.wide && !out.some(n => real(w.path) === n.path)).map(w => ({ id: w.id, name: w.name, never: no.has(w.id), fixed: no.has(w.id), kept: all.filter(s => s.ws === w.id).length })),
        ...out.map(n => ({ id: n.path, name: n.name, never: true, fixed: false, kept: all.filter(s => idsOf(n).includes(s.ws)).length }))],
    };
  };
  const done = (what: () => unknown) => { try { return what(); } catch (e) { throw d.fail(500, (e as Error).message); } };
  routes['GET /api/solutions'] = view;
  routes['POST /api/solutions'] = async req => {
    pin(req); const b = await readJson(req), id = typeof b?.project === 'string' ? b.project : '';
    if (typeof b?.on === 'boolean') core.store.setSetting('solutions.on', b.on);
    else if (typeof b?.review === 'boolean') core.store.setSetting('solutions.review', b.review);
    else if (b?.approve === 'all') kept.approve();
    else if (typeof b?.approve === 'string') kept.approve(b.approve);
    else if (b?.forget === 'all') done(() => kept.forget());
    else if (typeof b?.forget === 'string') done(() => kept.forget(b.forget));
    else if (id && typeof b.never === 'boolean') {
      const l = never();
      if (!b.never) core.store.setSetting('solutions.never', l.filter(n => n.path !== id));
      else if (!l.some(n => n.path === id)) {
        const w = core.workspaces.list().find(w => w.id === id); if (!w) throw d.fail(404, 'That workspace does not exist');
        const dir = real(w.path); core.store.setSetting('solutions.never', [...l, { path: dir, name: w.name, ids: idsOf({ path: dir, name: w.name, ids: [] }) }]);
      }
    } else if (id && b.forget === true) {
      const n = never().find(n => n.path === id), of = view().projects.find(p => p.id === id); if (!of) throw d.fail(404, 'That workspace does not exist');
      const ws = n ? idsOf(n) : [id];
      done(() => kept.forget(s => ws.includes(s.ws)));
    } else throw d.fail(400, 'Say what to change');
    changed(); return view();
  };
}
export const part: Part = { name: 'solutions', install, state: () => ({ waiting: waiting() }) };
