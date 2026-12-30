// CodeForge: another way to repair code that fails the project's tests. It lies beside this in ../codeforge, exactly as it was handed
// over, and only decides what to ask the model next and which of its versions to keep. Everything else is done here: choosing the
// files, asking the model, running the tests, and writing the result, which can be undone like any other change.
//
//   - Off until the owner turns it on beside the model. Then it takes the place of the retry loop in check-project.ts, never both.
//   - It has one turn in an answer: when the answer wants to end with failing tests, or earlier when the same tests failed 3 times in a row.
//   - It works only where the tests may run without a question, and with a model that runs on this PC.
//   - Every version is tried in the project's own folder, as the retry loop does it, because tests need what else lies there.
//     Whatever happens, the files are put back as the model left them, unless all tests passed.
//   - A file that somebody else changes meanwhile is left alone, and the repair ends.
//   - The second look has a switch of its own. When all tests pass, the model solves the request once more, and what differs is shown to
//     the person. Nothing of it is written until the person presses "Use this version": CodeForge itself calls it advice, not proof.
//   - While a version is tried, Atlas keeps a note of how the files were. Should the PC go off in between, they are put back at the next start.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
// The only place that loads it. A newer version is put in with tools/codeforge.ts, and nothing else has to change.
import { VERSION, repairFromRequest, repairInAtlas } from '../codeforge/workflow/index.mjs';
import type { Check, Host, Result, Units } from '../codeforge/embedded/v2/index.mjs';
import { offerOf } from '../blind.ts';
import { fair, reaches, runner, seenIn, shownCall, shownValue, targetsOf, type Call, type Seen } from '../second-look.ts';
import { runsOnInternet } from '../brains/types.ts';
import { isTest } from '../codemap.ts';
import type { Result as Tested } from '../checks.ts';
import type { ChatMessage } from '../brains/types.ts';
import type { Job } from '../jobs.ts';
import { aiLog } from '../log.ts';
import type { Part, PartDeps } from '../parts.ts';
import { answerRoom, weightAll } from '../toolbox.ts';
import type { ToolCtx } from '../tools/types.ts';
import { asked } from './first-look.ts';

/** What one run of all tests gave. text: what the model is told when no single test can be named. seen: the variables where something was thrown. */
export type Trial = { res: Tested | null; ok: boolean; text: string; seen: string; places: string[] };
/** all: runs every test and only looks. prove: the same through check_project, so that it counts as the last run of this answer. */
export type Bench = { all: (signal: AbortSignal) => Promise<Trial>; prove: () => Promise<boolean>; failed: string[];
  /** The model is still at work and was stuck: what does not succeed is not told to the person, because the work goes on. */
  early?: boolean };
/** mine false: it could not take this work, so the usual loop does. */
export type Forged = { mine: boolean; say: string | null };

/** What the owner turns on one by one, on the CodeForge tab. All are off at first, and Atlas works without any of them. second: the second look, a part of the runtime. */
export const SWITCHES = ['runtime', 'second', 'adapters', 'benchmarks'] as const;
export type Switch = typeof SWITCHES[number];

/** The way of working together that this file was written for. A version of CodeForge that works in another way declines, and Atlas's own loop does the work. */
const SPEAKS = 1;
/** Another version for the person to look at. before: how each file must still be when it is used. calls: where the two gave something else. */
type Advice = { ws: string; files: { path: string; before: string; after: string; crlf: boolean }[]; calls: { call: string; now: string; then: string }[]; open: number; used?: boolean };
const TYPES = /\.(?:[cm]?[jt]s|[jt]sx|py|html|css)$/i;
const TRIES = 3, PROBES = 2, MOST_MS = 25 * 60_000, MOST_FILES = 24, MOST_ADVICE = 30, CALL_SECONDS = 30;
const ALL_RAN = 'every test of the project runs';
const flat = (s: string) => s.replaceAll('\r\n', '\n');

