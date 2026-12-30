// Real coding tasks, under CodeForge Benchmarks: the same coding tasks, done by one model on this PC in up to four ways: as it is, with code repair (CodeForge Runtime),
// with an adapter, and with both. The tasks and their hidden checks are in ../bench/tasks, the sums in ../bench/stats.ts.
//
//   - Everything but the thing compared is the same: the model file, its memory and settings, the tools, the time and the words it may
//     use, the task, and the seed. The settings are kept when a run starts, so changing them in between makes no difference.
//   - The model sees a task and the tests that lie in the project. The hidden checks are laid beside the project after its work has
//     ended, run with reduced rights, and are taken away again. What they found is only counted.
//   - It only measures. A run keeps numbers: no answer, no code and no request. Nothing learns from it (see BENCH_SPACE in ../jobs.ts).
//   - The owner's own work comes first. As soon as anything else needs a model here, the task at hand is dropped and done again later.
//   - Off until the owner turns it on, and only started by the owner. It never turns on another part of CodeForge.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STRENGTHS } from '../adapters.ts';
import { APP_VERSION } from '../app.ts';
import { GRADER, graderFor, gradeOf } from '../bench/grade.ts';
import { SETUPS, compare, scoreOf, type Attempt, type Setup } from '../bench/stats.ts';
import { CATEGORIES, SUITE, TASKS, taskOf } from '../bench/tasks/index.ts';
import type { Task } from '../bench/types.ts';
import { makeBrain } from '../brains/adapters.ts';
import type { Brain } from '../brains/types.ts';
import { BENCH_SPACE, type Job } from '../jobs.ts';
import { log } from '../log.ts';
import { writeFileAtomic } from '../paths.ts';
import type { Part, PartDeps } from '../parts.ts';
import type { ToolCtx } from '../tools/types.ts';

