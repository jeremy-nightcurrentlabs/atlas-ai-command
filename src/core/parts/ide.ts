// What the Workspace screen offers a person who works on code: open a file by a few letters of its name, find where a name is
// made and used, run the project's tests, and look at what an answer changed, file by file.
//   - Every path goes through the workspace's own resolve. Of a private file at most the name is told, never its text.
//   - Tests run through the check_project tool: the same question with the exact command in it, the same rights and limits.
//   - The last test result of a workspace is kept in memory only.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Part } from '../parts.ts';
import type { RunInfo } from '../terminal.ts';
import { ONE_ENDED, clean, missing, problems, read, type Failure } from '../checks.ts';
import { viewOf } from '../codemap.ts';
import { Workspaces } from '../workspace.ts';
import { mapsOf } from './code-map.ts';

const W = '/api/ide/([0-9a-f]{12})';
const READ = 600_000, TAIL = 4000;          // letters of output that are read for the result, and that are shown
const MOST_FILES = 20_000, MOST_FAILED = 100, MOST_PASSED = 500, MOST_USES = 300, NAME = /^[\p{L}_$][\p{L}\p{N}_$]{0,199}$/u;

type Line = { n: number; text: string; here?: boolean };
type Failed = Failure & { code?: Line[] };
/** asking: the question is on the screen. broken: the tests could not run or never ended. refused: no yes was given. */
export type TestRun = { id: string; state: 'asking' | 'running' | 'passed' | 'failed' | 'broken' | 'refused' | 'stopped'; startedAt: number; endedAt?: number; command?: string; part?: string;
  passed?: number; failed?: number; skipped?: number; failures: Failed[]; good: string[]; say?: string; output?: string };
type Run = TestRun & { asked: boolean; stop: AbortController; term?: RunInfo };