/** The tests of one run, by names that stay the same from run to run. known: every name seen failing so far, most: the largest number of tests that ever ran. */
export function rowsOf(t: Trial, known: Set<string>, was: { most: number }): Check[] {
  const res = t.res, n = res?.found ? (res.passed ?? 0) + res.failed + (res.skipped ?? 0) : 0;
  was.most = Math.max(was.most, n);
  const whole = !!res?.found && n >= was.most, rows: Check[] = [], here = new Set<string>();
  for (const [i, f] of (res?.failures ?? []).entries()) {
    const base = `${f.file ? `${f.file}: ` : ''}${f.name || 'a test'}`.slice(0, 900); let id = base;
    for (let k = 2; here.has(id); k++) id = `${base} (${k})`;
    here.add(id); rows.push({ id, pass: false, detail: `${f.message}${t.places[i] ? `\n${t.places[i]}` : ''}${i === 0 && t.seen ? `\n${t.seen}` : ''}` });
  }
  // A file that cannot be loaded takes its tests with it: what failed before and is not named now has not passed.
  for (const id of known) if (!here.has(id)) rows.push({ id, pass: whole || t.ok, ...(whole || t.ok ? {} : { detail: 'This test did not run.' }) });
  for (const id of here) known.add(id);
  const good = t.ok || (whole && here.size > 0);
  rows.push({ id: ALL_RAN, pass: good, ...(good ? {} : { detail: here.size ? 'Fewer tests ran than before: a file could not be loaded.' : `${t.text}${t.seen ? `\n${t.seen}` : ''}` }) });
  return rows;
}

let said: () => unknown = () => null;

