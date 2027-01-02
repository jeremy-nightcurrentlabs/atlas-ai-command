// The conductor: a large request in a workspace is built in parts. Atlas conducts, and no model has to decide that. A plan is made in one
// round; each part is built by a helper with a fresh memory; Atlas tries it before the next one begins, without a model where it can.
//
//   - What is asked of the models, and how their answers are read, is in ../conduct.ts.
//   - The checks of the wishes are written by a helper that does not see the code. Such a check can be wrong itself, and once a right page
//     was broken over one. So a check that fails is first weighed against the words of the request, and only then goes to repair.
//   - A repair that breaks something that worked, or repairs nothing, is taken back (Answers.backTo).
//   - Everything is part of one answer: its helpers, its Stop, its one end, its "Undo these changes". Where it stands is kept with the job,
//     so that it goes on at the open part after a pause or a restart.
//   - Off with the setting "conduct". It never brings up a question about a command: where one would be asked about, it does not begin.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Part as CorePart, PartDeps } from '../parts.ts';
import { LONG_ENOUGH, type HelperRole, type Job, type PlanLine } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { leaves, ownSignIn, type Brain } from '../brains/types.ts';
import { aiLog } from '../log.ts';
import { faultIn } from '../codecheck.ts';
import { skipDir } from '../codemap.ts'; import { ASKS, served as fromServer, siteOf } from '../served.ts';
import { judge, ready } from '../proof.ts';
import { Workspaces } from '../workspace.ts';
import { asked } from './first-look.ts';
import { scratch } from './plan.ts'; import { briefOf, readmeFor } from '../brief.ts';
import { TEST_ORDER, WEIGH_ORDER, PLAN_ORDER, against, buildOrder, buildTask, byHeadings, checksFrom, doneBy, factsOf, isLarge, mostOf, namesOn, onlyPage, planFrom, planTask, repairTask, roomIn, stateOf, testTask, testsSay, weighTask, type Conduct, type Source, type Ways, type WishCheck } from '../conduct.ts';
import { odd, parseProgram, type Outcome } from '../trials.ts'; import { asksTests, kindOf, lineOf, noTestRan, testRun, wishesOf } from '../wishes.ts'; import { strengthOf } from '../strength.ts'; import { aboutPage, aboutPictures } from '../small.ts';

/** For one answer. Rounds are those of all its helpers together. */
const LIMITS = { rounds: 500, ms: 4 * 3_600_000, build: 26, repair: 14, tries: 3 };
const TOOLS = ['read_file', 'write_file', 'edit_file', 'run_command', 'check_project', 'try_page', 'make_pictures'], LOOK = ['search_files', 'code_find'];
const TEXT = /\.(?:html?|css|m?[jt]sx?|cjs|cts|mts|py|java|kts?|cs|c|cc|cpp|h|hpp|go|rs|rb|php|swift|lua|sh|ps1|bat|sql|vue|svelte|json|ya?ml|toml|ini|xml|svg|md|txt|csv)$|^(?:Dockerfile|Makefile)$/i, NOT = /^(?:package-lock\.json|.*\.min\.\w+|.*\.lock)$/i;
const MOST_FILES = 200, MOST_FAULTS = 8, MOST_WEIGHED = 8, ONE = 60_000, ALL = 240_000;
class Limit extends Error {}
type Fault = { key: string; say: string; weight: number };
/** What was measured in one go. good: what was seen to work. broke: what worked in the look before. blocked: the code cannot be read, so nothing else was tried. */
type Look = { faults: Fault[]; good: Set<string>; broke: string[]; found: Map<WishCheck, Outcome>; tests?: { passed: number; failed: number }; blocked?: boolean };
const weight = (l: Look) => l.faults.reduce((n, f) => n + f.weight, 0);
const flat = (s: unknown, n: number) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