export const SIZES = { quick: { tasks: 6, rounds: 1 }, standard: { tasks: 24, rounds: 1 }, thorough: { tasks: 24, rounds: 3 } } as const;
export type Size = keyof typeof SIZES;
/** For one attempt: minutes of work, and tokens the model may write in all, thinking included. */
export const LIMITS = { minutes: 10, tokens: 40_000 };
/** The only tools a model gets here: nothing that reaches the internet, another folder, or what was solved before. */
const TOOLS = ['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'make_folder', 'delete_file', 'show_changes', 'code_find', 'code_outline', 'check_project', 'keep_plan', 'calculate'];
const NEEDED = ['list_files', 'read_file', 'write_file', 'edit_file', 'check_project'];
/** The folder has one id for all runs, and so has a model with settings of its own: both are on no list. */
const WS = 'be7cbe7cbe7c', GUEST = 'benchmark';
const ORDER = 'You are Atlas, an assistant running on the owner\'s own computer. You have tools. Use a tool when it does the job better than words; do not describe what a tool would do, use it. '
  + 'You are working in the workspace "Benchmark", a folder on this computer whose files you may read and change without asking. When you are asked to make, build, write or change something, do it in the files with the file tools. Do not paste whole files into your answer. '
  + 'Run the tests of the project with check_project, repair what fails and run them again. You cannot run other commands and cannot reach the internet. Nobody is there to answer a question, so decide yourself. When you have finished, say in one or two sentences what you did.';
const RUN_ID = /^[0-9a-f]{12}$/;

type Lora = { id: string; version?: unknown; sha256?: string; mark?: string; strength?: number; model?: unknown; name?: string };
/** What is kept of a run. Numbers, and the settings it was made with. */
type Run = { v: 1; id: string; at: number; ended?: number; state: 'running' | 'stopped' | 'finished'; why?: string; suite: number; app: string; codeforge: string; brainId: string; brainName: string;
  size: Size; setups: Setup[]; second: boolean; tasks: string[]; rounds: number; seed: number; limits: typeof LIMITS; plain: Record<string, any>; trained?: Record<string, any>; lora?: Lora; files: Record<string, string>; attempts: Attempt[] };
type Step = { task: Task; round: number; setup: Setup };
type Now = { run: Run; step?: Step; waiting?: string; since: number; ac: AbortController; ended: Promise<void>; work?: Work };
/** The attempt that is under way. first: the files as they were when the model first said it had finished. */
type Work = { jobId: string; first?: Map<string, Buffer>; runtime: Attempt['runtime'] };
/** Tests give shorter times. */
export const pace = { pollMs: 200, restMs: 60_000 };

/** Every file of the folder. Links are not followed, and what test programs leave behind is left out. */
function filesIn(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>(), todo = ['']; let room = 20_000_000;
  while (todo.length) {
    const dir = todo.pop()!;
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') todo.push(rel); }
      else if (e.isFile() && out.size < 2000) { const b = fs.readFileSync(path.join(root, rel)); if ((room -= b.length) < 0) return out; out.set(rel, b); }
    }
  }
  return out;
}
const sameFiles = (a: Map<string, Buffer>, b: Map<string, Buffer>) => a.size === b.size && [...a].every(([f, t]) => b.get(f)?.equals(t));
/** What an engine is started with, without what Atlas notes beside it. */
const settings = ({ tuned: _t, ...c }: Record<string, any>) => c;
const same = (a: Record<string, any>, b: Record<string, any>) => { const flat = (c: Record<string, any>) => JSON.stringify(Object.entries(settings(c)).filter(([, v]) => v !== undefined && v !== '').sort(([x], [y]) => (x < y ? -1 : 1))); return flat(a) === flat(b); };
const printOf = (file: unknown): string => { if (typeof file !== 'string' || !file) return ''; try { const s = fs.statSync(file); return `${s.size} ${Math.round(s.mtimeMs)}`; } catch { return 'gone'; } };
/** All tasks in the order they are done. Setups with the same weights come together, so that the model is loaded as seldom as possible, and who goes first changes all the time. */
export function planFor(tasks: string[], setups: Setup[], rounds: number): { task: string; round: number; setup: Setup }[] {
  const out: { task: string; round: number; setup: Setup }[] = [], groups = ([['stock', 'runtime'], ['adapter', 'both']] as Setup[][]).map(g => g.filter(s => setups.includes(s))).filter(g => g.length);
  for (let round = 0; round < rounds; round++) for (const g of round % 2 ? [...groups].reverse() : groups) tasks.forEach((task, i) => { for (const setup of (i + round) % 2 ? [...g].reverse() : g) out.push({ task, round, setup }); });
  return out;
}
const cpuNow = () => { let idle = 0, all = 0; for (const c of os.cpus()) { const t = c.times; idle += t.idle; all += t.user + t.nice + t.sys + t.irq + t.idle; } return { idle, all }; };

