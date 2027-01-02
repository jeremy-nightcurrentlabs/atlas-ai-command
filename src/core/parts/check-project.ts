// The check_project tool: runs a project's own tests (or its type check, linter or build) and answers in a few lines.
// What to run is worked out in ../checks.ts. The run itself goes through the door of run_command (terminal.ts), so the
// owner is asked the same way, the command gets the same rights and limits, and Stop ends it. Nothing is installed.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Part } from '../parts.ts';
import { aiLog } from '../log.ts';
import type { Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { forThisPc, timeUp } from './terminal.ts';
import { WATCH_SAYS, parseWatch } from '../watching.ts';
import { Workspaces, type Workspace } from '../workspace.ts';
import { isTest } from '../codemap.ts';
import { Trail, WAY_OUT, mereTry } from '../test-trail.ts';
import type { Ran } from '../jobs.ts';
import { allOver, problems, ended, findChecks, narrow, read, report, missing, clean, unfinished, noneTried, WHATS, type Check, type Failure, type Look, type Result, type Project, type What } from '../checks.ts';

const CODE = /\.(m?[jt]sx?|cjs|py|java|cs|c|cc|cpp|go|rs|rb|php)$/i;
const READ = 600_000;             // characters of output that are read for the result; they are not kept

/** The first of these programs that is on this PC's search path. Only looks, starts nothing. */
function onPath(names: string[]): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean), ends = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  for (const n of names) for (const d of dirs) for (const e of ends) { try { if (fs.statSync(path.join(d, n + e)).isFile()) return n; } catch { /* not here */ } }
  return null;
}
let python: string | undefined;
const pythonHere = () => python ??= onPath(process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python']) ?? (process.platform === 'win32' ? 'py' : 'python3');

export { forThisPc };
/** What failed, without the lines that tell a model what to do. */
const plainly = (text: string) => text.split('\n').filter(l => !/^(?:Ran|RESULT|Repair the code)/.test(l)).join('\n');

// The retry loop: how often an answer is sent back with the tests that still fail while no fewer fail than before, and how often at most.
// In a comparison on this kind of model three tries solved half as many projects again as one, and the third try still added some.
const MOST_VAIN = 3, MOST_BACK = 8;
/** What is known of the project's tests in one answer. dirty: code changed since all of them ran. red: what failed when they last ran. */
type Tests = { dirty: boolean; ran?: boolean; red?: { n: number; key: string; text: string }; first?: string; sent: number; vain: number; best: number; moved: boolean;
  trail: Trail; ws?: string; asked?: boolean };                    // each test that failed, in which workspace, and whether the model was asked at its end about those it took away

type Plan = { w?: Workspace; look?: Look; check?: Check; say?: string; more?: string; note?: string };

export const part: Part = {
  name: 'check-project',

  install(d) {
    const { core } = d, ws = core.workspaces, door = core.parts.terminal.door;
    /** What failed in the last run of a workspace's tests. In memory only, and gone when Atlas closes. */
    const last = new Map<string, Failure[]>();
    const plans = new WeakMap<object, Plan>();
    /** By answer. What a helper changes or runs counts for the answer it works for. */
    const tests = new Map<string, Tests>();
    const of = (id: string): Tests => { const t = tests.get(id) ?? { dirty: false, sent: 0, vain: 0, best: Infinity, moved: false, trail: new Trail() }; tests.set(id, t); return t; };
    core.jobs.on('touched', (job: Job, files: string[]) => { if (files.some(f => CODE.test(f))) { const t = of(job.helperOf ?? job.id); t.dirty = true; t.moved = true; } });
    core.tools.on('job ended', (id: string) => { tests.delete(id); });
    /** What the model is told when the same tests fail again and again. Runs of a few chosen tests count too: a model that repairs runs little else. */
    const follow = (ctx: ToolCtx, w: Workspace, run: { failures: Failure[]; failed?: number; out: string; all: boolean }): string => { const id = ctx.root ?? ctx.jobId; if (!id || ctx.workspaceId !== w.id) return ''; const t = of(id); t.ws = w.id; const said = t.trail.ran(run, lookAt(w.id)); return ctx.small ? said.replace('with "watch" in check_project', 'with "failed": true in check_project') : said; };
    /** The tests that had ended in a run that did not: they are named with a mark for passed or failed, and no reason. */
    const partly = (out: string) => ({ failures: ended(out).filter(x => !x.ok).map(x => ({ name: x.name, message: '' })), out, all: false });
    /** The tests that failed in this answer and were taken away without having passed. */
    const gone = (job: Job): string[] => { try { return job.workspaceId ? tests.get(job.id)?.trail.gone(lookAt(job.workspaceId)) ?? [] : []; } catch { return []; } };
    /** For the report at the end of the answer (report.ts). */
    const note = (ctx: ToolCtx, w: Workspace, r: Pick<Ran, 'what' | 'command' | 'scope'> & { began?: number }, end: number | null, out: string, res?: Result) => {
      const id = ctx.root ?? ctx.jobId; if (!id || ctx.workspaceId !== w.id || r.command.split(/[\s"']+/).some(p => isTest(p) && mereTry(p))) return;
      const bad = end === null ? ended(out).filter(e => !e.ok).map(e => e.name) : [], tests = r.what === 'tests', state = end === null ? 'never ended' as const : end || res?.failed ? 'failed' as const : 'passed' as const;
      const faults = tests || end === null || state === 'passed' ? [] : problems(out, w.path);
      core.jobs.saw(id, { ...r, state, ...(tests && state !== 'passed' ? { stuck: tests && tried(id) || undefined } : {}),
        ...(end === null ? tests ? { passed: ended(out).filter(e => e.ok).length, failed: new Set(bad).size, names: [...new Set(bad)] } : {}
          : tests ? res?.found ? { passed: res.passed, failed: res.failed, skipped: res.skipped || undefined, names: res.failures.map(f => f.name || f.file || '').filter(Boolean) } : {}
            : faults.length ? { failed: faults.length, names: faults.map(f => `${f.file}:${f.line}`) } : {}) });
    };
    const tried = (id: string) => tests.get(id)?.trail.worst();
    /** A command as the project itself names it: many models add this to see everything. */
    const bare = (command: string) => command.trim().replace(/\s+2>&1$/, '');
    let heard: { id: string; command: string; text: string } | undefined;       // for run_command, between saw() and failures()
    /** All tests of the project ran to their end, or one of them never ended. */
    const ranAll = (ctx: ToolCtx, w: Workspace, n: number, names: string[], text: string) => {
      const id = ctx.root ?? ctx.jobId; if (!id || ctx.workspaceId !== w.id) return;
      const t = of(id), key = names.sort().join('\n');
      t.dirty = false; t.ran = true;
      if (n) { t.red = { n, key, text }; t.first ??= text; core.parts.solutions?.failed(id, w.id, plainly(text)); } else delete t.red;
    };

    /** The project's files as checks.ts looks at them: with the rules of the file tools, so never a file that usually holds passwords. */
    const lookAt = (id: string): Look => ({
      names(dir) { try { return (ws.tree(id, dir).entries as any[]).filter(e => !e.sensitive && !e.link).map(e => ({ name: e.name, dir: e.dir })); } catch { return []; } },
      text(file) {
        try {
          const w = ws.get(id), real = fs.realpathSync.native(ws.resolve(w, file));
          if (Workspaces.describe(path.basename(real), 0).sensitive || Workspaces.inGit(path.relative(fs.realpathSync.native(w.path), real))) return '';
          const f: any = ws.read(id, file); return f.kind === 'text' && !f.sensitive ? String(f.text) : '';
        } catch { return ''; }
      },
    });
    const projectOf = (id: string): Project => findChecks(lookAt(id), pythonHere());
    /** The command that runs all tests of a workspace, when it can run. */
    const whole = (id: string): string | undefined => { try { const c = projectOf(id).checks.find(c => c.what === 'tests'); return c && !c.needs ? forThisPc(c.command) : undefined; } catch { return undefined; } };

    /** What this call would run, worked out once for each call: the question shows it, and the run uses the very same. */
    function planOf(args: Record<string, any>, ctx: ToolCtx): Plan {
      const had = plans.get(args); if (had) return had;
      const p: Plan = {}; plans.set(args, p);
      try { p.w = core.parts.terminal.find(args.workspace, ctx); } catch (e) { p.say = String((e as Error).message); return p; }
      const what: What = args.what ?? 'tests';
      if (!WHATS.includes(what)) { p.say = `"what" must be one of: ${WHATS.join(', ')}.`; return p; }
      p.look = lookAt(p.w!.id);
      const project = findChecks(p.look, pythonHere()), found = project.checks.find(c => c.what === what);
      const others = project.checks.filter(c => c.what !== what).map(c => `"${c.what}"`);
      const also = others.length ? ` What it does have: set "what" to ${others.join(' or ')}.` : '';
      if (!found) {
        p.say = what === 'tests' ? `This project has no tests that Atlas can find, so nothing was run and nothing is checked yet.${also}` : `Atlas found no way to check "${what}" in this project, so nothing was run.${also}`;
        if (what === 'tests') p.more = project.hint;
        return p;
      }
      let check = found;
      const only = typeof args.only === 'string' ? args.only.trim().replace(/\\/g, '/') : '';
      if (only || args.failed === true) {
        if (what !== 'tests') { p.say = '"only" and "failed" are for tests. Leave them out for this check.'; return p; }
        const lost = last.get(p.w!.id) ?? [];
        if (!only && !lost.length) p.note = 'Atlas remembers no failed tests for this workspace (it forgets them when it is closed), so all tests were run.';
        else {
          const isFile = !!only && (() => { try { ws.resolve(p.w!, only, { mustExist: true }); return true; } catch { return false; } })();
          const made = narrow(found, only ? (isFile ? { file: only } : { name: only }) : { failed: lost }, pythonHere());
          if (typeof made === 'string') { p.say = made; return p; }
          check = made;
        }
      }
      if (check.needs) { p.say = check.needs; return p; }
      try { parseWatch(args.watch); } catch (e) { p.say = (e as Error).message; return p; }
      // What is watched is worked out inside the program, so the question shows it with the command.
      const eyes = Array.isArray(args.watch) && args.watch.length ? `${check.from ? `${check.from} ` : ''}Looks inside at: ${args.watch.map(String).join(' | ')}` : check.from;
      p.check = { ...check, from: eyes, command: forThisPc(check.command) };
      return p;
    }

    core.tools.register({
      name: 'check_project',
      title: 'Run the project\'s own tests and checks',
      group: 'Commands',
      risk: 'run',
      alwaysAsk: true,          // it runs the project's code: the same question as for a command, with the command in it
      description: 'Runs the tests of the project in a workspace and tells you in a few lines how many passed and failed, and for each failure its name, the file and line, the message and the lines of code there. '
        + 'It finds out by itself how this project is tested (package.json, node --test, vitest, jest, pytest, unittest, cargo, go, dotnet, make, or a command named in AGENTS.md), so you need not guess a command. '
        + 'Use it after you changed code, before you say that something works. Set "what" to "types", "lint" or "build" for those checks. After a failure, repair it and run again with "failed": true. '
        + 'It never installs anything. If the project has no tests, it says so and how to add a small one. The owner is shown the exact command first, as for run_command.',
      parameters: { type: 'object', properties: {
        workspace: { type: 'string', description: 'The name or id of the workspace. Leave out to use the workspace this request is about.' },
        what: { type: 'string', enum: WHATS, description: 'What to check: "tests" if left out.' },
        only: { type: 'string', description: 'Run only one test file (its path) or only the tests with this text in their name.' },
        failed: { type: 'boolean', description: 'true: run only what failed in the last run. For Node and Python it also shows the variables at the moment it failed.' },
        watch: { type: 'array', items: { type: 'string' }, description: WATCH_SAYS },
        timeoutSeconds: { type: 'integer', description: 'Stop after this many seconds. 300 if left out (60 with "only"), 600 at most.' },
      } },
      available: ctx => core.parts.terminal.usable(ctx),
      // Nothing would be run (no tests, or packages are missing): there is nothing to ask about. run() below then starts nothing.
      noAsk: (args, ctx) => !planOf(args, ctx).check,
      trustKey(args, ctx) { const p = planOf(args, ctx); return p.check ? door.key(p.w!.id, p.check.command, ctx, p.check.from) : null; },
      free(args, ctx) { const p = planOf(args, ctx); return !!p.check && door.free(p.w!.id, p.check.command, ctx, p.check.from); },
      warn: (_args, ctx) => door.warn(ctx),
      summary(args, ctx) {
        const p = planOf(args, ctx);
        return p.check ? door.summary(args, p.w!.id, p.check.command, ctx, p.check.from) : 'Look how this project is tested (nothing will be run)';
      },
      async run(args, ctx) {
        const p = planOf(args, ctx);
        if (!p.check) throw Object.assign(new Error(p.say ?? 'Nothing was run.'), p.more ? { forModel: p.more } : {});
        const c = p.check, w = p.w!;
        // A few chosen tests are looked at from the inside: with the values asked for, and with the variables where it failed.
        const watch = args.watch?.length ? parseWatch(args.watch) : c.what === 'tests' && (args.only || args.failed) ? [] : undefined;
        const r = await door.run(args, w.id, c.command, args.timeoutSeconds ?? (args.only ? 60 : 300), ctx, c.from, undefined, watch);
        const e = r.ended, out = clean(r.tail(READ)), ran = `Ran: ${c.command}`;
        const mine = { began: e.startedAt, what: c.what, command: c.command, scope: c.what !== 'tests' || c.command === whole(w.id) ? 'all' as const : args.only ? 'some' as const : 'failed before' as const };
        // Only a run that came to an end says something about the code. Anything else is an error, so that it does not count as a try.
        if (e.state === 'timed-out') {
          // Some tests had ended: that is worth more than "nothing is known", and it names the one that hangs.
          const known = c.what === 'tests' ? unfinished(out, p.look!, c.command) : null;
          let circling = ''; if (known) circling = follow(ctx, w, partly(out));
          note(ctx, w, mine, null, out);
          if (known) { last.delete(w.id); const text = `${ran}\n${timeUp('check', e, r.seconds, allOver(c.command, out, p.look!))}\n${known}`; if (!args.only && !args.failed) ranAll(ctx, w, 1, [known], text); return [text, circling, r.seen].filter(Boolean).join('\n'); }
          const end = out.trim().split('\n').slice(-12).join('\n').slice(-900);
          throw Object.assign(new Error(`The check was stopped because it took longer than ${r.seconds} seconds, so nothing is known. ${args.only ? 'What was chosen with "only" never ended: something it waits for may never happen.' : 'Run a part of it with "only", or give it more time with "timeoutSeconds" (600 at most).'}`), end ? { forModel: `${ran}\nThe last it printed:\n${end}` } : {});
        }
        if (e.state === 'stopped') throw new Error('The check was stopped before it ended.');
        if (e.exitCode === null) throw new Error(`The command could not be run.${e.note ? ` ${e.note}` : ''}`);
        const res = read(out, w.path), gone = res.found ? null : missing(out, e.exitCode);
        if (gone) throw Object.assign(new Error('The check could not run, because a program or package it needs is not installed on this PC. Nothing was installed. Tell the person what is missing.'), { forModel: `${ran}\nIt said: ${gone}` });
        const none = c.what === 'tests' ? noneTried(c.command, res, out, p.look!) : null;
        if (none) throw Object.assign(new Error('No test was run: nothing matched. Check the file or name in "only", or leave it out.'), { forModel: `${ran}\n${none}` });
        if (c.what === 'tests' && res.found && res.passed === 0 && !res.failed && !res.skipped) {
          throw Object.assign(new Error(args.only || args.failed ? 'No test was run: nothing matched. Check the file or name in "only", or leave it out.' : 'The test program ran, but it found no tests, so nothing is checked yet.'), args.only || args.failed ? {} : { forModel: findChecks(p.look!, pythonHere()).hint });
        }
        if (c.what === 'tests' && res.found && !args.only) last.set(w.id, res.failures);
        const text = report(c, res, out, e.exitCode, p.look!, w.path), circling = c.what === 'tests' && res.found ? follow(ctx, w, { failures: res.failures, failed: res.failed, out, all: c.command === whole(w.id) }) : '';
        note(ctx, w, mine, e.exitCode, out, res);
        if (c.what === 'tests' && c.command === whole(w.id)) ranAll(ctx, w, res.failed || (e.exitCode ? 1 : 0), res.failures.map(f => f.name), text);
        return [p.note, text, circling, res.failed || e.exitCode || watch?.length ? r.seen : '', e.note].filter(Boolean).join('\n');
      },
    });

    core.parts.checks = {
      python: pythonHere,
      /** Another project lies in this workspace now: what failed before says nothing about it. */
      forget(workspaceId: string) { last.delete(workspaceId); },
      /** Does this project have tests that can run? */
      runs: (workspaceId: string): boolean => !!whole(workspaceId),
      project: projectOf,
      /** For run_command: the failures of a test run in this workspace, read out of what it printed. Null when it is not one, or nothing failed. */
      failures(workspaceId: string, command: string, out: string, exitCode: number): string | null {
        const look = lookAt(workspaceId), root = ws.get(workspaceId).path, res = read(clean(out), root);
        const circling = heard?.id === workspaceId && heard.command === command ? heard.text : ''; heard = undefined;
        return res.found && res.failures.length ? [report({ what: 'tests', command, kind: 'other', from: '' }, res, out, exitCode, look, root), circling].filter(Boolean).join('\n') : null;
      },
      /** For a test run that goes on in silence: has every test it runs ended? */
      over: (workspaceId: string, command: string, out: string): boolean => allOver(command, out, lookAt(workspaceId)),
      /** For run_command: a run for tests of one name that matched none, which the test program calls good. */
      none(workspaceId: string, command: string, out: string): string | null { return noneTried(command, read(out, ws.get(workspaceId).path), out, lookAt(workspaceId)); },
      /** For run_command: what is known of a test run in this workspace that never came to its end. Which answer ran it is not said here, so each that follows tests of this workspace hears what passed and failed: without it a test that had passed there was taken for one that never did. */
      unfinished(workspaceId: string, out: string, command = '', ctx?: ToolCtx): string | null {
        const look = lookAt(workspaceId), known = unfinished(out, look, command), all = bare(command) === whole(workspaceId); if (!known && !all) return null;
        const circling = !known ? [] : [...tests.values()].filter(t => t.ws === workspaceId).map(t => t.trail.ran(partly(clean(out)), look));
        if (ctx) note(ctx, ws.get(workspaceId), { what: 'tests', command, scope: all ? 'all' : 'some' }, null, clean(out));
        return known && [known, circling.find(Boolean)].filter(Boolean).join('\n');
      },
      /** For run_command: a model often runs all tests that way. */
      saw(ctx: ToolCtx, workspaceId: string, command: string, out: string, exitCode: number, began?: number) {
        const w = ws.get(workspaceId), res = read(clean(out), w.path), all = command.trim() === whole(workspaceId); heard = undefined;
        const told = (what: What) => note(ctx, w, { began, what, command, scope: what !== 'tests' || bare(command) === whole(workspaceId) ? 'all' : 'some' }, exitCode, clean(out), res);
        if (!res.found || (!exitCode && !res.passed)) {
          // Another check of the project, or tests of a kind Atlas cannot read: how the command ended says how it went.
          let what: What | undefined; try { what = projectOf(workspaceId).checks.find(c => forThisPc(c.command) === bare(command))?.what; } catch { /* no project to be read */ }
          if (what && !(res.found && what === 'tests') && !(exitCode && missing(clean(out), exitCode))) told(what);
          return;
        }
        heard = { id: workspaceId, command, text: follow(ctx, w, { failures: res.failures, failed: res.failed, out: clean(out), all }) };
        if (!noneTried(command, res, clean(out), lookAt(workspaceId))) told('tests');
        if (!all) return;
        ranAll(ctx, w, res.failed || (exitCode ? 1 : 0), res.failures.map(f => f.name), report({ what: 'tests', command, kind: 'other', from: '' }, res, clean(out), exitCode, lookAt(workspaceId), w.path));
      },
      /** For the file tools: what an answer changed, for the list of what was tried. at: the line, where one is known. */
      tried(ctx: ToolCtx, file: string, at: number | '' = '') { const id = ctx.root ?? ctx.jobId, t = id && tests.get(id); if (t && CODE.test(file)) t.trail.changed(file, String(at)); },
      /** For the file tools, after a change: tests that failed and are gone with it. '' : none, or it was said before. */
      lost(ctx: ToolCtx, workspaceId: string): string { const id = ctx.root ?? ctx.jobId, t = id && ctx.workspaceId === workspaceId && tests.get(id); try { return t ? t.trail.lost(lookAt(workspaceId)) : ''; } catch { return ''; } },
      /** For the file tools: the tests in this file that failed when they last ran. */
      failing(ctx: ToolCtx, file: string): string[] { const id = ctx.root ?? ctx.jobId; return (id && tests.get(id)?.trail.failing(file)) || []; },
      /**
       * The retry loop, when an answer that changed code wants to end. Atlas runs all tests of the project itself, and an answer that
       * leaves some failing is sent back with them, a few times. It never brings up a question by itself: where the owner would be
       * asked first, the model is told to run them (nudge below), and only what it saw fail is held against it.
       */
      async retest(job: Job, ctx: ToolCtx): Promise<string | null> {
        const t = tests.get(job.id);
        if (!t || job.helperOf || !job.workspaceId || !core.tools.offer(ctx, ['check_project']).length) return null;
        // Asked once: it puts them back, or says why not. This comes first, because without its tests a project has nothing left to run.
        const took = t.asked ? [] : gone(job);
        if (took.length) {
          t.asked = true; aiLog(job.id, 'tests that failed were taken away, so it is sent back', { tests: took.length });
          return `[Atlas] The work is not finished: ${took.length === 1 ? 'one test failed in this answer, is' : `${took.length} tests failed in this answer, are`} no longer there, and never passed:\n${took.slice(0, 8).map(n => `- ${n.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 160)}`).join('\n')}\n${WAY_OUT}`;
        }
        if ((!t.dirty && !t.red) || !whole(job.workspaceId)) return null;
        const old = t.red, may = !core.tools.wouldAskFor('check_project', {}, ctx);
        if (t.dirty && may) {
          job.tool = { name: 'check_project', title: 'Run the project\'s own tests and checks', state: 'working', own: true }; core.jobs.emit('job', job);
          let ok = false;
          try { ok = (await core.tools.call({ id: `retest_${t.sent}`, name: 'check_project', args: {} }, ctx)).ok; } finally { job.tool = undefined; core.jobs.emit('job', job); }
          if (ctx.signal.aborted || !ok || t.dirty) return null;
        }
        const red = t.red; if (!red) return null;
        // It was shown this and changed nothing: it has said why, or it cannot do it. Asking again would not help.
        if (t.sent >= MOST_BACK || (t.sent && !t.moved)) return null;
        t.vain = red.n < t.best ? 1 : t.vain + 1; t.best = Math.min(t.best, red.n);
        if (t.vain > MOST_VAIN) return null;
        const same = t.sent && !t.dirty && old?.key === red.key; t.sent++; t.moved = false;
        aiLog(job.id, 'tests still fail, so it is sent back', { failed: red.n, time: t.sent });
        return `[Atlas] ${t.dirty ? 'Tests of this project failed when they last ran, and you changed code since. Run all of them again with check_project. If one still fails, go on as follows. This is what failed:' : `The work is not finished: ${may ? 'Atlas ran all tests of the project, and' : 'when all tests of the project last ran,'} ${red.n === 1 ? 'one failed' : `${red.n} failed`}${same ? ', the same as before, so your last change did not reach the cause' : ''}.`}\n${red.text}${core.parts.solutions?.met(job, ctx, red.text) ?? ''}\n`
          + 'Find the cause, not only the line that shows it. If it is not plain, look at the real values: check_project with "failed": true shows the variables where it failed' + (ctx.small ? '' : ', and with "watch" the values at any line') + '. Read the whole request once more, repair the code, and then write your answer. Do not make a test pass by changing what it expects, unless it contradicts the request. If a test has nothing to do with the request or with what you changed, leave it, and say plainly in your answer that it fails.';
      },
      /** For the room to think: tests of this work failed at its end, and again after a repair. */
      trouble(id: string): boolean { const t = tests.get(id); return !!t?.red && t.sent >= 2; },
      /** For solutions.ts: did all tests pass after the last change, and what had failed on the way. null: nothing is known. */
      proof(job: Job): { passed: boolean; failed?: string } | null { const t = tests.get(job.id); return !t || (!t.red && (!t.ran || t.dirty)) ? null : { passed: !t.red && !gone(job).length, failed: t.first && plainly(t.first) }; },
      /** For the person, at the end of an answer that changed code: how the tests stood when they last ran. '' : nothing is known. */
      stand(job: Job): string { const t = tests.get(job.id); return !t || job.helperOf || !job.touchedAny?.some(f => CODE.test(f)) ? '' : gone(job).length ? 'a test that failed was taken out, and has not passed since' : t.red ? 'some tests of the project still fail' : t.ran && !t.dirty && !job.ran?.some(r => r.stale && r.what === 'tests' && r.scope === 'all') ? 'all tests of the project passed after the last change' : ''; },
      /** For plan.ts, when an answer wants to end: code was changed in a project that has tests, and nothing was tried since. */
      nudge(job: Job, ctx: ToolCtx): string | null {
        if (!job.workspaceId || !job.touchedAny?.some(f => CODE.test(f)) || !core.tools.offer(ctx, ['check_project']).length) return null;
        let tests: Check | undefined;
        try { tests = projectOf(job.workspaceId).checks.find(c => c.what === 'tests'); } catch { return null; }
        if (!tests || tests.needs) return null;
        return 'You changed code in a project that has tests, and you have not run them since. Use check_project now, repair what fails, and then write your answer. If it cannot be run, say plainly in your answer that the tests were not run.';
      },
      /** For plan.ts: a project that has tests got new code, and no test for it. Whoever changes it next would break that without noticing. */
      unwritten(job: Job, ctx: ToolCtx): string | null {
        const mine = job.touchedAny?.filter(f => CODE.test(f)) ?? [];
        if (!job.workspaceId || !mine.length || mine.some(isTest) || !core.tools.offer(ctx, ['check_project']).length) return null;
        let tests: Check | undefined;
        try { tests = projectOf(job.workspaceId).checks.find(c => c.what === 'tests'); } catch { return null; }
        if (!tests || tests.needs) return null;
        return 'This project has tests, and you changed its code without adding one. Unless the person said to leave the tests alone, add tests in the style of those that are there, in a new file beside them, so that the old ones stay untouched: one for each thing you repaired or added, with the case that failed before, and with the values the request asks for, not the ones your code happens to give. Do not change what the tests that are there expect. Run all with check_project. If a new test fails, the code is wrong until the request says otherwise. Then write your answer.';
      },
    };
  },
};
