// When an answer that changed code wants to end, and the project's own tests pass: a helper that saw only the request writes tests
// (see ../blind.ts), Atlas runs them, and what fails goes back to the model with the words of the request. Such a test can be wrong
// itself, so the model weighs it against the request. The tests lie in a folder beside the program and never in the project.
//
//   - It never brings up a question: it is left out where a command would be asked about.
//   - One helper for an answer. After a repair the same tests run again, a few times.
import fs from 'node:fs';
import path from 'node:path';
import type { Part, PartDeps } from '../parts.ts';
import type { Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { aiLog } from '../log.ts';
import { clean, read } from '../checks.ts';
import { ORDER, envFor, fileFor, headOf, offerOf, taskFor, testNamed, testsIn, type Offer } from '../blind.ts';
import { asked } from './first-look.ts';

const MOST_RUNS = 4, SECONDS = 60;
type Mine = { py: boolean; tests: string; file: string; runs: number; key?: string; failing: number; passed: number; dirty: boolean; none?: boolean };

function install(d: PartDeps) {
  const { core } = d, { jobs, tools } = core, WIN = process.platform === 'win32', by = new Map<string, Mine>();
  jobs.on('touched', (job: Job) => { const m = by.get(job.helperOf ?? job.id); if (m) m.dirty = true; });
  jobs.on('finished', (job: Job) => { by.delete(job.id); });
  // The flag: without it Node looks at every folder above the file, and on Windows a command with reduced rights may not look at Atlas's own.
  const command = (py: boolean) => (py ? `${core.parts.checks.python()} ${WIN ? '$env:TESTS_BY_ATLAS' : '"$TESTS_BY_ATLAS"'}` : `node --preserve-symlinks-main ${WIN ? '$env:TESTS_BY_ATLAS' : '"$TESTS_BY_ATLAS"'}`);

  /** What the changed files offer, of one language: the one with more of them. */
  const offers = (job: Job): Offer[] => {
    const all: Offer[] = [];
    for (const f of [...new Set(job.touchedAny ?? [])].slice(0, 40)) { try { const r: any = core.workspaces.read(job.workspaceId!, f); const o = r.kind === 'text' && !r.sensitive ? offerOf(r.path, String(r.text)) : null; if (o) all.push(o); } catch { /* deleted again */ } }
    const js = all.filter(o => o.lang === 'js'), py = all.filter(o => o.lang === 'py'); return (js.length >= py.length ? js : py).slice(0, 8);
  };
  /** May they be run without a question? Where the owner lets the project's own tests run, which are written by the same model, or lets Atlas work freely. */
  const may = (job: Job, ctx: ToolCtx, py: boolean) => !ctx.remote && !core.guards.strict(ctx) && core.parts.terminal.allowed(job.workspaceId)
    && ((core.parts.checks.runs(job.workspaceId) && !tools.wouldAskFor('check_project', {}, ctx)) || core.parts.terminal.door.free(job.workspaceId, command(py), ctx) || core.guards.lifted('askRun', ctx));

  const run = async (job: Job, ctx: ToolCtx, m: Mine): Promise<{ text: string; failed: string[]; passed: number } | null> => {
    const w = core.workspaces.get(job.workspaceId!), root = fs.realpathSync.native(w.path), name = m.py ? 'tests_from_the_request.py' : 'tests-from-the-request.mjs';
    job.tool = { name: 'check_project', title: 'Try the work with tests written from your request alone', state: 'working', own: true }; jobs.emit('job', job);
    try {
      const r = await core.parts.terminal.door.run({}, w.id, command(m.py), SECONDS, ctx, '', undefined, [], { files: { [name]: m.file }, env: envFor(root, name) }), out = clean(r.tail(300_000)), res = read(out, w.path);

      m.runs++; m.dirty = false; if (!res.found) return null;
      const failed = res.failures.map((f: any) => f.name as string);
      return { passed: res.passed, failed, text: res.failures.slice(0, 6).map((f: any, i: number) => `${i + 1}. ${f.name}\n   ${f.message}\n${testNamed(m.tests, f.name, m.py).split('\n').map(l => `     ${l}`).join('\n')}`).join('\n') + (r.seen ? `\n${r.seen.slice(0, 2500)}` : '') };
    } catch { return null; } finally { job.tool = undefined; jobs.emit('job', job); }
  };

  core.parts.blind = {
    /** For CodeForge's second look: runs a small program that lies beside the project, as these tests do, and gives what it printed. */
    async beside(job: Job, ctx: ToolCtx, py: boolean, name: string, files: Record<string, string>, seconds: number): Promise<string> {
      if (!may(job, ctx, py)) return '';
      const w = core.workspaces.get(job.workspaceId!), root = fs.realpathSync.native(w.path);
      const r = await core.parts.terminal.door.run({}, w.id, command(py), seconds, ctx, '', undefined, undefined, { files, env: (dir: string, env: Record<string, string>) => ({ ...envFor(root, name)(dir, env), CALLS_BY_ATLAS: path.join(dir, 'calls.json') }) });
      return clean(r.tail(600_000));
    },
    /** The last one asked before an answer may end. Null: nothing to say. */
    async nudge(job: Job, ctx: ToolCtx): Promise<string | null> {
      if (job.helperOf || !job.workspaceId || !job.touchedAny?.length || !ctx.aside || !ctx.isOwner || job.effort?.level === 'easy') return null;
      let m = by.get(job.id);
      if (!m) {
        const list = offers(job), py = list[0]?.lang === 'py'; if (!list.length || !may(job, ctx, py)) return null;
        by.set(job.id, m = { py, tests: '', file: '', runs: 0, failing: 0, passed: 0, dirty: true });
        const start = headOf(list).text, said = job.messages!.filter(x => x.role === 'user' && !x.own).slice(-1 - (job.added ?? 0)).map(x => asked(x.content).words), before = job.messages!.filter(x => x.role === 'user' && !x.own).slice(0, -said.length).slice(-2).map(x => asked(x.content).words.slice(0, 1500));
        // What was asked earlier in the conversation still holds, and the helper is told so.
        const answer = await core.parts.helpers.tester(ORDER, taskFor((before.length ? `Earlier in the same conversation:\n${before.join('\n\n')}\n\nNow:\n` : '') + said.join('\n\nAdded later:\n'), list, start), job, ctx); if (ctx.signal.aborted) return null;
        const body = answer ? testsIn(answer, py) : null; if (!body) { m.none = true; aiLog(job.id, 'no tests from the request alone', { letters: answer.length }); return null; }
        m.tests = body; m.file = fileFor(start, body, py);
      }
      if (m.none || !m.dirty || m.runs >= MOST_RUNS || (m.runs && !may(job, ctx, m.py))) return null;
      const first = !m.runs, r = await run(job, ctx, m); if (ctx.signal.aborted) return null;
      // The tests themselves do not work (a name that is not there, a page's code that needs a browser): they say nothing.
      if (!r || (first && !r.passed)) { m.none = true; aiLog(job.id, 'the tests from the request alone say nothing', { ran: !!r, failed: r?.failed.length ?? 0 }); return null; }
      const key = r.failed.sort().join('\n'), same = key === m.key; m.key = key; m.failing = r.failed.length; m.passed = r.passed;
      aiLog(job.id, 'tests from the request alone', { passed: r.passed, failed: r.failed.length, run: m.runs });
      if (!r.failed.length || same) return null;
      return `[Atlas] Somebody who has not seen your code wrote tests from the request alone, and Atlas ran them: ${r.passed} passed, ${r.failed.length} failed. These failed:\n${r.text}\n`
        + 'Such a test can be wrong. For each one, find the sentence of the request it is about and read it word by word. If your code does something else than that sentence says, repair the code, and add a test for it to the project if it has tests. If the test asks for something the request does not say, leave your code as it is. Then write your answer again, for the person: say what you repaired, and do not mention these tests.';
    },
    /** For the person: '' where there is nothing to say. */
    stand(job: Job): string { const m = by.get(job.id); return !m || m.none || m.dirty || !m.passed || m.failing ? '' : 'it also passed tests written from your request alone'; },
    /** For solutions.ts: some of them failed to the end. */
    doubt: (job: Job): boolean => { const m = by.get(job.id); return !!m && !m.none && m.failing > 0; },
  };
}
export const part: Part = { name: 'blind', install };