function install(d: PartDeps) {
  const { core, routes, readJson, pin, fail, changed, send } = d, { jobs, governor, brains, tools, workspaces: ws } = core;
  const dir = path.join(core.paths.root, 'benchmarks'), folder = path.join(path.dirname(core.paths.root), `${path.basename(core.paths.root)} benchmark`), WIN = process.platform === 'win32';
  let now: Now | null = null, closing = false;
  const on = (s: string): boolean => core.parts.codeforge?.on(s) === true;
  const clearAway = () => { try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* still in use: the next start does it */ } fs.rmSync(path.join(core.paths.root, 'workspace-kept', WS), { recursive: true, force: true }); };

  // ---------- what is kept

  const file = (id: string) => path.join(dir, `${id}.json`);
  const save = (r: Run) => { fs.mkdirSync(dir, { recursive: true }); writeFileAtomic(file(r.id), JSON.stringify(r)); };
  const read = (id: string): Run | null => { if (now?.run.id === id) return now.run; try { const r = JSON.parse(fs.readFileSync(file(id), 'utf8')); return r?.v === 1 && r.id === id && Array.isArray(r.attempts) ? r : null; } catch { return null; } };
  const all = (): Run[] => { let l: string[] = []; try { l = fs.readdirSync(dir); } catch { /* none yet */ } return l.filter(f => RUN_ID.test(f.slice(0, -5))).map(f => read(f.slice(0, -5))).filter(r => !!r).sort((a, b) => b.at - a.at); };
  clearAway();
  for (const r of all()) if (r.state === 'running') { r.state = 'stopped'; r.why = 'Atlas was closed. What was measured is kept, and you can go on from there.'; save(r); }

  // ---------- one attempt

  const ctxOf = (signal: AbortSignal): ToolCtx => ({ userId: 'owner', isOwner: true, space: BENCH_SPACE, signal, workspaceId: WS });
  const lay = (files: Iterable<[string, string | Buffer]>) => {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    for (const f of fs.readdirSync(folder)) fs.rmSync(path.join(folder, f), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    for (const [f, t] of files) { const to = path.join(folder, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, t); }
  };
  const fresh = async () => { await core.parts.codeMap?.forget(WS); core.parts.checks?.forget(WS); core.answers.drop(WS); };
  /** Runs the hidden checks on what lies in the folder. The model has ended by now, and nothing of this is told to it. */
  const grade = async (task: Task, signal: AbortSignal) => {
    const mark = `r${crypto.randomBytes(12).toString('hex')}`, root = fs.realpathSync.native(folder);
    const r = await core.parts.terminal.door.run({}, WS, `node --preserve-symlinks-main ${WIN ? '$env:TESTS_BY_ATLAS' : '"$TESTS_BY_ATLAS"'}`, 90, ctxOf(signal), '', undefined, undefined,
      { files: { [GRADER]: graderFor(task, mark) }, env: (at: string, env: Record<string, string>) => ({ ...env, PROJECT_FOLDER: root, TESTS_BY_ATLAS: path.join(at, GRADER) }) });
    if (signal.aborted || r.ended.state === 'stopped') throw new Error('Stopped.');
    if (r.ended.exitCode === null && r.ended.state !== 'timed-out') throw new Error('The hidden checks could not be started.');
    const g = gradeOf(task, mark, r.tail(200_000)); return { ...g, good: g.whole && g.passed === g.of };
  };

  const mine = (j: Job) => j.space === BENCH_SPACE;
  const local = (id: string) => { const b = brains.get(id); return !b || b.managed || b.usesLocalGpu; };
  /** Does anybody else need this PC's models, or did the owner pause Atlas? In plain words, or ''. */
  const needed = (): string => {
    if (!governor.isOpen()) return 'Atlas is paused';
    for (const j of jobs.live.values()) if (!mine(j) && !j.result && local(j.awayId ?? j.brainId)) return 'your own work comes first';
    // Quick tests that Atlas makes of a model by itself wait for this, and not the other way round.
    return governor.snapshot().queue.some(q => q.priority >= 0 && !(jobs.live.has(q.id) && mine(jobs.live.get(q.id)!)) && local(q.brainId)) ? 'your own work comes first' : '';
  };
  /** The second look costs time and changes no file, so it cannot solve a task. It is part of the runtime and stays as it was at the start. */
  const usesSecond = (l: Setup[]) => l.some(s => s === 'runtime' || s === 'both') && on('second');
  const partOff = (r: Run): string => {
    if (!on('benchmarks')) return 'CodeForge Benchmarks was turned off.';
    if (r.setups.some(s => s === 'runtime' || s === 'both') && !on('runtime')) return 'Code repair was turned off.';
    if (r.trained && !on('adapters')) return 'CodeForge Adapters was turned off.';
    return usesSecond(r.setups) === r.second ? '' : 'The second look was turned on or off.';
  };
  const pause = (ms: number, signal: AbortSignal) => new Promise<void>(res => { if (signal.aborted) { res(); return; } const end = () => { clearTimeout(t); signal.removeEventListener('abort', end); res(); }, t = setTimeout(end, ms); signal.addEventListener('abort', end); });

  /** The model with the settings of this setup. The owner's own entry is used while it has just these, so that their chats find it loaded. */
  const brainFor = async (r: Run, setup: Setup): Promise<string> => {
    const want = setup === 'adapter' || setup === 'both' ? r.trained! : r.plain, own = brains.get(r.brainId); if (!own) throw new Error('That brain does not exist');
    if (same(own.row.config, want)) return r.brainId;
    if (!brains.guest || !same(brains.guest.row.config, want)) { if (brains.guest) await governor.unload(GUEST, 'the benchmark ended'); brains.guest = makeBrain({ id: GUEST, name: r.brainName, kind: own.row.kind, config: want }); }
    return GUEST;
  };

  /** null: it was dropped, because the PC was needed or the run was stopped. */
  const attempt = async (n: Now, s: Step): Promise<Attempt | null> => {
    const r = n.run, { signal } = n.ac, brainId = await brainFor(r, s.setup);
    await fresh(); lay(Object.entries(s.task.files)); if (signal.aborted) return null;
    const seed = crypto.createHash('sha256').update(`${r.seed} ${s.task.id} ${s.round}`).digest().readUInt32BE() >>> 1;
    const work: Work = n.work = { jobId: '', runtime: 'none' }; let began = 0, dropped = false, asked = '', end: Attempt['end'] = 'done', cardMb: number | undefined, ramMb = 0; const cpu = cpuNow();
    const job = jobs.submitText({ brainId, space: BENCH_SPACE, priority: 0, workspaceId: WS, tools: TOOLS, here: true, seed, codeforge: s.setup === 'runtime' || s.setup === 'both', messages: [{ role: 'system', own: true, content: ORDER }, { role: 'user', content: s.task.ask }] });
    work.jobId = job.id;
    const family = () => [...jobs.live.values()].filter(j => j.helperOf === job.id), words = new Map<string, { i: number; o: number }>();
    const count = () => { for (const j of [job, ...family()]) words.set(j.id, { i: j.tokensIn + (j.segIn ?? 0), o: j.tokensOut + (j.segOut ?? 0) }); let i = 0, o = 0; for (const w of words.values()) { i += w.i; o += w.o; } return { i, o }; };
    const helped = (j: Job) => { if (j.helperOf === job.id) words.set(j.id, { i: j.tokensIn, o: j.tokensOut }); };
    // Nobody is there to say yes, and with a yes the setups would not be alike any more.
    const question = (id: string) => { const a = tools.approvals().find(x => x.id === id); if (a && (a.jobId === job.id || a.root === job.id)) { asked = a.title; tools.answer(id, false); void jobs.stopJob(job.id); } };
    const look = () => {
      if (job.result || dropped) return;
      if (job.state === 'running') began ||= Date.now();
      const g = governor.lastReading; if (g?.exact && !g.builtIn && g.kind !== 'system') cardMb = Math.max(cardMb ?? 0, g.usedMb); ramMb = Math.max(ramMb, Math.round((os.totalmem() - os.freemem()) / 1048576));
      if (signal.aborted || needed() || partOff(r)) { dropped = true; void jobs.stopJob(job.id); return; }
      if (end !== 'done') return;
      if (began && Date.now() - began > r.limits.minutes * 60_000) end = 'time'; else if (count().o > r.limits.tokens) end = 'words';
      if (end !== 'done') void jobs.stopJob(job.id);
    };
    const running = (j: Job) => { if (j === job && j.state === 'running') began ||= Date.now(); };
    jobs.on('job', running); jobs.on('finished', helped); tools.on('ask', question); const t = setInterval(look, pace.pollMs); signal.addEventListener('abort', look);
    try {
      await new Promise<void>(res => { const done = (j: Job) => { if (j.id !== job.id) return; jobs.off('finished', done); res(); }; if (job.result) res(); else jobs.on('finished', done); });
      while (family().length) await new Promise(res => setTimeout(res, 20));
    } finally { clearInterval(t); jobs.off('job', running); jobs.off('finished', helped); tools.off('ask', question); signal.removeEventListener('abort', look); n.work = undefined; }
    const ms = began ? job.finishedAt! - began : 0, used = count(), after = cpuNow();
    if (dropped || signal.aborted || closing) return null;
    if (asked) throw new Error(`Atlas would have had to ask you first ("${asked}"). Look at that tool on the Tools screen, then go on.`);
    if (job.result === 'stopped' && end === 'done') throw new Error('A task was stopped with its Stop button.');
    // It never got as far as working: that says nothing about the model.
    if (job.result === 'failed' && !job.toolSteps && !used.o) throw new Error(`The model could not start: ${job.detail}`);
    if (job.result === 'failed') end = 'error';
    const last = filesIn(folder), first = work.first ?? last, g = await grade(s.task, signal); let good = g.good;
    if (work.first && !sameFiles(first, last)) { lay(first); good = (await grade(s.task, signal)).good; }
    return { task: s.task.id, category: s.task.category, round: s.round, setup: s.setup, solved: g.good && end === 'done', first: good && (!!work.first || end === 'done'), end, passed: g.passed, of: g.of, tokensIn: used.i, tokensOut: used.o, ms, steps: job.toolSteps,
      ...(cardMb === undefined ? {} : { cardMb }), ramMb, cpu: Math.round(100 * (1 - (after.idle - cpu.idle) / Math.max(1, after.all - cpu.all))),
      runtime: work.runtime, ...(job.advice ? { advice: true } : {}) };
  };

  // ---------- a run

  const news = () => { send('benchmark', now ? { id: now.run.id, done: now.run.attempts.length } : {}); changed(); };
  /** Waits until nobody else needs the PC. After it was needed, until it has been quiet for a while. */
  const quiet = async (n: Now, rest: boolean) => {
    let since = rest ? Date.now() : 0;
    while (!n.ac.signal.aborted && !partOff(n.run)) {
      const why = needed() || (governor.snapshot().loaded.some(l => l.state !== 'idle') ? 'another model is at work' : '');
      if (why) since = Date.now(); else if (Date.now() - since >= pace.restMs) break;
      const say = why || 'your own work comes first'; if (n.waiting !== say) { n.waiting = say; news(); }
      await pause(pace.pollMs, n.ac.signal);
    }
    if (n.waiting) { n.waiting = undefined; news(); }
  };
  /** Would every tool work here without a question, and are the rights of a command reduced? Throws in words for the owner. */
  const ready = () => {
    const ctx = ctxOf(new AbortController().signal), t = TASKS[0], rights = core.parts.terminal.rights(WS, ctx);
    if (rights !== 'reduced') throw fail(409, 'A benchmark runs code that a model wrote, so it needs reduced rights for commands. They are turned off or not possible on this PC. Look at "Reduced rights for commands" on the Safety screen.');
    lay(Object.entries(t.files));
    const no = NEEDED.filter(name => tools.wouldAskFor(name, ['check_project', 'list_files'].includes(name) ? {} : { path: 'package.json', content: 'x', find: 'x', replace: 'y' }, ctx)).map(name => tools.get(name)?.title ?? name);
    if (no.length) throw fail(409, `A benchmark needs these tools, and they are turned off or would ask you each time: ${no.join(', ')}. Change that on the Tools screen.`);
  };
  const nodeHere = () => new Promise<boolean>(res => execFile('node', ['--version'], { windowsHide: true, timeout: 10_000 }, (e, out) => res(!e && Number(/^v(\d+)/.exec(String(out))?.[1] ?? 0) >= 20)));
  const leave = async () => {
    const g = brains.guest; if (g) { await governor.unload(GUEST, 'the benchmark ended').catch(() => { /* it is not loaded */ }); brains.guest = null; core.store.run('DELETE FROM measured WHERE brain_id = ?', GUEST); }
    await fresh().catch(() => { /* the core is closing */ }); ws.guest = null; core.guards.bench = null; clearAway(); if (!closing) core.parts.terminal.term.where();      // puts back what reduced rights changed about the folder
  };
  const enter = () => { fs.mkdirSync(folder, { recursive: true, mode: 0o700 }); ws.guest = { id: WS, name: 'Benchmark', path: fs.realpathSync.native(folder), write: true, free: true, addedAt: Date.now() }; core.guards.bench = WS; };

  const go = async (n: Now) => {
    const r = n.run, has = new Set(r.attempts.map(a => `${a.task} ${a.round} ${a.setup}`)); let rest = false;
    try {
      for (const p of planFor(r.tasks, r.setups, r.rounds)) {
        if (has.has(`${p.task} ${p.round} ${p.setup}`)) continue;
        for (let a: Attempt | null = null; !a;) {
          await quiet(n, rest); const off = partOff(r); if (off) throw new Error(off); if (n.ac.signal.aborted) return;
          n.step = { ...p, task: taskOf(p.task)! }; news();
          a = await attempt(n, n.step); if (n.ac.signal.aborted) return;
          if (a) { r.attempts.push(a); save(r); rest = false; news(); } else rest = true;
        }
      }
      r.state = 'finished'; r.ended = Date.now();
    } catch (e) { if (!n.ac.signal.aborted) r.why = (e as Error).message; } finally {
      if (r.state === 'running') r.state = 'stopped';
      if (closing) r.why = 'Atlas was closed. What was measured is kept, and you can go on from there.';
      try { save(r); } catch (e) { log('benchmark', `the numbers could not be saved: ${(e as Error).message}`); }
      await leave().catch(e => log('benchmark', `could not tidy up: ${(e as Error).message}`));
      log('benchmark', `run ${r.state}`, { done: r.attempts.length, of: r.tasks.length * r.rounds * r.setups.length }); now = null; if (!closing) news();
    }
  };
  let starting = false;
  /** Everything that can be told before the first task is told at once, in words. */
  const begin = async (r: Run) => {
    if (now || starting) throw fail(409, 'A benchmark is running already. One at a time.');
    starting = true;
    try {
      const off = partOff(r); if (off) throw fail(409, off);
      if (core.parts.academy?.busy() || core.parts.benchmarks?.busy()) throw fail(409, 'The Training Academy is at work. Wait for it to finish or stop it first.');
      if (!(await nodeHere())) throw fail(409, 'The tasks are written for Node.js, version 20 or newer, and Atlas did not find it on this PC. Install it from nodejs.org, start Atlas again, and try once more.');
      try { enter(); ready(); } catch (e) { await leave(); throw (e as any).status ? e : fail(409, `The folder for the tasks could not be made ready: ${(e as Error).message}`); }
      r.state = 'running'; delete r.why; save(r);
      const n: Now = now = { run: r, since: Date.now(), ac: new AbortController(), ended: Promise.resolve() }; n.ended = go(n);
    } finally { starting = false; }
    news();
  };

  // ---------- for the screen, and for the adapters

  /** Models this can measure: they write, and Atlas runs them on this PC itself. */
  const fits = (b: Brain | undefined): b is Brain => !!b && b.managed && b.caps.text && !b.pool && !!b.chat;
  const adaptersOf = (id: string): Lora[] => { try { return on('adapters') ? core.parts.adapters?.forBenchmark(id) ?? [] : []; } catch { return []; } };
  const result = (r: Run) => {
    const others = r.setups.filter(s => s !== 'stock') as Exclude<Setup, 'stock'>[], done = r.state === 'finished';
    const setups = Object.fromEntries(r.setups.map(s => [s, scoreOf(r.attempts, s, r.rounds)]).filter(([, s]) => s));
    const against = Object.fromEntries(others.map(s => { const c = compare(r.attempts, s, r.rounds, others.length); return [s, { ...c, verdict: done ? c.verdict : null }]; }));
    return { setups, against };
  };
  const brief = (r: Run) => ({ id: r.id, at: r.at, ended: r.ended ?? null, state: r.state, why: r.why ?? '', brainId: r.brainId, brainName: r.brainName, size: r.size, setups: r.setups, tasks: r.tasks.length, rounds: r.rounds, done: r.attempts.length, of: r.tasks.length * r.rounds * r.setups.length, lora: r.lora ? { id: r.lora.id, name: r.lora.name ?? r.lora.id, version: r.lora.version, strength: r.lora.strength } : null, old: r.suite !== SUITE });
  const full = (r: Run) => { const { setups, against } = result(r); return { ...brief(r), limits: r.limits, second: r.second, results: setups, against }; };
  /** Measured, or not said at all: the average of one attempt with this model so far. */
  const seconds = (l: Run[], id: string) => { const a = l.filter(r => r.brainId === id).flatMap(r => r.attempts); return a.length ? Math.round(a.reduce((n, x) => n + x.ms, 0) / a.length / 1000) : null; };
  const view = () => {
    const l = all();
    return { categories: CATEGORIES, sizes: SIZES, limits: LIMITS, runtime: on('runtime'), adaptersOn: on('adapters'), strengths: STRENGTHS, runs: l.map(brief),
      brains: brains.list().filter(fits).map(b => ({ id: b.row.id, name: b.row.name, seconds: seconds(l, b.row.id), adapters: adaptersOf(b.row.id).map(a => ({ id: a.id, name: a.name ?? a.id, version: a.version })) })),
      now: now && { id: now.run.id, waiting: now.waiting ?? '', category: now.step?.task.category ?? '', setup: now.step?.setup ?? null, round: (now.step?.round ?? 0) + 1 } };
  };

  const start = async (x: any): Promise<Run> => {
    const b = brains.get(String(x?.brainId ?? '')); if (!fits(b)) throw fail(400, 'That brain does not exist');
    if (!Object.hasOwn(SIZES, String(x?.size ?? 'quick'))) throw fail(400, 'That value is not allowed');
    const size = (x.size ?? 'quick') as Size, asked = Array.isArray(x.setups) ? x.setups : [], setups = SETUPS.filter(s => s === 'stock' || asked.includes(s));
    if (setups.length < 2 || asked.some((s: unknown) => !SETUPS.includes(s as Setup))) throw fail(400, 'That value is not allowed');
    if (setups.some(s => s === 'runtime' || s === 'both') && !on('runtime')) throw fail(409, 'Code repair is off. Turn it on first.');
    const own = structuredClone(settings(b.row.config)); let plain: Record<string, any> = { ...own, loraPath: undefined, lora: undefined }, trained: Record<string, any> | undefined, lora: Lora | undefined;
    if (core.parts.adapters?.configWith) plain = settings(core.parts.adapters.configWith(own, null));
    if (setups.some(s => s === 'adapter' || s === 'both')) {
      if (!on('adapters')) throw fail(409, 'CodeForge Adapters is off. Turn it on first.');
      const a = adaptersOf(b.row.id).find(v => v.id === x.adapter), strength = x.strength ?? 1; if (!a) throw fail(400, 'That adapter does not exist');
      if (!STRENGTHS.includes(strength)) throw fail(400, 'That value is not allowed');
      const made = core.parts.adapters.configWith(own, a.id, strength); if (!made?.loraPath) throw fail(409, 'That adapter does not exist');
      trained = settings(made); lora = { ...made.lora, name: a.name };
    }
    const tasks = TASKS.slice(0, SIZES[size].tasks).map(t => t.id), files: Record<string, string> = {}; for (const f of [plain.modelPath, trained?.loraPath]) if (typeof f === 'string' && f) files[f] = printOf(f);
    const r: Run = { v: 1, id: crypto.randomBytes(6).toString('hex'), at: Date.now(), state: 'running', suite: SUITE, app: APP_VERSION, codeforge: core.parts.codeforge?.version ?? '', brainId: b.row.id, brainName: b.row.name, size, setups, second: usesSecond(setups), tasks, rounds: SIZES[size].rounds, seed: crypto.randomInt(1, 2 ** 31 - 1), limits: { ...LIMITS }, plain, trained, lora, files, attempts: [] };
    await begin(r); return r;
  };
  const resume = async (id: string) => {
    const r = read(id); if (!r) throw fail(404, 'That run is not there any more'); if (r.state === 'finished') throw fail(409, 'This run has finished.');
    // Half of it with one thing and half with another would compare nothing.
    const no = r.suite !== SUITE || r.app !== APP_VERSION || r.codeforge !== (core.parts.codeforge?.version ?? '') ? 'Atlas or CodeForge was updated' : Object.entries(r.files).some(([f, p]) => printOf(f) !== p) ? 'The file of the model or of the adapter was changed' : !fits(brains.get(r.brainId)) ? 'The model was removed' : '';
    if (no) throw fail(409, `${no}, so the rest would not be comparable. What was measured stays here. Start a new run.`);
    await begin(r);
  };
  const stop = async () => { const n = now; if (!n) return; n.ac.abort(); await n.ended; };

  routes['GET /api/real-tasks'] = view;
  routes['POST /api/real-tasks'] = async req => { pin(req); await start(await readJson(req)); return view(); };
  // Stopping is always possible, PIN or not.
  routes['POST /api/real-tasks/stop'] = async () => { await stop(); return view(); };
  const one = (m: RegExpMatchArray) => { const r = read(m[1]); if (!r) throw fail(404, 'That run is not there any more'); return r; };
  routes['POST /api/real-tasks/([0-9a-f]{12})/resume'] = async (req, _res, _url, m) => { pin(req); await resume(m[1]); return view(); };
  routes['GET /api/real-tasks/([0-9a-f]{12})'] = (_req, _res, _url, m) => full(one(m));
  routes['DELETE /api/real-tasks/([0-9a-f]{12})'] = (req, _res, _url, m) => { pin(req); const r = one(m); if (now?.run.id === r.id) throw fail(409, 'Stop this run first.'); fs.rmSync(file(r.id), { force: true }); news(); return view(); };

  core.parts.realTasks = {
    busy: () => !!now || starting,
    start, stop, resume, view,
    /** When an answer first says it has finished, before Atlas or CodeForge sends anything back: how it did at the first attempt. Null, so that others are asked next. */
    firstEnd(job: Job): null { const w = now?.work; if (w && job.id === w.jobId && !w.first) { try { w.first = filesIn(folder); } catch { /* then the end counts */ } } return null; },
    /** What CodeForge Runtime did in the attempt that is under way. */
    forged(job: Job, f: { mine: boolean; say: string | null }) { const w = now?.work; if (w && job.id === w.jobId) w.runtime = !f.mine ? 'declined' : f.say ? 'repaired' : 'tried'; },
    /** What was measured with one adapter, the newest first. It only informs: what lets an adapter be turned on is the test in parts/benchmarks.ts. */
    scoresFor(id: string) {
      return all().filter(r => r.lora?.id === id).map(r => { const { setups, against } = result(r); const { name: _n, ...lora } = r.lora!;
        return { runId: r.id, at: r.at, brainName: r.brainName, finished: r.state === 'finished', tasks: r.tasks.length, rounds: r.rounds, lora, setups, against }; });
    },
    async close() { closing = true; const n = now; if (!n) return; n.ac.abort(); await Promise.race([n.ended, new Promise(res => setTimeout(res, 3000).unref())]); if (now) { now.run.state = 'stopped'; now.run.why = 'Atlas was closed. What was measured is kept, and you can go on from there.'; save(now.run); clearAway(); } },
  };
  closers.set(core, core.parts.realTasks.close);
}
/** One for each running core. (The real program has one; the tests may have two at once.) */
const closers = new Map<PartDeps['core'], () => Promise<void>>();
export const part: Part = { name: 'real-tasks', install, async stop() { for (const [c, close] of [...closers]) if (c.jobs.closing) { closers.delete(c); await close(); } } };
