// The check_project tool: runs a project's own tests (or its type check, linter or build) and answers in a few lines.
// What to run is worked out in ../checks.ts. The run itself goes through the door of run_command (terminal.ts), so the
// owner is asked the same way, the command gets the same rights and limits, and Stop ends it. Nothing is installed.
import fs from 'node:fs';
import path from 'node:path';
import type { Part } from '../parts.ts';
import type { Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { forThisPc, timeUp } from './terminal.ts';
import { Workspaces, type Workspace } from '../workspace.ts';
import { isTest } from '../codemap.ts';
import { findChecks, narrow, read, report, missing, clean, unfinished, noneTried, WHATS, type Check, type Failure, type Look, type Project, type What } from '../checks.ts';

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

type Plan = { w?: Workspace; look?: Look; check?: Check; say?: string; more?: string; note?: string };

export const part: Part = {
  name: 'check-project',

  install(d) {
    const { core } = d, ws = core.workspaces, door = core.parts.terminal.door;
    /** What failed in the last run of a workspace's tests. In memory only, and gone when Atlas closes. */
    const last = new Map<string, Failure[]>();
    const plans = new WeakMap<object, Plan>();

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
      p.check = { ...check, command: forThisPc(check.command) };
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
        failed: { type: 'boolean', description: 'true: run only what failed in the last run.' },
        timeoutSeconds: { type: 'integer', description: 'Stop after this many seconds. 300 if left out (60 with "only"), 600 at most.' },
      } },
      available: () => core.parts.terminal.term.where().some((w: any) => w.allowed),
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
        const r = await door.run(args, w.id, c.command, args.timeoutSeconds ?? (args.only ? 60 : 300), ctx, c.from);
        const e = r.ended, out = clean(r.tail(READ)), ran = `Ran: ${c.command}`;
        // Only a run that came to an end says something about the code. Anything else is an error, so that it does not count as a try.
        if (e.state === 'timed-out') {
          // Some tests had ended: that is worth more than "nothing is known", and it names the one that hangs.
          const known = c.what === 'tests' ? unfinished(out, p.look!) : null;
          if (known) { last.delete(w.id); return `${ran}\n${timeUp('check', e, r.seconds)}\n${known}`; }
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
        return [p.note, report(c, res, out, e.exitCode, p.look!, w.path), e.note].filter(Boolean).join('\n');
      },
    });

    core.parts.checks = {
      project: projectOf,
      /** For run_command: the failures of a test run in this workspace, read out of what it printed. Null when it is not one, or nothing failed. */
      failures(workspaceId: string, command: string, out: string, exitCode: number): string | null {
        const look = lookAt(workspaceId), root = ws.get(workspaceId).path, res = read(clean(out), root);
        return res.found && res.failures.length ? report({ what: 'tests', command, kind: 'other', from: '' }, res, out, exitCode, look, root) : null;
      },
      /** For run_command: a run for tests of one name that matched none, which the test program calls good. */
      none(workspaceId: string, command: string, out: string): string | null { return noneTried(command, read(out, ws.get(workspaceId).path), out, lookAt(workspaceId)); },
      /** For run_command: what is known of a test run in this workspace that never came to its end. */
      unfinished: (workspaceId: string, out: string): string | null => unfinished(out, lookAt(workspaceId)),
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