function install(d: PartDeps) {
  const { core, routes, readJson, pin, fail, changed } = d, ws = core.workspaces, notes = path.join(core.paths.root, 'codeforge');

  /** A file as text, or null: not there, too large, not text, or one that usually holds passwords. */
  const textOf = (id: string, p: string): string | null => { try { const f: any = ws.read(id, p); return f.kind === 'text' && !f.sensitive ? String(f.text) : null; } catch { return null; } };

  /** What it may change (as it was before this answer, and as it is now) and what it may only read. A string: why it cannot take this work. */
  const choose = (job: Job, failed: string[], room: number, alone = false) => {
    const id = job.workspaceId!, was = new Map(core.answers.texts(job.id, id).map(t => [t.path, t])), touched = [...new Set(job.touchedAny ?? [])];
    if ([...was.values()].some(t => t.after === null)) return 'the answer deleted files';
    const units: Record<string, string> = {}, draft: Record<string, string> = {}, context: Record<string, string> = {}, create: string[] = [], crlf = new Set<string>();
    let used = 0;
    const mine = touched.filter(p => TYPES.test(p)); if (!mine.length) return 'it changed no file of a kind that CodeForge knows';
    /** must: without this one the work would be done on half of it. */
    const take = (p: string, must: boolean): string | null => {
      if (p in draft || p in context) return null;
      const text = textOf(id, p); if (text === null) return must ? `"${p}" cannot be read as text` : null;
      const now = flat(text), t = was.get(p), more = now.length + (t?.before?.length ?? 0);
      if (used + more > room || Object.keys(draft).length + Object.keys(context).length >= MOST_FILES) return must ? 'the files are too large for the memory of this model' : null;
      used += more;
      if (isTest(p)) { context[p] = now; return null; }
      if (text.includes('\r\n')) crlf.add(p);
      draft[p] = now;
      if (t && t.before === null) create.push(p); else units[p] = t?.before === undefined || t.before === null ? now : flat(t.before);
      return null;
    };
    for (const p of mine) { const no = take(p, true); if (no) return no; }
    // For the second look: only what this answer wrote from nothing, because the second version is written without seeing what was there.
    if (alone) return Object.keys(units).length || !create.length ? 'it did not write all of this code from nothing' : { units: { ...draft }, draft, context, create: [], crlf };
    // Where it failed, and what the changed files load: the cause is often one step away. As far as there is room.
    const places = failed.filter(p => TYPES.test(p));
    for (const p of places) take(p, false);
    for (const p of core.parts.codeMap?.loads(id, [...mine, ...places]) ?? []) if (TYPES.test(p)) take(p, false);
    // Everything is new: then there is no earlier version, and what is there now stands for it.
    if (!Object.keys(units).length) { Object.assign(units, draft); create.length = 0; }
    return { units, draft, context, create, crlf };
  };

  /** Lays versions into the project's folder and puts the first one back. It writes over nothing that it did not put there itself. */
  const bench = (id: string, draft: Units, crlf: Set<string>, log = path.join(notes, `${crypto.randomBytes(8).toString('hex')}.json`)) => {
    const w = ws.get(id), on = new Map<string, string | null>(Object.entries(draft));
    const disk = (p: string, t: string) => (crlf.has(p) ? t.replaceAll('\n', '\r\n') : t), full = (p: string) => ws.resolve(w, p);
    const now = (p: string) => { try { return flat(fs.readFileSync(full(p), 'utf8')); } catch { return null; } }, ours = (p: string) => now(p) === (on.get(p) ?? null);
    const put = (p: string, t: string | null) => {
      const f = full(p);
      if (t === null) fs.rmSync(f, { force: true });
      else { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = `${f}.atlas-${crypto.randomBytes(4).toString('hex')}.tmp`; try { fs.writeFileSync(tmp, disk(p, t)); fs.renameSync(tmp, f); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; } }
      on.set(p, t);
    };
    return {
      lay(units: Units) {
        const all = new Set([...on.keys(), ...Object.keys(units)]);
        for (const p of all) if (!ours(p)) throw new Error('A file was changed by somebody else while CodeForge was at work.');
        fs.mkdirSync(notes, { recursive: true }); fs.writeFileSync(log, JSON.stringify({ id, draft, crlf: [...crlf], from: Object.fromEntries(on), to: units }), { mode: 0o600 });
        for (const p of all) { const t = units[p] ?? null; if (t !== (on.get(p) ?? null)) put(p, t); }
      },
      /** Back to how the model left it. What somebody else changed meanwhile stays. */
      back() { for (const p of on.keys()) { const t = draft[p] ?? null; if (t !== (on.get(p) ?? null) && ours(p)) put(p, t); } fs.rmSync(log, { force: true }); },
      /** At a start: the same for a try that was cut off, from its note. */
      rescue(from: Units, to: Units) { for (const p of new Set([...Object.keys(from), ...Object.keys(to)])) { const is = now(p); if (is !== (draft[p] ?? null) && is !== null && (is === from[p] || is === to[p])) put(p, draft[p] ?? null); } fs.rmSync(log, { force: true }); },
      disk,
    };
  };

  for (const f of fs.existsSync(notes) ? fs.readdirSync(notes) : []) {
    const log = path.join(notes, f);
    try { const n = JSON.parse(fs.readFileSync(log, 'utf8')); bench(n.id, n.draft, new Set(n.crlf), log).rescue(n.from, n.to); } catch (e) { fs.rmSync(log, { force: true }); console.error('CodeForge: the files of a try that was cut off could not be put back:', (e as Error).message); }
  }

  // Read each time, so that turning one off counts at once, also for work that is under way.
  const on = (s: Switch): boolean => core.store.getSetting(`codeforge.${s}`, false) === true;
  const view = () => ({ version: VERSION, on: Object.fromEntries(SWITCHES.map(s => [s, on(s)])) });
  said = view;
  routes['GET /api/codeforge'] = view;
  routes['POST /api/codeforge'] = async req => {
    pin(req); const b = await readJson(req), l = b && typeof b === 'object' && !Array.isArray(b) ? Object.entries(b) : [];
    if (!l.length || l.some(([k, v]) => !SWITCHES.includes(k as Switch) || typeof v !== 'boolean')) throw fail(400, 'Choose what to turn on or off');
    for (const [k, v] of l) core.store.setSetting(`codeforge.${k}`, v);
    core.parts.adapters?.apply();
    core.parts.benchmarks?.checkOpen?.();
    changed(); return view();
  };

  /** Is this a model on this PC that may be asked, and how much can it keep in mind? A string: why not. */
  const roomOf = (job: Job, ctx: ToolCtx): string | { maxTokens: number; contextTokens: number } => {
    const brain = core.brains.get(job.brainId), conf = brain?.row.config as any, known = typeof conf?.ctx === 'number' ? conf.ctx : typeof conf?.numCtx === 'number' ? conf.numCtx : brain?.managed ? 8192 : 0;
    if (!brain || brain.pool || runsOnInternet(brain) || ctx.remote || job.ranOn || !ctx.isOwner || core.guards.strict(ctx)) return 'the model does not run on this PC';
    if (!ctx.aside || !known) return 'the memory of this model is not known';
    return { maxTokens: answerRoom(known, job.maxTokens, conf?.answerRoom), contextTokens: Math.floor(known * 0.95) };
  };
  /** What both ways of working need: asking the model, showing what goes on, and knowing what is still under way. */
  const desk = (job: Job, ctx: ToolCtx, maxTokens: number) => {
    const open = new Set<Promise<unknown>>();
    /** Followed to its end, also when CodeForge has stopped waiting for it: only then are the files put back. */
    const held = <T>(p: Promise<T>): Promise<T> => { open.add(p); void p.catch(() => { /* told to CodeForge */ }).finally(() => open.delete(p)); return p; };
    return {
      open, held,
      step(title?: string) { job.tool = title ? { name: 'check_project', title, state: 'working', own: true } : undefined; core.jobs.emit('job', job); },
      ask: (messages: unknown, signal: AbortSignal): Promise<string> => held(core.parts.helpers.repairer(messages as ChatMessage[], maxTokens, job, { ...ctx, signal })),
      countTokens: (messages: unknown) => Math.max(1, Math.ceil(weightAll(messages as ChatMessage[]) * 1.05)),
    };
  };
  const wordsOf = (job: Job): string => job.messages!.filter(m => m.role === 'user' && !m.own).slice(-1 - (job.added ?? 0)).map(m => asked(m.content).words).join('\n\nAdded later:\n');

  /** By answer, in memory only, as Undo is. */
  const advice = new Map<string, Advice>(), looked = new Set<string>();
  core.jobs.on('finished', (job: Job) => { looked.delete(job.id); });
  const isNow = (a: Advice) => a.files.every(f => { const t = textOf(a.ws, f.path); return t !== null && flat(t) === f.before; });
  routes['GET /api/codeforge/advice'] = (_req, _res, url) => {
    const a = advice.get(url.searchParams.get('answer') ?? ''); if (!a) throw fail(404, 'This suggestion is gone. Atlas keeps suggestions only until it is closed.');
    return { files: a.files.map(({ path: p, before, after }) => ({ path: p, before, after })), calls: a.calls, open: a.open, used: !!a.used, now: a.used || isNow(a) };
  };
  routes['POST /api/codeforge/advice'] = async req => {
    pin(req); const id = String((await readJson(req))?.answer ?? ''), a = advice.get(id); if (!a) throw fail(404, 'This suggestion is gone. Atlas keeps suggestions only until it is closed.');
    if (a.used) throw fail(409, 'This version is in your files already.');
    if (!ws.get(a.ws).write) throw fail(403, 'This workspace is look only. Allow changes first.');
    if (!isNow(a)) throw fail(409, 'The files were changed since, so this version no longer fits them. Nothing was changed.');
    // A change like any other: earlier versions are kept, and "Undo these changes" of this answer takes it back too.
    for (const f of a.files) if (f.after !== f.before) core.answers.wrote(id, a.ws, ws.write(a.ws, f.path, f.crlf ? f.after.replaceAll('\n', '\r\n') : f.after));
    a.used = true; core.parts.solutions?.forget(id); changed(); return { files: a.files.filter(f => f.after !== f.before).map(f => f.path) };
  };

  core.parts.codeforge = {
    version: VERSION,
    on,
    /**
     * Tests of this answer fail at its end. mine false: CodeForge did not take it, and nothing was changed. Otherwise `say` goes to the
     * model, or is null when the repair did not succeed.
     */
    async repair(job: Job, ctx: ToolCtx, b: Bench): Promise<Forged> {
      const note = (n: string) => { (job.notes ??= []).includes(n) || job.notes!.push(n); };
      const no = (why: string): Forged => { aiLog(job.id, 'CodeForge did not take this', { why }); if (!b.early) note('CodeForge could not take this one, so Atlas repaired it in its own way'); return { mine: false, say: null }; };
      const room = roomOf(job, ctx); if (typeof room === 'string') return no(room);
      const id = job.workspaceId!, { maxTokens, contextTokens } = room;
      const files = choose(job, b.failed, Math.floor((contextTokens - maxTokens) * 1.6)); if (typeof files === 'string') return no(files);
      const { units, draft, context, create, crlf } = files, place = bench(id, draft, crlf), names = new Set<string>(), most = { most: 0 }, { open, held, step, ask, countTokens } = desk(job, ctx, maxTokens);
      let kept = false;
      const host: Host = {
        generate: (messages, _n, l) => ask(messages, l.signal),
        check: (snapshot, l) => held((async () => { place.lay(snapshot); return rowsOf(await b.all(l.signal), names, most); })()),
        accept: snapshot => held((async () => {
          // From here on it is a change like any other: earlier versions are kept, and Undo knows of it.
          place.back();
          const put = (to: Units, from: Units) => { const l = Object.keys(to).filter(p => to[p] !== from[p]); for (const p of l) core.answers.wrote(job.id, id, ws.write(id, p, place.disk(p, to[p]))); if (l.length) core.jobs.touched(job, l); };
          if (Object.keys(draft).some(p => !(p in snapshot))) return false;
          put(snapshot, draft); kept = await b.prove();
          if (!kept) { put(draft, snapshot); for (const p of Object.keys(snapshot)) if (!(p in draft)) { const { kept: copy } = ws.delete(id, p); core.answers.deleted(job.id, id, p, copy, false); } }
          return kept;
        })()),
        countTokens,
        onProgress: e => { if (e.phase !== 'checked') step(e.phase === 'generate' ? 'CodeForge asks the model for a repair' : e.phase === 'accept' ? 'CodeForge has a repair, and Atlas runs all tests on it' : 'CodeForge tries a repair with the project\'s tests'); },
      };
      let r: (Result & { owner: string }) | null = null, why = '';
      const began = Date.now();
      try {
        r = await repairInAtlas({ units, context, create, issue: wordsOf(job), onOmit: 'decline' }, host, { enabled: true, apiVersion: SPEAKS, tolerant: true, draft, attempts: TRIES, probes: PROBES, contextTokens, maxTokens, deadlineMs: MOST_MS, signal: ctx.signal });
      } catch (e) { why = (e as Error).message; } finally {
        await Promise.allSettled(open); step();
        if (!kept) { try { place.back(); } catch (e) { note('some files may not be as the model left them, because they could not be put back after a repair was tried'); aiLog(job.id, 'files could not be put back', { why: (e as Error).message }); } }
      }
      aiLog(job.id, 'CodeForge', { version: VERSION, early: b.early || undefined, status: r?.status ?? 'error', why: why || r?.reason, asked: r?.calls, tried: r?.checks, seconds: Math.round((Date.now() - began) / 1000), left: r?.omitted.length || undefined });
      if (ctx.signal.aborted) return { mine: true, say: null };
      if (r?.owner === 'atlas') return no(`${r.status}: ${r.reason}`);
      if (!kept) { if (!b.early) note('CodeForge could not repair what the tests found'); return { mine: true, say: null }; }
      const changed = Object.keys(r!.proposal!.units).filter(p => r!.proposal!.units[p] !== draft[p]);
      note('CodeForge repaired what the tests found');
      if (b.early) return { mine: true, say: `The same tests failed several times in a row, so a repair tool of Atlas has repaired the code, and ALL TESTS PASS now. It changed: ${changed.join(', ')}. Read these files before you say or change anything about them, because they are no longer as you wrote them. Do not undo the repair. Go on with what the request still asks for.` };
      return { mine: true, say: `[Atlas] Tests of this project failed after your work. A repair tool of Atlas has repaired that, and all tests pass now. It changed: ${changed.join(', ')}. Read these files before you say or change anything about them, because they are no longer as you wrote them. Do not undo the repair. If the request asks for nothing more, write your answer again, for the person: what was done in all, in a few sentences.` };
    },
    /**
     * The second look, the last thing before an answer ends, when all tests of the project pass. The model solves the request once more
     * without seeing what it wrote, both versions are called with the same values, and where they differ it judges from the request alone.
     * It never sends an answer back and changes nothing: the files are as they were, and another version is kept for the person.
     */
    async second(job: Job, ctx: ToolCtx): Promise<null> {
      if (!job.codeforge || job.helperOf || !job.workspaceId || !on('runtime') || !on('second') || looked.has(job.id) || !core.parts.checks?.proof(job)?.passed) return null;
      const all: Bench['all'] | null = core.parts.checks.looker(job, ctx); if (!all) return null;
      looked.add(job.id);
      const no = (why: string) => { aiLog(job.id, 'no second look', { why }); return null; };
      const room = roomOf(job, ctx); if (typeof room === 'string') return no(room);
      const id = job.workspaceId, { maxTokens, contextTokens } = room, files = choose(job, [], Math.floor((contextTokens - maxTokens) * 1.6), true); if (typeof files === 'string') return no(files);
      const { units, draft, context, crlf } = files, offers = (u: Units) => Object.entries(u).map(([p, t]) => offerOf(p, t)).filter(o => o !== null), first = offers(draft);
      const py = first[0]?.lang === 'py', targets = targetsOf(first); if (!targets.length || first.some(o => (o.lang === 'py') !== py)) return no('there is no function that can be called by its name');
      // What it loads is run with it.
      const with_ = new Map(Object.entries({ ...context, ...draft })), seenFiles = new Set(Object.keys(draft)), todo = [...seenFiles];
      while (todo.length) for (const p of core.parts.codeMap?.loads(id, [todo.pop()!]) ?? []) if (!seenFiles.has(p) && TYPES.test(p)) { seenFiles.add(p); todo.push(p); const t = textOf(id, p); if (t === null || seenFiles.size > 60) return no('it loads files that cannot be read'); with_.set(p, t); }
      if ([...seenFiles].some(p => reaches(p, with_.get(p)!))) return no('this code works with files, programs or the internet, so it is not called with made-up values');

      const { open, held, step, ask, countTokens } = desk(job, ctx, maxTokens), place = bench(id, draft, crlf), given = new Map<string, Map<string, Seen>>(), key = (c: Call) => JSON.stringify([c.path, c.fn, c.args]);
      const textKey = (u: Units) => JSON.stringify(Object.entries(u).sort(([a], [b]) => (a < b ? -1 : 1)));
      const names = (u: Units) => new Set(offers(u).flatMap(o => o.names.map(x => `${o.file} ${x.n}`))), needed = names(draft);
      let ran = 0;
      const rows = async (u: Units, signal: AbortSignal): Promise<Check[]> => {
        place.lay(u); const t = await all(signal), n = t.res?.found ? (t.res.passed ?? 0) + t.res.failed + (t.res.skipped ?? 0) : 0; ran ||= n;
        return [{ id: ALL_RAN, pass: t.ok && n >= ran, ...(t.ok ? {} : { detail: t.text }) }];
      };
      const call = async (u: Units, calls: Call[], signal: AbortSignal): Promise<Seen[]> => {
        if (!fair(calls, targets) || Object.entries(u).some(([p, t]) => reaches(p, t))) return calls.map(() => ({ ok: false }));
        place.lay(u); const mark = crypto.randomBytes(12).toString('hex'), { name, files: beside } = runner(py, calls, mark), out = await core.parts.blind.beside(job, { ...ctx, signal }, py, name, beside, CALL_SECONDS);
        if (signal.aborted) throw new Error('Stopped.');
        const l = seenIn(out, mark, calls), k = textKey(u); if (!given.has(k)) given.set(k, new Map());
        for (const [i, c] of calls.entries()) given.get(k)!.set(key(c), l[i]);
        return l;
      };
      let r: Awaited<ReturnType<typeof repairFromRequest>> | null = null, why = ''; const began = Date.now();
      try {
        step('CodeForge lets the model solve this a second time');
        r = await repairFromRequest({ units, context, issue: wordsOf(job), targets, existingChecks: 1 }, {
          generate: (messages: unknown, _n: number, l: { signal: AbortSignal; stage?: string }) => { step(l.stage === 'judge' ? 'CodeForge asks which of two versions does what you asked for' : 'CodeForge lets the model solve this a second time'); return ask(messages, l.signal); },
          check: (u, l) => held(rows(u, l.signal)),
          evaluate: (u, calls, l) => { step('CodeForge tries both versions with the same values'); return held(call(u, calls as Call[], l.signal)); },
          approveProbes: calls => fair(calls, targets),
          // Nothing that others could call before may be missing, because no test might notice.
          accept: u => { const have = names(u); return Object.keys(u).length === Object.keys(draft).length && [...needed].every(n => have.has(n)); },
          countTokens,
        }, { enabled: true, repairEnabled: true, afterPass: true, alternatives: true, draft, attempts: TRIES, contextTokens, maxTokens, deadlineMs: MOST_MS, signal: ctx.signal });
      } catch (e) { why = (e as Error).message; } finally {
        await Promise.allSettled(open); step();
        try { place.back(); } catch (e) { (job.notes ??= []).push('some files may not be as the model left them, because they could not be put back after a repair was tried'); aiLog(job.id, 'files could not be put back', { why: (e as Error).message }); }
      }
      const status = r?.status ?? 'error', better = r && 'proposal' in r ? r.proposal : null;
      aiLog(job.id, 'CodeForge, second look', { version: VERSION, status, why: why || r?.reason, asked: r?.calls, seconds: Math.round((Date.now() - began) / 1000) });
      if (ctx.signal.aborted || !r) return null;
      if (!better || !['advisory-verified', 'advisory-partial'].includes(status)) {
        if (['no-disagreement', 'draft-preferred'].includes(r.reason)) (job.notes ??= []).push('CodeForge solved this a second time and found no reason to change it');
        return null;
      }
      const was = given.get(textKey(draft)), then = given.get(textKey(better.units)), differ = [...(was ?? [])].filter(([k, s]) => { const t = then?.get(k); return t && (s.ok || t.ok) && JSON.stringify(s) !== JSON.stringify(t); });
      const asCall = (k: string): Call => { const [p, fn, args] = JSON.parse(k); return { path: p, fn, args }; };
      advice.set(job.id, {
        ws: id, files: Object.keys(draft).filter(p => better.units[p] !== draft[p]).map(p => ({ path: p, before: draft[p], after: better.units[p], crlf: crlf.has(p) })),
        calls: differ.sort(([a], [b]) => a.length - b.length).slice(0, 6).map(([k, s]) => ({ call: shownCall(asCall(k)), now: shownValue(s), then: shownValue(then!.get(k)) })), open: 'undecided' in r ? r.undecided?.length ?? 0 : 0,
      });
      while (advice.size > MOST_ADVICE) advice.delete(advice.keys().next().value!);
      job.advice = true; return null;
    },
  };
}
export const part: Part = { name: 'codeforge', install, state: () => said() };