export const part: Part = {
  name: 'ide',

  install(d) {
    const { core } = d, ws = core.workspaces;
    /** The text of a file, when it may be shown at all. */
    const text = (id: string, file: string): string | null => {
      try {
        const w = ws.get(id), real = fs.realpathSync.native(ws.resolve(w, file, { mustExist: true })), rel = path.relative(fs.realpathSync.native(w.path), real);
        if (Workspaces.describe(path.basename(real), 0).sensitive || Workspaces.inGit(rel)) return null;
        const f: any = ws.read(id, file); return f.kind === 'text' && !f.sensitive ? String(f.text) : null;
      } catch { return null; }
    };
    const pathOf = (id: string, url: URL, what = 'path') => {
      const p = url.searchParams.get(what); if (!p) throw d.fail(400, 'Choose a file');
      const w = ws.get(id); return path.relative(w.path, ws.resolve(w, p, { mustExist: true })).replace(/\\/g, '/');
    };
    const answerOf = (v: unknown) => { if (typeof v !== 'string' || !/^[\w-]{1,64}$/.test(v)) throw d.fail(400, 'Choose an answer'); return v; };

    // ---------- the project's tests

    const last = new Map<string, Run>(), mine = new AsyncLocalStorage<{ ws: string; run: Run }>();
    const view = ({ asked, stop, term, ...r }: Run): TestRun => r;
    const tell = (id: string, r: Run) => d.send('tests', { workspaceId: id, id: r.id, state: r.state });
    // Everything a run of ours brings about carries its mark, so that a command of a model beside it is never taken for it.
    core.tools.on('ask', () => { const m = mine.getStore(); if (m) { m.run.asked = true; m.run.state = 'asking'; tell(m.ws, m.run); } });
    core.parts.terminal.term.on('start', (r: RunInfo) => { const m = mine.getStore(); if (m) { m.run.term = r; m.run.command = r.command; m.run.state = 'running'; tell(m.ws, m.run); } });

    /** How the tests of a workspace can be run, or why not, in words for a person. */
    const ready = (id: string): { can: boolean; command?: string; why?: string; need?: 'changes' | 'commands' | 'tools' | 'tests' | 'packages' } => {
      const w = ws.get(id);
      if (!w.write) return { can: false, need: 'changes', why: 'Atlas may only read here. Tests are programs, and they can only run where changes are allowed.' };
      const c = core.parts.checks.project(id).checks.find((x: { what: string }) => x.what === 'tests');
      if (!c) return { can: false, need: 'tests', why: 'Atlas found no tests in this project. Tests are small programs that check whether the code still does what it should.' };
      if (c.needs) return { can: false, need: 'packages', why: `The packages this project needs are not installed yet, so its tests cannot run. They are usually installed with "${/run "([^"]+)"/.exec(c.needs)?.[1] ?? 'npm install'}".` };
      if (!core.parts.terminal.allowed(id)) return { can: false, need: 'commands', why: 'Running tests starts a program in this folder, and commands are not allowed here yet.' };
      if (!core.tools.offer({ userId: 'owner', isOwner: true, space: 'workspace', workspaceId: id, signal: new AbortController().signal }, ['check_project']).length) return { can: false, need: 'tools', why: 'Running tests is switched off on the Tools screen.' };
      return { can: true, command: c.command };
    };

    const codeAt = (id: string, f: Failure): Line[] | undefined => {
      const all = f.file && f.line ? text(id, f.file)?.split('\n') : undefined; if (!all || f.line! > all.length) return;
      const from = Math.max(1, f.line! - 2);
      return all.slice(from - 1, f.line! + 2).map((t, i) => ({ n: from + i, text: t.replace(/\r$/, '').slice(0, 240), ...(from + i === f.line ? { here: true } : {}) }));
    };

    const finish = (id: string, r: Run, out: { ok: boolean; text: string }) => {
      const said = out.text.split('\n')[0].replace(/^That did not work: /, '').slice(0, 400);
      r.endedAt = Date.now();
      if (r.stop.signal.aborted) { r.state = 'stopped'; return; }
      if (!r.term) { r.state = r.asked && !/^That did not work/.test(out.text) ? 'refused' : 'broken'; r.say = r.state === 'refused' ? 'The tests did not run, because there was no yes to the question.' : said; return; }
      const term = core.parts.terminal.term, root = ws.get(id).path; let raw = '', exit: number | null = null;
      try { raw = clean(term.tail(r.term.id, READ)); const t = term.list().find((x: RunInfo) => x.id === r.term!.id); exit = t?.exitCode ?? null; if (t?.state === 'stopped') { r.state = 'stopped'; return; } } catch { /* it is no longer known: what the tool said is shown */ }
      const res = read(raw, root), list = res.failures.length || exit === 0 ? res.failures : problems(raw, root);
      // A test that waits for something can hang for ever: exitCode is null then, and what had ended is still told.
      r.good = [...new Set([...raw.matchAll(new RegExp(ONE_ENDED.source, 'gm'))].filter(m => (m[1] ? /[✔✓]/.test(m[1]) : m[3] ? m[3] === 'ok' : m[6] === 'PASSED')).map(m => (m[2] ?? m[4] ?? m[5]).trim()))].slice(0, MOST_PASSED);
      // A test file that could not be loaded only says that it failed. Why, and where, stands above it in what was printed.
      const why = list.some(f => /^'?test failed'?$/.test(f.message)) ? /^(\/|[A-Za-z]:\\)(.+):(\d+)\n[\s\S]{0,600}?^(\w*Error\b.*)$/m.exec(raw) : null;
      if (why) { const at = path.relative(root, why[1] + why[2]).replace(/\\/g, '/'), mine = !at.startsWith('..') && !path.isAbsolute(at) && !at.includes('node_modules/'); for (const f of list) if (/^'?test failed'?$/.test(f.message)) { f.message = why[4]; if (mine) { f.file = at; f.line = Number(why[3]); } } }
      r.failures = list.slice(0, MOST_FAILED).map(f => ({ ...f, message: f.message.slice(0, 2000), code: codeAt(id, f) }));
      if (res.found) { r.passed = res.passed; r.failed = res.failed; r.skipped = res.skipped; }
      r.output = raw.trim().slice(-TAIL) || undefined;
      if (exit === 0 && !res.failed && out.ok) { r.state = 'passed'; return; }
      if (exit !== null && (res.failed || list.length)) { r.state = 'failed'; return; }
      r.state = 'broken';
      const gone = exit === null ? null : missing(raw, exit);
      r.say = exit === null ? 'The tests did not come to an end, so Atlas stopped them. Something they wait for may never happen.' : gone ? `Something the tests need is not installed on this PC. It said: ${gone}` : out.ok ? 'The test program ended with a problem, and Atlas could not read which test failed. What it printed is below.' : said;
    };

    // ---------- the names in the code

    const mapOf = async (id: string) => { const m = mapsOf(core); if (!m) throw d.fail(503, 'The code map is not there yet'); return m.get(ws.get(id)); };
    const lineOf = (id: string) => { const had = new Map<string, string[]>(); return (f: string, n: number) => { if (!had.has(f)) had.set(f, text(id, f)?.split('\n') ?? []); return (had.get(f)![n - 1] ?? '').trim().slice(0, 200); }; };

    Object.assign(d.routes, {
      // Names only: a private file is on the list with a mark, as in the file column.
      [`GET ${W}/files`]: (_q: unknown, _r: unknown, _u: URL, m: RegExpMatchArray) => {
        const { files, complete } = ws.findFiles(m[1], '**');
        return { files: files.slice(0, MOST_FILES).map(f => ({ path: f.path, ...(f.sensitive ? { private: true } : {}) })), complete: complete && files.length <= MOST_FILES };
      },
      [`GET ${W}/outline`]: async (_q: unknown, _r: unknown, url: URL, m: RegExpMatchArray) => {
        const file = pathOf(m[1], url), f = (await mapOf(m[1])).files[file];
        return { path: file, known: !!f, names: f ? [...f.defs].sort((a, b) => a.l - b.l).map(x => ({ name: x.n, kind: x.k, line: x.l, ...(x.in ? { in: x.in } : {}) })) : [] };
      },
      // Where a name is made and used. With the file and line it was pressed at, things with the same name are told apart.
      [`GET ${W}/name`]: async (_q: unknown, _r: unknown, url: URL, m: RegExpMatchArray) => {
        const name = url.searchParams.get('name') ?? '', line = Number(url.searchParams.get('line') ?? 0);
        if (!NAME.test(name) || !Number.isInteger(line) || line < 0) throw d.fail(400, 'Choose one name in the code');
        const map = await mapOf(m[1]), v = viewOf(map), file = url.searchParams.get('path') ? pathOf(m[1], url) : '', say = lineOf(m[1]);
        const all = v.byName.get(name) ?? [], at = all.filter(h => h.f === file && h.d.l === line), hits = at.length ? at : file && map.files[file] && line ? v.who(file, line, name).hits : all;
        const uses = new Map<string, { path: string; line: number; in?: string; maybe?: boolean }>();
        for (const h of hits.slice(0, 20)) for (const u of v.usesOf(h)) { const k = `${u.f}:${u.l}`; if (!uses.has(k)) uses.set(k, { path: u.f, line: u.l, ...(u.inside ? { in: u.inside.in ? `${u.inside.in}.${u.inside.n}` : u.inside.n } : {}), ...(u.maybe ? { maybe: true } : {}) }); }
        const list = [...uses.values()].sort((a, b) => Number(b.path === file) - Number(a.path === file) || a.path.localeCompare(b.path) || a.line - b.line);
        return { name, made: hits.slice(0, 20).map(h => ({ path: h.f, line: h.d.l, kind: h.d.k, ...(h.d.in ? { in: h.d.in } : {}), text: say(h.f, h.d.l) })), uses: list.slice(0, MOST_USES).map(u => ({ ...u, text: say(u.path, u.line) })), more: Math.max(0, list.length - MOST_USES) };
      },

      [`GET ${W}/tests`]: (_q: unknown, _r: unknown, _u: URL, m: RegExpMatchArray) => { const r = last.get(m[1]); return { ...ready(m[1]), last: r ? view(r) : null }; },
      // { only? } a test file or words from a test's name, { failed: true } what failed last time. The answer comes at once; the result is told with "tests".
      [`POST ${W}/tests`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
        d.pin(req); const b = await d.readJson(req), id = m[1], before = last.get(id), can = ready(id);
        if (b.only !== undefined && (typeof b.only !== 'string' || !b.only.trim() || b.only.length > 300)) throw d.fail(400, 'Choose a test');
        if (!can.can) throw d.fail(409, can.why!);
        if (before && !before.endedAt) throw d.fail(409, 'The tests are already running.');
        const args = b.only ? { only: b.only } : b.failed === true ? { failed: true } : {};
        const run: Run = { id: crypto.randomBytes(6).toString('hex'), state: 'running', startedAt: Date.now(), command: can.command, ...(b.only ? { part: b.only } : b.failed === true ? { part: 'failed' } : {}), failures: [], good: [], asked: false, stop: new AbortController() };
        last.set(id, run);
        void mine.run({ ws: id, run }, () => core.tools.call({ id: `tests_${run.id}`, name: 'check_project', args }, { userId: 'owner', isOwner: true, space: 'workspace', workspaceId: id, signal: run.stop.signal }))
          .then(out => finish(id, run, out)).catch(e => { run.state = 'broken'; run.say = (e as Error).message; run.endedAt = Date.now(); }).finally(() => { tell(id, run); d.changed(); });
        return view(run);
      },
      [`POST ${W}/tests/stop`]: (_q: unknown, _r: unknown, _u: URL, m: RegExpMatchArray) => { last.get(m[1])?.stop.abort(); return { ok: true }; },

      // What one answer changed, file by file.
      [`GET ${W}/review`]: (_q: unknown, _r: unknown, url: URL, m: RegExpMatchArray) => { const w = ws.get(m[1]), answer = answerOf(url.searchParams.get('answer')); return { answer, write: w.write, files: core.answers.review(answer, w.id) }; },
      [`GET ${W}/review/file`]: (_q: unknown, _r: unknown, url: URL, m: RegExpMatchArray) => core.answers.oneText(answerOf(url.searchParams.get('answer')), ws.get(m[1]).id, url.searchParams.get('path') ?? ''),
      // { answer, path, again? } again: the person takes the putting back back.
      [`POST ${W}/review/back`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
        d.pin(req); const b = await d.readJson(req), answer = answerOf(b.answer), w = ws.get(m[1]);
        if (typeof b.path !== 'string') throw d.fail(400, 'Choose a file');
        ws.resolve(w, b.path);
        const r = b.again === true ? core.answers.bringBack(answer, w.id, b.path) : core.answers.putBack(answer, w.id, b.path);
        if (r.done) core.parts.solutions?.forget(answer);
        return { ...r, files: core.answers.review(answer, w.id) };
      },
    });
    ws.onSaved = (had => () => { had?.(); const ids = new Set(ws.list().map(w => w.id)); for (const [id, r] of last) if (!ids.has(id)) { r.stop.abort(); last.delete(id); } })(ws.onSaved);
  },
};