function install({ core }: PartDeps) {
  const { jobs, tools } = core, limits = { ...LIMITS };

  /** May commands run here? asks: only with a question. none: not at all, or not for a model. */
  const commands = (job: Job, ctx: ToolCtx): 'free' | 'asks' | 'none' => (!core.parts.terminal?.allowed(job.workspaceId) || !tools.offer(ctx, ['run_command']).length ? 'none' : tools.wouldAskFor('run_command', { command: 'node --version' }, ctx) ? 'asks' : 'free');
  const mayRun = (job: Job, ctx: ToolCtx, brain: Brain, words: string): boolean => {
    if (core.store.getSetting('conduct', true) === false || job.userId !== 'owner' || job.space !== 'workspace' || !job.workspaceId || !job.useTools || job.helperOf || job.flowId || job.later || job.theirTools || !ctx.isOwner || !ctx.aside) return false;
    if (brain.pool || ctx.remote || ownSignIn(brain) || leaves(brain) || core.guards.strict(ctx)) return false;
    let w; try { w = core.workspaces.get(job.workspaceId); } catch { return false; }
    const has = (n: string) => tools.offer(ctx, Array.isArray(job.useTools) ? job.useTools : undefined).some(t => t.name === n);
    return w.write && has('use_helpers') && has('write_file') && !tools.wouldAskFor('use_helpers', {}, ctx) && (commands(job, ctx) !== 'asks' || onlyPage(words));
  };

  /** The files of the project a model may read, those of this work first. */
  const sources = (id: string, first: string[] = []): Source[] => {
    const root = (() => { try { return fs.realpathSync.native(core.workspaces.get(id).path); } catch { return ''; } })(), out: Source[] = [], todo = [''];
    while (root && todo.length && out.length < MOST_FILES) {
      let entries: any[]; try { entries = core.workspaces.tree(id, todo.shift()!).entries; } catch { continue; }
      for (const e of entries) {
        if (e.sensitive || e.link) continue; if (e.dir) { if (!skipDir(e.name)) todo.push(e.path); continue; } if (!TEXT.test(e.name) || NOT.test(e.name)) continue;
        try {
          const real = fs.realpathSync.native(path.join(root, e.path)); if (Workspaces.describe(path.basename(real), 0).sensitive || Workspaces.inGit(path.relative(root, real))) continue;
          const f: any = core.workspaces.read(id, e.path); if (f.kind === 'text' && !f.sensitive && f.text.length < 400_000) out.push({ path: f.path, text: String(f.text).replace(/\r\n/g, '\n') });
        } catch { /* gone again */ }
      }
    }
    return out.sort((a, b) => Number(first.includes(b.path)) - Number(first.includes(a.path)));
  };

  /** null: this is no such work, or nothing came of it, and the answer goes its usual way. */
  async function run(job: Job, ctx: ToolCtx, brain: Brain, hear: () => boolean): Promise<{ say: string; done: boolean } | null> {
    if (job.conduct?.ended || (!job.conduct && (job.toolSteps || job.space !== 'workspace' || !job.workspaceId || !job.useTools || job.userId !== 'owner'))) return null;
    let c = job.conduct!; const small = strengthOf(brain);
    if (!c) {
      const turns = job.messages!.filter(m => m.role === 'user' && !m.own), last = turns.at(-1); if (!last || last.images?.length || last.pics?.length || last.papers?.length) return null;
      if (job.whole) return null;
      const words = asked(last.content).words, wishes = wishesOf(words); if (!isLarge(words, wishes, small) || !mayRun(job, ctx, brain, words)) return null;
      const before = turns.slice(-3, -1).map(m => asked(m.content).words.slice(0, 1500)).join('\n\n');
      c = job.conduct = { asked: words, before, wishes, design: '', start: '', checks: [], rounds: 0, ms: 0, tries: 0, kept: [], base: 0, changed: [], added: [] };
      aiLog(job.id, 'a large request is built in parts', { wishes: wishes.length, letters: words.length, model: small });
    } else if (!mayRun(job, ctx, brain, c.asked)) { c.ended = 'left'; return c.changed.length ? tell(job, c, [], false) : null; }
    try {
      return await ctx.aside!(async () => {
        const out = await conduct(job, c, ctx, brain, hear);
        // The pictures the parts asked for, all in one go, so that the models change places once (parts/project-pictures.ts).
        const seen: string = c.pictures && !ctx.signal.aborted ? await core.parts.projectPictures.finish(job, ctx.signal) : ''; jobs.keep(job);
        return out && seen ? { ...out, say: `${seen}\n\n${out.say}` } : out;
      });
    }
    catch (e) {
      if (ctx.signal.aborted) return null;      // paused or stopped: where it stood is kept
      aiLog(job.id, 'BUILDING IN PARTS ENDED WITH A FAULT', { why: String((e as Error).message).slice(0, 200) }); c.ended = 'left'; jobs.keep(job);
      return c.changed.length ? tell(job, c, [], false) : null;
    }
  }

  async function conduct(job: Job, c: Conduct, ctx: ToolCtx, brain: Brain, hear: () => boolean): Promise<{ say: string; done: boolean } | null> {
    const id = job.workspaceId!, w = core.workspaces.get(id), conf = brain.row.config, memory = Number(conf.ctx ?? conf.numCtx) || (brain.managed ? 8192 : 32_000), room = roomIn(memory), most = mostOf(strengthOf(brain));
    const pictures = (aboutPage(c.asked) || aboutPictures(c.asked)) && tools.offer(ctx, ['make_pictures']).length > 0;
    const run = commands(job, ctx) === 'free', pages = !!core.parts.pages?.room && tools.offer(ctx, ['try_page']).length > 0, trials = run && core.parts.trials?.may(ctx) === true, order = buildOrder(w.name.replace(/["\n]/g, ' ')) + (pictures ? ' When your part should show photos or other pictures, ask for them with make_pictures, all in one call, before you write the page; draw only icons and simple shapes yourself, and never invent the face of a real person.' : '');
    c.still = run ? undefined : true;
    /** Is this a wish for tests? Then only a run of them counts. Where Atlas runs all tests of the project itself, no check is asked for. */
    const forTests = (n: number) => asksTests(lineOf(c.wishes.find(x => x.n === n)!)), ownRun = () => run && !!core.parts.checks?.runs(id) && !tools.wouldAskFor('check_project', {}, ctx);
    let since = Date.now(); const keep = () => { const now = Date.now(); c.ms += now - since; since = now; jobs.keep(job); };
    const stopped = () => { if (ctx.signal.aborted) throw new Error('Stopped.'); };
    const doing = async <T>(name: string, what: () => Promise<T>): Promise<T> => { job.tool = { name, title: tools.get(name)?.title ?? name, state: 'working', own: true }; jobs.emit('job', job); try { return await what(); } finally { job.tool = undefined; jobs.emit('job', job); } };

    // ---- the models

    /** One helper. Its line on the screen goes when it has ended, unless it is the one that built a part: weighing alone would fill the list. */
    const ask = async (role: HelperRole, task: string, how: string, rounds: number, stays = false) => {
      stopped(); keep(); const left = limits.ms - c.ms, may = Math.min(rounds, limits.rounds - c.rounds); if (left < 1000 || may < 1) throw new Limit();
      const names = role === 'builder' ? [...TOOLS, ...(files.length > 60 ? LOOK : [])].filter(n => (run || (n !== 'run_command' && n !== 'check_project')) && (pictures || n !== 'make_pictures')) : [];
      const j = await core.parts.helpers.piece({ role, task, rounds: may }, how, names, job, { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(left)]) });
      c.rounds += (j.toolSteps ?? 0) + 1; if (!stays && job.helpers) job.helpers = job.helpers.filter(h => h.id !== j.id);
      if (role === 'builder') { if (j.changed?.length) jobs.touched(job, j.changed); renew(); }
      keep(); stopped(); if (c.ms >= limits.ms) throw new Limit(); return j;
    };
    const quietly = async (task: string, how: string, role: HelperRole = 'tester') => { const j = await ask(role, task, how, 1); return j.result === 'ok' ? String(j.partial) : ''; };
    let files: Source[] = [];
    const renew = () => { c.changed = core.answers.changes(job.id, id).filter(f => f.change !== 'deleted' && !f.path.endsWith('/') && !scratch(f.path, job)).map(f => f.path); files = sources(id, c.changed); };
    renew();
    /** What every answer in this workspace is told, and so every builder: the project's own notes, what its README says about how it must behave, and the sheet of facts that fits this work. */
    const about = (words: string, sheet = true): string => {
      const most = Math.floor(room * 0.12), readme = files.find(f => /^readme\.\w+$/i.test(f.path)); if (tools.wouldAsk('read_file', ctx)) return '';
      try { return [briefOf(core.workspaces, id, most, false, files.map(f => f.path)), readme && !c.changed.includes(readme.path) ? readmeFor(w.path, { request: words, most: Math.min(3000, most) }) : '', sheet ? core.parts.knowHow?.told(id, { ...ctx, small: true }, most * 2, words) ?? '' : ''].filter(Boolean).join('\n\n'); } catch { return ''; }
    };
    /** The order and the room that is left for the task. */
    const told = (words: string) => { const text = about(words); return { how: text ? `${order}\n\n${text}` : order, room: room - text.length }; };

    // ---- what Atlas tries itself

    const tests = async (): Promise<{ passed: number; failed: number; text: string } | null> => {
      if (!run || !core.parts.checks?.runs(id) || tools.wouldAskFor('check_project', {}, ctx)) return null;
      const began = Date.now(), r = await doing('check_project', () => tools.call({ id: 'conduct_tests', name: 'check_project', args: {} }, ctx)); stopped();
      const ran = job.ran?.findLast(x => x.what === 'tests' && x.scope === 'all' && x.at >= began); if (!ran) return null;
      return { passed: ran.passed ?? 0, failed: ran.state === 'passed' ? 0 : ran.failed || 1, text: r.text };
    };
    /** The pages of the project's own server, where Atlas may start it. null: there is none, and pages are files. */
    const site = () => (pages && trials && core.parts.served?.may(ctx) ? siteOf(files, c.start, c.changed) : null);
    /** A page that asks its own server for things shows nothing of use when it is opened as a file. */
    const served = () => !!c.start && !/\.html?$/i.test(c.start) && files.some(f => /\.(?:html?|m?[jt]sx?|vue|svelte)$/i.test(f.path) && ASKS.test(f.text));
    const openable = () => (!pages || served() || site() ? [] : files.filter(f => /\.html?$/i.test(f.path) && c.changed.includes(f.path)).slice(0, 4));
    const prove = async (k: WishCheck, until: number): Promise<Outcome> => {
      const what = c.wishes.find(x => x.n === k.wish)!.what, time = Math.min(ONE, until - Date.now()); if (time < 3000) return { ok: false, cannot: true, facts: 'there was no time left' };
      try {
        if (!k.page) { const o: Outcome = core.parts.trials ? await core.parts.trials.run({ program: k.program! }, ctx, { until: Date.now() + time }) : { ok: false, cannot: true, facts: 'programs cannot be tried here' }; return o.ok && forTests(k.wish) && noTestRan(o.facts) ? { ok: false, hint: true, facts: `there was not one test in that run. ${o.facts}` } : o; }
        if (fromServer(k.page)) return await core.parts.served.prove(what, k.page, ctx, Date.now() + time);
        const r = ready(what, k.page); return judge(r, (await core.parts.pages.trial(w, k.page.page, r.steps, ctx, false, time, true, r.wants.some(x => x.kind === 'looks' || x.kind === 'each'))).trial);
      } catch (e) { stopped(); const facts = flat((e as Error).message, 300); return /closed room/.test(facts) ? { ok: false, cannot: true, facts } : { ok: false, hint: true, facts }; }
    };
    /** Pages beside each other, programs and what comes from a server one after the other: two servers of the same project would get in each other's way. */
    const proveAll = (all: WishCheck[]) => doing('try_page', async () => {
      const until = Date.now() + ALL, found = new Map<WishCheck, Outcome>();
      await Promise.all([...all.filter(k => k.page && !fromServer(k.page)).map(async k => { found.set(k, await prove(k, until)); }), (async () => { for (const k of all) if (!k.page || fromServer(k.page)) { stopped(); found.set(k, await prove(k, until)); } })()]);
      stopped(); return found;
    });
    /** Does what came out go against the words of the request? Without a clear yes, the check goes and not the program. */
    const weigh = async (k: WishCheck, o: Outcome): Promise<boolean> => {
      const wish = c.wishes.find(x => x.n === k.wish)!; let yes = false;
      try { yes = against(await quietly(weighTask(wish, { ...k, facts: o.facts }), WEIGH_ORDER), wish); } catch (e) { if (!(e instanceof Limit)) throw e; return false; }
      if (yes) k.sure = true; else k.out = true; aiLog(job.id, 'a check that failed was weighed', { counts: yes }); return yes;
    };
    const say = (k: WishCheck, o: Outcome) => `"${c.wishes.find(x => x.n === k.wish)!.what}" does not work. ${doneBy(k)}. What came out: ${o.facts}`;
    /** Everything there is to try, on the files as they are now. was: what worked before, for a repair: what of that fails now is no longer weighed. */
    const look = async (was?: Look): Promise<Look> => {
      const l: Look = { faults: [], good: new Set(), broke: [], found: new Map() }, bad = (key: string, text: string, n = 1) => { l.faults.push({ key, say: text, weight: n }); if (was?.good.has(key)) l.broke.push(text); };
      for (const p of c.changed) { const f = files.find(x => x.path === p); if (!f) continue; const why = await faultIn(p, f.text); if (why) bad(`code ${p}`, `${p} cannot be read as code: ${why}`, 1000); else l.good.add(`code ${p}`); }
      stopped(); if (l.faults.length) { l.blocked = true; return l; }
      const broken = new Set<string>();
      for (const p of openable()) {
        try {
          const { trial: t } = await doing('try_page', () => core.parts.pages.trial(w, p.path, [], ctx, false, ONE, 'whole')) as { trial: any }, f = t.faults.find((x: any) => !x.text.startsWith('console.'));
          const why = t.dead || (t.stuck !== undefined ? 'it stopped answering while it was opening' : f ? flat(f.text, 300) : t.missing.length ? `it did not get ${t.missing.slice(0, 3).join(', ')}` : '');
          if (why) { broken.add(p.path); bad(`page ${p.path}`, `${p.path} has a fault as soon as it is opened: ${why}`, 100); } else l.good.add(`page ${p.path}`);
        } catch { stopped(); /* no page can be opened here after all */ }
      }
      const from = site();
      if (from) {
        // An earlier part may have made the page as a file, and a later one the server for it.
        for (const k of c.checks) if (k.page) k.page = core.parts.served.of(k.page, ctx, [from.start]) ?? k.page;
        for (const p of from.pages) {
          const o = await doing('try_page', () => core.parts.served.look(p.path, from.start, ctx, Date.now() + ONE)); stopped(); if (o.unknown) continue;
          if (o.why) { broken.add(p.path); bad(`page ${p.path}`, `The page ${p.path} of the server (${from.start})${p.file ? `, which is ${p.file},` : ''} has a fault as soon as it is opened: ${flat(o.why, 500)}`, 100); } else l.good.add(`page ${p.path}`);
        }
      }
      const t = await tests();
      if (t) { l.tests = { passed: t.passed, failed: t.failed }; if (t.failed > c.base) bad('tests', `Tests of the project fail${c.base ? ` (${c.base} failed before this work began)` : ''}:\n${t.text.slice(0, 3000)}`, t.failed - c.base); else l.good.add('tests'); if (was?.tests && t.passed < was.tests.passed) l.broke.push(`${was.tests.passed} tests of the project passed before, and now ${t.passed}`); }
      const due = c.checks.filter(k => !k.out && !(k.page && broken.has(k.page.page))); l.found = due.length ? await proveAll(due) : l.found; let weighed = 0;
      for (const k of due) {
        const o = l.found.get(k)!, key = `check ${c.checks.indexOf(k)}`; if (o.hint || o.cannot) { l.found.delete(k); continue; } if (o.ok) {
          const strange = odd(o.facts, c.asked); if (strange) bad(`odd ${key}`, `Atlas did this: ${doneBy(k)}. ${strange}.`);
          l.good.add(key); continue;
        }
        if (!k.sure && !was?.good.has(key) && (weighed++ >= MOST_WEIGHED || !await weigh(k, o))) { l.found.delete(k); continue; }
        bad(key, say(k, o));
      }
      return l;
    };
    /** These are the results that count: they are written to the checks and to the list the person sees. */
    const adopt = (l: Look) => {
      for (const k of c.checks) { const o = l.found.get(k); k.ok = o?.ok; k.facts = o ? flat(o.facts, 600) : undefined; }
      c.tests = l.tests; const rev = core.parts.plan?.rev(job); job.plan ??= [];
      for (const x of c.wishes) {
        if (c.background?.includes(x.n)) continue;
        let line = job.plan.find(p => p.what.toLowerCase() === lineOf(x).toLowerCase()); if (!line) job.plan.push(line = { what: lineOf(x), done: false, own: true } as PlanLine);
        const all = c.checks.filter(k => k.wish === x.n && k.ok !== undefined), no = all.find(k => !k.ok), k = no ?? all[0]; if (!(forTests(x.n) && l.tests) && !no && !all.length && line.by !== 'atlas' && !line.failed) continue;
        if (forTests(x.n) && l.tests && l.tests.passed + l.tests.failed > 0) {
          const state = stateOf(c, x), says = testsSay(l.tests); line.done = state === 'good'; for (const k of ['by', 'failed', 'seen', 'rev', 'check'] as const) delete line[k];
          if (line.done) Object.assign(line, { by: 'atlas', seen: says, rev }); else if (state === 'bad') line.failed = says;
          continue;
        }
        line.done = !!all.length && !no; delete line.by; delete line.failed; delete line.seen; delete line.rev;
        if (k) line.check = (k.page ?? { page: '', steps: [], expect: [], program: k.program }) as PlanLine['check']; if (no) line.failed = no.facts; else if (k) Object.assign(line, { by: 'atlas', seen: k.facts, rev });
      }
      core.parts.plan?.told(job); keep();
    };

    // ---- the steps

    const makePlan = async () => {
      if (!job.plan) c.listed = true; job.plan ??= c.wishes.map(x => ({ what: lineOf(x), done: false, own: true }) as PlanLine); core.parts.plan?.told(job);
      c.base = (await tests())?.failed ?? 0;
      let plan = null; try { const said = await quietly(planTask(c, files, room, most), `${PLAN_ORDER}\n\n${about(c.asked, false)}`.trim(), 'looker'); plan = planFrom(said, c.wishes, most); aiLog(job.id, 'the plan for the parts', { letters: said.length, readable: !!plan }); } catch (e) { if (!(e instanceof Limit)) throw e; }
      c.design = plan?.design ?? ''; c.start = plan?.start ?? ''; job.parts = plan?.parts ?? byHeadings(c.wishes, most); c.background = plan?.background;
      for (const l of job.plan) if (c.wishes.some(w => c.background?.includes(w.n) && lineOf(w).toLowerCase() === l.what.toLowerCase())) l.skip = 'it tells what this is about'; core.parts.plan?.told(job); keep();
    };
    /** What the person added goes to the part that is next. A question is answered at the end. */
    const added = () => {
      const said = [...job.remarks ?? []]; if (!said.length || !hear()) return;
      for (const text of said) {
        const of = kindOf(text) === 'talk' ? [] : wishesOf(text); if (!of.length) continue;      // a word of thanks is no work
        const mine = of.map(x => ({ ...x, n: 0 })); for (const x of mine) { x.n = c.wishes.length + 1; c.wishes.push(x); if (!job.plan?.some(l => l.what.toLowerCase() === lineOf(x).toLowerCase())) job.plan?.push({ what: lineOf(x), done: false, own: true }); }
        let at = job.parts!.findIndex(p => p.state === 'open'); if (at < 0) at = job.parts!.push({ title: flat(text, 60), wishes: [], files: [], state: 'open' }) - 1;
        job.parts![at].wishes.push(...mine.map(x => x.n)); c.added.push({ text, part: at });
      }
      core.parts.plan?.told(job); keep();
    };
    const build = async (at: number, cut: boolean) => {
      const p = job.parts![at], at0 = core.answers.mark(job.id, id), first = () => [...p.files, ...c.changed]; let again = cut ? 'Somebody began this part and was cut off, so some of it may be there already. Go on from what is there.' : '';
      const { how, room: left } = told(p.wishes.map(n => c.wishes.find(x => x.n === n)!.what).join('\n') + `\n${c.asked.slice(0, 600)}`);
      for (let n = 0; n < 2; n++) {
        const j = await ask('builder', buildTask(c, job.parts!, at, { files, first: first(), room: left }, again), how, limits.build, true);
        // Nothing was written, and it did not say why in words of its own: one more try with a fresh memory. A part others did already needs none.
        if (core.answers.acted(job.id, id, at0) || (c.changed.length && j.result === 'ok')) return;
        again = 'Somebody tried this part before you and changed no file at all. Begin with write_file now.';
      }
    };
    /** The checks of a part, by a helper that sees the wishes and not the code. Those that cannot be carried out are asked for once more. */
    const writeChecks = async (at: number, part = job.parts![at], before: string[] = []) => {
      const ways: Ways = { program: trials, pages: [] }; part = { ...part, wishes: part.wishes.filter(n => !forTests(n) || (trials && !ownRun())) }; if (!part.wishes.length) return;
      for (const p of openable()) { let says = ''; try { says = (await core.parts.pages.trial(w, p.path, [], ctx, false, ONE, 'glance')).trial.seen[0]?.text ?? ''; } catch { stopped(); } ways.pages.push({ path: p.path, names: namesOn(p.text), says }); }
      const from = site(); if (from) { for (const p of from.pages) { const o = await doing('try_page', () => core.parts.served.look(p.path, from.start, ctx, Date.now() + ONE)); stopped(); if (!o.unknown) ways.pages.push({ path: p.path, names: o.names.length || !p.file ? o.names : namesOn(files.find(f => f.path === p.file)!.text), says: o.says }); } if (ways.pages.length) ways.start = from.start; }
      if (!ways.program && !ways.pages.length) return;
      let wrong = before;
      for (let n = 0; n < 2; n++) {
        const made = checksFrom(await quietly(testTask(c, part, ways, wrong, !n && wrong.length > 0), TEST_ORDER), part, at, ways).filter(k => !forTests(k.wish) || !!(k.program = testRun(k.program) ?? undefined)), good: WishCheck[] = []; wrong = [];
        for (const k of made) { try { if (k.program) parseProgram(k.program); else ready(c.wishes.find(x => x.n === k.wish)!.what, k.page!); good.push(k); } catch (e) { wrong.push(`${k.wish}. ${doneBy(k)}: ${flat((e as Error).message, 300)}`); } }
        const found = good.length ? await proveAll(good) : new Map<WishCheck, Outcome>();
        for (const k of good) { const o = found.get(k)!; if (o.hint) wrong.push(`${k.wish}. ${doneBy(k)}: ${flat(o.facts, 300)}`); else if (!o.cannot) c.checks.push(k); }
        aiLog(job.id, 'checks for a part', { part: at + 1, usable: good.length, notUsable: wrong.length }); if (!wrong.length) return;
      }
    };
    /** Wishes no check has said anything about, when everything is built: a check that needed a later part may hold by now, and the others get one more. */
    const goOver = async () => {
      const spoke = (n: number) => stateOf(c, c.wishes.find(x => x.n === n)!) !== 'open', silent = () => c.wishes.map(w => w.n).filter(n => !spoke(n) && !c.background?.includes(n));
      const old = c.checks.filter(k => k.out && !spoke(k.wish)), found = old.length ? await proveAll(old) : new Map<WishCheck, Outcome>();
      for (const k of old) { const o = found.get(k)!; k.facts = flat(o.facts, 600); if (o.ok) { k.out = undefined; k.ok = true; } }
      const rest = silent().slice(0, 12); if (!rest.length) return;
      await writeChecks(job.parts!.length - 1, { title: '', wishes: rest, files: [], state: 'done' }, old.filter(k => k.out && rest.includes(k.wish)).map(k => `${k.wish}. ${doneBy(k)}: ${flat(k.facts, 300)}`));
    };
    /** Repairs what fails, as long as fewer things fail each time. What made it worse is taken back. */
    const settle = async (begin: Look, tries: number, first: string[]): Promise<Look> => {
      let best = begin, undone = '', vain = 0; const now = () => best.faults.filter(f => !c.kept.includes(f.key));
      while (now().length && c.tries < tries) {
        c.tries++; const mark = core.answers.mark(job.id, id), all = now().sort((a, b) => b.weight - a.weight).slice(0, MOST_FAULTS).map(f => f.say), named = files.filter(f => all.some(s => s.includes(f.path))).map(f => f.path);
        const back = () => { const { undone: l } = core.answers.backTo(job.id, id, mark); if (l.length) { jobs.touched(job, l); for (const f of l) jobs.outdate(job.id, f); } renew(); adopt(best); seen = undefined; };
        let after: Look;
        try {
          const { how, room: left } = told(all.join('\n').slice(0, 2000));
          await ask('builder', repairTask(c, all, { files, first: [...named, ...first, ...c.changed], room: left }, undone), how, limits.repair);
          if (!core.answers.acted(job.id, id, mark)) break;
          after = await look(best);
        } catch (e) { if (e instanceof Limit) back(); throw e; }      // nobody tried what is there now
        const less = weight(after) < weight(best); aiLog(job.id, 'a repair', { before: best.faults.length, now: after.faults.length, broke: after.broke.length });
        if (less && !after.broke.length) { best = after; undone = ''; adopt(best); continue; }
        back(); if (!less && !after.broke.length && ++vain > 1) break;      // what it broke, or what came out after it, is new to the next one, who may find another way
        undone = !after.broke.length ? `An earlier repair did not help and was taken back. After it, this came out:\n${after.faults.slice(0, 3).map(f => flat(f.say, 400)).join('\n')}\nSo the cause is another one, or there is a second one.` : `An earlier repair was taken back, because it broke what had worked. Find another way that keeps that working: ${after.broke.map(b => flat(b, 300)).slice(0, 3).join('; ')}`;
      }
      return best;
    };

    let seen: Look | undefined, idle = 0;      // seen: what was measured on the files as they are now
    try {
      if (!job.parts) await makePlan();
      for (;;) {
        added(); const parts = job.parts!, at = parts.findIndex(p => p.state === 'open' || p.state === 'working'); if (at < 0) break;
        const p = parts[at], cut = p.state === 'working'; p.state = 'working'; keep(); aiLog(job.id, 'a part begins', { part: at + 1, of: parts.length, wishes: p.wishes.length });
        if (!c.built) { await build(at, cut); c.built = true; keep(); }
        if (!c.changed.length && ++idle >= 2) break;      // two parts, and not one file: this model does not get anywhere this way
        if (!c.tested) { await writeChecks(at); c.tested = true; keep(); }
        const l = await look(); adopt(l); seen = l; const end = await settle(l, limits.tries, p.files); if (seen) seen = end;
        p.state = end.faults.some(f => !c.kept.includes(f.key)) ? 'faults' : 'done'; c.kept = end.faults.filter(f => f.weight < 100).map(f => f.key); c.built = c.tested = undefined; c.tries = 0; keep();
      }
    } catch (e) { if (!(e instanceof Limit)) throw e; c.ended = 'limit'; aiLog(job.id, 'the limit for building in parts was reached', { rounds: c.rounds, ms: c.ms }); }
    if (!c.changed.length) { c.ended = 'nothing'; job.parts = undefined; job.helpers = undefined; if (c.listed) { job.plan = undefined; core.parts.plan?.told(job); } aiLog(job.id, 'building in parts led to nothing, so the answer goes its usual way'); keep(); return null; }
    if (!c.ended && !c.again) { try { const n = c.checks.filter(k => !k.out).length; await goOver(); c.again = true; if (c.checks.filter(k => !k.out).length > n) seen = undefined; } catch (e) { if (!(e instanceof Limit)) throw e; } }
    let last = seen ?? await look(); adopt(last);
    if (last.faults.length && !c.ended) { c.tries = 0; c.kept = []; seen = last; try { last = await settle(last, 1, []); } catch (e) { if (!(e instanceof Limit)) throw e; } if (!seen) { last = await look(); adopt(last); } }
    for (const [i, p] of job.parts!.entries()) if (p.state === 'done' || p.state === 'faults') p.state = c.checks.some(k => k.part === i && k.ok === false) || (last.blocked && last.faults.some(f => p.files.some(x => f.key.endsWith(` ${x}`)))) ? 'faults' : 'done';
    c.ended ??= 'done'; const known = c.wishes.filter(x => stateOf(c, x) !== 'open').length;
    if (known * 3 >= c.wishes.length - (c.background?.length ?? 0) || c.ended === 'limit') { c.tried = true; job.changed = []; }
    if (c.ended === 'limit') (job.notes ??= []).push(LONG_ENOUGH);
    aiLog(job.id, 'all parts had their turn', { parts: job.parts!.length, rounds: c.rounds, ms: c.ms, works: c.checks.filter(k => k.ok).length, fails: last.faults.length }); keep();
    return tell(job, c, last.faults.filter(f => !f.key.startsWith('check ')).map(f => f.say), !!c.tried);
  }
  const tell = (job: Job, c: Conduct, other: string[], done: boolean) => ({ done, say: `${factsOf(c, job.parts ?? [], other)}\n\n${done ? 'Write the answer for the person now, from these facts: what there is, how it is started, and plainly what does not work, what is missing and what nobody tried.'
    : 'Go on from here: do what is not built, try the work once the way the person would, repair what is wrong, and then write your answer.'}` });

  core.parts.conduct = { run, limits,
    /** Atlas built and tried this in parts, and no code was changed since, so the list is not gone over once more. No checker comes either: nothing counts as changed (job.changed). */
    settled: (job: Job): boolean => !!job.conduct?.tried && !job.changed?.length };
}
export const part: CorePart = { name: 'conduct', install };
