// Checks of programs and servers that Atlas carries out itself (see ../trials.ts for what they say and how they are judged).
//
//   - Everything runs in a scratch copy of the project, which is thrown away afterwards, also after a crash (at the next start).
//     Large and generated folders, git's own files and files that usually hold passwords are not in it. Installed packages are
//     reached through a link: in a box (Linux, macOS) the project behind it can only be looked at.
//   - Commands go through the one door of run_command (terminal.ts): the same rights, limits and network rules, and Stop ends them.
//   - A server gets a port of its own in PORT. One that takes another port is found by what it prints or names, but only a port
//     that nothing listened on before. Requests go to that port of this PC and nowhere else. Servers are always ended.
//   - core.parts.trials.run never brings up a question. The tool try_program asks like check_project does.
import { execFile } from '../programs.ts';
import fs from '../rooms/fs.ts';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Core } from '../core.ts';
import type { Part, PartDeps } from '../parts.ts';
import type { ToolCtx } from '../tools/types.ts';
import { aiLog, log } from '../log.ts';
import { GIT_PART, Workspaces, type Workspace } from '../workspace.ts';
import { takesAway } from '../deletes.ts';
import { EMPTY, proves, HOW, at, fill, jsonOf, judge, parseBefore, parseProgram, plain, tell, type Came, type Outcome, type ProgramCheck, type Step } from '../trials.ts';
import type { Site } from '../try-page.ts'; import { forThisPc } from './terminal.ts';

const WIN = process.platform === 'win32';
/** Seconds: one command, a server until it answers, one request, one whole check. And how many files and bytes a copy may have, how large one file, and how much a build may have left in one folder. */
export const LIMITS = { command: 30, start: 25, request: 10, whole: 120, files: 20_000, bytes: 256 * 1024 * 1024, one: 32 * 1024 * 1024, built: 20 * 1024 * 1024, builtFiles: 2000 };
/** So many checks run at once: each has at most a server and a command, and the terminal runs four commands at a time. */
const AT_ONCE = 2, MOST_RUNNING = 4, MOST_LETTERS = 3500, BODY = 1024 * 1024;
/** Reached through a link, left out, and copied only while they are small: a program may be started from what its build made. */
const LINKED = new Set(['node_modules', '.venv', 'venv']), LEFT = new Set(['__pycache__', '.cache', '.pytest_cache', '.mypy_cache', '.gradle', '.turbo', '.parcel-cache', 'coverage']), BUILT = new Set(['dist', 'build', 'target', 'out', '.next', 'bin', 'obj']);
const USED = /EADDRINUSE|address already in use|only one usage of each socket address/i;
/** Commands that change installed packages. SHARED: always those of this PC. PACKAGES: those of the folder. */
const SHARED = /(?:^|[;&|(])\s*(?:(?:\S*[\\/])?(?:python3?|py)(?:\.exe)?\s+(?:-\d\S*\s+)?-m\s+)?(?:\S*[\\/])?pip3?(?:\.exe)?\s+(?:un)?install\b|(?:^|[;&|(])\s*(?:npm|pnpm|yarn|bun)(?:\.cmd)?(?:(?!\s--\s)[^;&|])*\s(?:-g|--global|global)\b/i;
const PACKAGES = /(?:^|[;&|(])\s*(?:(?:npm|pnpm|yarn|bun|uv|poetry)(?:\.cmd)?(?:\s+(?:--?(?:prefix|cwd|dir|C)[\s=]+\S+|-\S+))*\s+(?:ci|i|install|clean-install|add|update|up|upgrade|remove|rm|un|uninstall|prune|dedupe|link|sync)(?![\w:-])|yarn(?:\.cmd)?\s*(?:$|[;&|)]))/i;
const sleep = (ms: number) => new Promise<void>(r => { setTimeout(r, ms); });

/** It cannot be done here, which says nothing about the program. `hint`: the check itself is wrong. */
class Cannot extends Error { hint: boolean; constructor(words: string, hint = false) { super(words); this.hint = hint; } }

// ---------- the copy

/** Deletes a folder. Links go first and are never followed: one of them leads into the project. */
export async function throwAway(dir: string): Promise<void> {
  const todo = [dir];
  while (todo.length) {
    const d = todo.pop()!; let all: fs.Dirent[]; try { all = await fs.promises.readdir(d, { withFileTypes: true }); } catch { continue; }
    for (const e of all) { const p = path.join(d, e.name); if (e.isSymbolicLink()) { try { fs.unlinkSync(p); } catch { try { fs.rmdirSync(p); } catch { /* said below */ } } } else if (e.isDirectory()) todo.push(p); }
  }
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
/** How much is in a folder, or null when it is more than a copy may have. */
async function small(dir: string): Promise<boolean> {
  let files = 0, bytes = 0; const todo = [dir];
  while (todo.length) { const d = todo.pop()!; for (const e of await fs.promises.readdir(d, { withFileTypes: true }).catch(() => [])) { const p = path.join(d, e.name); if (e.isDirectory()) todo.push(p); else if (e.isFile()) { try { bytes += fs.statSync(p).size; } catch { /* just gone */ } if (++files > LIMITS.builtFiles || bytes > LIMITS.built) return false; } } }
  return true;
}
/** Copies a project. Answers what was left out that a program may miss. */
export async function copyProject(from: string, to: string, signal: AbortSignal, own = ''): Promise<{ hidden: string[]; large: string[]; /** installed packages of the project are reached through a link */ linked: boolean }> {
  const hidden: string[] = [], large: string[] = [], links: [string, string][] = [], root = fs.realpathSync.native(from), todo = ['']; let files = 0, bytes = 0, linked = false;
  fs.mkdirSync(to, { recursive: true });
  while (todo.length) {
    const rel = todo.pop()!, dir = path.join(root, rel);
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) {
      const p = path.join(rel, e.name), full = path.join(root, p), there = path.join(to, p); if (signal.aborted) throw new Cannot('Stopped.');
      // The temporary folder may lie in the project, and then this copy does too: it must not be copied into itself.
      if (GIT_PART(e.name) || full === own || /^atlas-trial-/.test(e.name)) continue;
      if (e.isDirectory()) {
        if (LEFT.has(e.name)) continue;
        if (LINKED.has(e.name)) { fs.symlinkSync(full, there, 'junction'); linked = true; continue; }
        if (BUILT.has(e.name) && !await small(full)) { large.push(p); continue; }
        fs.mkdirSync(there, { recursive: true }); todo.push(p); continue;
      }
      if (e.isSymbolicLink()) { try { links.push([fs.realpathSync.native(full), p]); } catch { /* it leads nowhere */ } continue; }
      if (!e.isFile()) continue;
      if (Workspaces.describe(e.name, 0).sensitive) { hidden.push(p); continue; }
      try {
        const size = fs.lstatSync(full).size; if (size > LIMITS.one) { large.push(p); continue; }
        if (++files > LIMITS.files || (bytes += size) > LIMITS.bytes) throw new Cannot('This project is too large to make a copy of it for a trial.');
        await fs.promises.copyFile(full, there, fs.constants.COPYFILE_FICLONE);
        // What cannot be changed in the project can still be changed in the copy.
        if (!(fs.statSync(there).mode & 0o200)) fs.chmodSync(there, 0o644);
      } catch (x) { if (x instanceof Cannot || (x as NodeJS.ErrnoException).code === 'ENOSPC') throw x instanceof Cannot ? x : new Cannot('There is not enough room on this PC to make a copy of the project for a trial.'); /* gone or locked at this moment */ }
    }
  }
  // A link inside the project leads to the same thing inside the copy. One that leads out of it is left out.
  for (const [real, p] of links) { const rel = path.relative(root, real), target = path.join(to, rel); if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(target)) continue; try { if (LINKED.has(path.basename(p)) || !WIN || fs.statSync(target).isDirectory()) fs.symlinkSync(target, path.join(to, p), 'junction'); else fs.copyFileSync(target, path.join(to, p)); } catch { /* without it */ } }
  return { hidden, large, linked };
}

// ---------- ports of this PC

/** Every port something listens on now. null: this PC does not say. */
export async function listening(): Promise<Set<number> | null> {
  if (process.platform === 'linux') {
    const out = new Set<number>(); let read = false;
    for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) { try { for (const l of fs.readFileSync(f, 'utf8').split('\n').slice(1)) { const m = /^\s*\d+: [\dA-F]+:([\dA-F]{4}) \S+ 0A /.exec(l); if (m) out.add(Number.parseInt(m[1], 16)); } read = true; } catch { /* the other one */ } }
    return read ? out : null;
  }
  const program = WIN ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'netstat.exe') : '/usr/sbin/netstat';
  // Windows writes the state in its own language, so the empty address at the other end is what tells.
  return new Promise(done => { execFile(program, ['-an'], { windowsHide: true, timeout: 5000, maxBuffer: 16 * 1024 * 1024 }, (e, text) => { done(e ? null : new Set([...String(text).matchAll(WIN ? /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s/gm : /^tcp\S*\s+\d+\s+\d+\s+\S+\.(\d+)\s+\*\.\*\s+LISTEN/gm)].map(m => Number(m[1])))); }); });
}
/** Where on this PC something answers on a port. */
const answersAt = async (port: number): Promise<string | null> => {
  for (const host of ['127.0.0.1', '::1']) if (await new Promise<boolean>(done => { const s = net.connect({ port, host, timeout: 1000 }), end = (v: boolean) => { s.destroy(); done(v); }; s.once('connect', () => end(true)); s.once('error', () => end(false)); s.once('timeout', () => end(false)); })) return host;
  return null;
};
const freePort = () => new Promise<number>((done, bad) => { const s = net.createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => done(port)); }); });
/** "http://localhost:3000", "port 8080": the ports a text names. */
const portsIn = (s: string) => [...s.matchAll(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\bport\b\D{0,12}|--port[= ]|-p |PORT\D{1,12})[:\s]*(\d{4,5})\b/gi)].map(m => Number(m[1])).filter(p => p >= 1024 && p <= 65_535);

// ---------- one request

/** A page of the server that a check has started. open: opens it in the closed browser and judges. It has `ms` milliseconds. */
export type Visit = { start: string; before: string[]; page: string; open(site: Site, ms: number, signal: AbortSignal): Promise<Outcome> };
type Server = { id: string; ended: boolean; over: Promise<unknown>; port: number; host: string; line: string; command: string };
async function ask(s: Extract<Step, { do: 'ask' }>, on: Server, ms: number, signal: AbortSignal, log: () => { out: string; err: string }): Promise<Came & { late?: boolean }> {
  const heads: Record<string, string> = { Host: `localhost:${on.port}`, Accept: '*/*', Connection: 'close' }, has = (n: string) => s.headers.some(([k]) => k.toLowerCase() === n);
  if (s.as) heads.Authorization = `Bearer ${s.as}`;
  if (s.body !== undefined) { heads['Content-Length'] = String(Buffer.byteLength(s.body)); if (!has('content-type')) heads['Content-Type'] = /^\s*[{["]/.test(s.body) ? 'application/json' : /^[\w.%+-]+=/.test(s.body) ? 'application/x-www-form-urlencoded' : 'text/plain; charset=utf-8'; }
  for (const [k, v] of s.headers) { const same = Object.keys(heads).find(h => h.toLowerCase() === k.toLowerCase()); if (same) delete heads[same]; heads[k] = v; }
  const was = log(), since = () => { const now = log(); return now.err.slice(was.err.length) + now.out.slice(was.out.length); };
  return new Promise((done, bad) => {
    let status: number | undefined, headers: Record<string, string> = {}, body: Buffer[] = [], size = 0, over = false;
    const end = (late = false, err = '') => { if (over) return; over = true; clearTimeout(timer); signal.removeEventListener('abort', stop); req.destroy(); const out = Buffer.concat(body).toString('utf8'); setTimeout(() => done({ of: 'ask', status, headers, out, outAll: out.length, err: `${err}${since()}`, ...(late ? { late } : {}) }), 60); };
    const stop = () => { over = true; clearTimeout(timer); req.destroy(); bad(new Cannot('Stopped.')); };
    let req: http.ClientRequest;
    const timer = setTimeout(() => end(true), ms);
    // No redirect is followed and no proxy is used, so nothing but this port is ever asked.
    try { req = http.request({ host: on.host, port: on.port, method: s.method, path: s.path, headers: heads, agent: false }); } catch (e) { clearTimeout(timer); bad(new Cannot(`"${s.line.slice(0, 120)}" cannot be sent: ${(e as Error).message}`, true)); return; }
    signal.addEventListener('abort', stop);
    req.on('response', r => { status = r.statusCode; headers = Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v ?? ''])); r.on('data', (b: Buffer) => { size += b.length; if (size <= BODY) body.push(b); else end(); }); r.on('end', () => end()); r.on('error', () => end()); });
    req.on('error', e => end(false, status === undefined ? `${(e as NodeJS.ErrnoException).code === 'ECONNRESET' ? 'The connection was cut before an answer came.' : `No answer: ${e.message}.`}\n` : ''));
    req.end(s.body);
  });
}

// ---------- the part

const live: { core: Core; stop(): Promise<void> }[] = [];

function install(d: PartDeps) {
  const { core } = d, { terminal } = core.parts, { door, term } = terminal;
  const going = new Set<{ stop: AbortController; over: Promise<unknown> }>(), waiting: (() => void)[] = [], taken = new Set<number>(), ours = new Map<number, number>(); let busy = 0, freed = 0;      // freed: when a check last ended. ours: when a server of a check was last known on a port
  // Left by an Atlas that was cut off.
  void (async () => { for (const dir of term.oldTrials()) await throwAway(dir).catch(e => log('trials', `an old scratch copy could not be deleted: ${(e as Error).message.slice(0, 160)}`)); })();
  live.push({ core, async stop() { const all = [...going]; for (const g of all) g.stop.abort(); await Promise.allSettled(all.map(g => g.over)); } });

  /** One place among the checks that run at once. */
  const inTurn = async <T>(signal: AbortSignal, until: number, fn: () => Promise<T>): Promise<T> => {
    if (busy >= AT_ONCE) await new Promise<void>((go, no) => { const mine = () => { off(); go(); }, leave = () => { off(); const i = waiting.indexOf(mine); if (i >= 0) waiting.splice(i, 1); no(new Cannot(signal.aborted ? 'Stopped.' : 'The time was up before this check could begin.')); }, timer = setTimeout(leave, Math.max(0, Math.min(until - Date.now(), 2 ** 31 - 1))), off = () => { clearTimeout(timer); signal.removeEventListener('abort', leave); }; signal.addEventListener('abort', leave); waiting.push(mine); });
    else busy++;
    try { return await fn(); } finally { freed = Date.now(); const next = waiting.shift(); if (next) next(); else busy--; }
  };
  const onPath = (name: string) => (process.env.PATH ?? '').split(path.delimiter).some(p => !!p && (WIN ? ['.exe', '.cmd', '.bat'] : ['']).some(e => fs.existsSync(path.join(p, name + e))));

  /** Carries out a check that may run. args: the tool call whose question showed the rights. */
  async function carryOut(steps: Step[], w: Workspace, ctx: ToolCtx, until: number, args: object, signal: AbortSignal, visit?: Visit): Promise<Outcome> {
    if (signal.aborted) throw new Cannot('Stopped.');
    if (steps.some(s => s.do === 'start') && core.guards.strict(ctx) && terminal.rights(w.id, ctx) === 'reduced') throw new Cannot('A command for a model on another PC gets no network, so a server cannot be tried here.');
    let base: string; try { base = await terminal.trialFolder(w.id, ctx); } catch (e) { throw new Cannot(String((e as Error).message)); }
    const root = fs.realpathSync.native(w.path), dir = path.join(base, path.basename(root).replace(/[^\p{L}\p{N} ._-]/gu, '_').replace(/[. ]+$/, '') || 'project'), home = path.join(base, 'home of the trial');
    let server: Server | null = null, port = 0, quietBefore: Set<number> | null = null; const mine = new Set<number>();
    try {
      const { hidden, large, linked } = await copyProject(root, dir, signal, core.paths.root); fs.mkdirSync(home, { recursive: true });
      const end = Math.min(until, Date.now() + LIMITS.whole * 1000), left = () => end - Date.now(), env: Record<string, string> = { ...envFor(home) };
      const kept = new Map<string, string>(), done: { line: string; came: Came }[] = [], spare = (s: string) => fromHere(s, dir, base);
      let came: Came | undefined, ran = '';
      const note = () => { const said = done.map(x => `${x.came.out}\n${x.came.err}`).join('\n').split('\n').filter(l => /ENOENT|no such file|not found|cannot find|missing|FileNotFound|not set|undefined/i.test(l)).join('\n'), miss = [...hidden, ...large].find(f => said.includes(path.basename(f))); return miss ? `The copy in which this ran has no ${path.basename(miss)}, because ${hidden.includes(miss) ? 'such files usually hold passwords' : 'it is very large'}. Make one for the check with "file ${path.basename(miss)}: ...".` : ''; };
      const bad = (wrong: string[], more = ''): Outcome => ({ ok: false, facts: tell(wrong.map(spare), done, [more, note()].filter(Boolean).join('\n')), ...(note() ? { hint: true } : {}) });
      /** Before a page: what was to be prepared is not there, so nothing can be said about the page. */
      const unready = (why: string): Outcome => ({ ...bad([`What the page needs could not be prepared: ${why.replace(/\.$/, '')}.`]), hint: true });
      const late = () => (until <= Date.now() + 50 ? 'The time for checks was up before this one had ended.' : `This check took longer than ${LIMITS.whole} seconds in all, so it was stopped.`);
      const file = (name: string): string | null => { try { const f = inside(dir, name, root); if (!fs.statSync(f).isFile()) return null; const r = fs.realpathSync.native(f); if (path.relative(dir, r).startsWith('..')) return null; const fd = fs.openSync(r, 'r'); try { const b = Buffer.alloc(Math.min(BODY, fs.fstatSync(fd).size)); return b.subarray(0, fs.readSync(fd, b, 0, b.length, 0)).toString('utf8'); } finally { fs.closeSync(fd); } } catch { return null; } };
      const printed = (id: string) => { const p = term.printed(id); return { ...p, out: spare(p.out), err: spare(p.err) }; };

      /** Runs one command in the copy. started: a server, which does not end by itself. */
      const go = async (line: string, seconds: number, input?: string, started?: (id: string) => void) => {
        // Through the link it would empty or change what is installed for the project itself.
        if (SHARED.test(line) || (linked && PACKAGES.test(line))) throw new Cannot('This command installs or removes packages, and those are not in the copy: it would change the ones the project and this PC use. So it was not run. Try the program itself.', true);
        while (term.running() >= MOST_RUNNING) { if (signal.aborted) throw new Cannot('Stopped.'); if (left() < 500) throw new Cannot('Too many commands were running on this PC, so this check could not begin.'); await sleep(200); }
        const piped = WIN && input !== undefined; let id = '';
        // PowerShell reads what is typed itself, so there it is handed on in a line of its own.
        const text = piped ? `$OutputEncoding = New-Object System.Text.UTF8Encoding $false; [IO.File]::ReadAllText($env:TRIAL_INPUT) | ${line}` : line;
        const r = await door.run(args, w.id, text, Math.max(1, Math.min(600, Math.ceil(seconds))), { ...ctx, signal }, '', MOST_LETTERS + 500, undefined, {
          ...(piped ? { files: { 'input.txt': input }, env: (at: string, e: Record<string, string>) => ({ ...e, TRIAL_INPUT: path.join(at, 'input.txt') }) } : {}),
          trial: { dir, home, env: { ...env, ...(port ? { PORT: String(port) } : {}) }, ...(piped ? {} : { input }), started: (x: string) => { id = x; started?.(x); } } });
        const p = term.printed(id); return { ...r.ended, ...printed(id), raw: `${p.out}\n${p.err}` };
      };
      /** A command as it can run here: with the port in it, in the copy also when it names the project's folder, and with the Python that is there. */
      const ready = (c: string) => {
        let t = c.replace(/\$\{?PORT\}?(?!\w)|%PORT%|\$env:PORT\b/g, () => (port ? String(port) : '$PORT'));
        for (const p of new Set([root, w.path, root.replaceAll('\\', '/')])) t = WIN ? t.replace(new RegExp(`${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`, 'gi'), () => dir) : t.replace(new RegExp(`(?<![\\w.-])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`, 'g'), () => dir);
        // "PORT=4000 node server.mjs" is how a shell on Linux writes it.
        if (WIN) { const set = /^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+)+(?=\S)/.exec(t)?.[0]; if (set) t = [...set.matchAll(/(\w+)=(?:"([^"]*)"|'([^']*)'|(\S*))/g)].map(m => `$env:${m[1]}='${(m[2] ?? m[3] ?? m[4]).replaceAll('\'', '\'\'')}'; `).join('') + t.slice(set.length); }
        const py = /^python3?(?=\s)/.exec(t)?.[0]; if (py && !onPath(py)) t = core.parts.checks.python() + t.slice(py.length);
        return forThisPc(t);
      };
      const stopServer = async () => { const s = server; if (!s) return; server = null; if (!s.ended) { void term.stop(s.id).catch(() => { /* already gone */ }); await Promise.race([s.over, sleep(8000)]); } mine.delete(s.port); taken.delete(s.port); if (s.port) ours.set(s.port, Date.now()); };
      /** Starts a server and waits until it answers. Answers what is wrong, or null. */
      const startServer = async (line: string, plainCommand: string, asks: boolean): Promise<string | null> => {
        for (let again = 0; ; again++) {
          await stopServer(); port = await freePort(); mine.add(port); taken.add(port);
          const command = ready(plainCommand.replaceAll('{PORT}', String(port))), named = [...new Set([...steps.flatMap(s => (s.do === 'ask' && s.port ? [s.port] : [])), ...portsIn(command)])].filter(p => p !== port);
          const looks = Date.now(), before = await listening(), quiet = new Set<number>(); quietBefore = before; if (!before) for (const p of named) if (!await answersAt(p)) quiet.add(p);
          let id = ''; const s: Server = { id: '', ended: false, over: Promise.resolve(), port: 0, host: '', line, command }; let ends: any, broke: unknown;
          s.over = go(command, Math.max(1, left() / 1000) + 5, '', x => { id = s.id = x; server = s; }).then(r => { ends = r; }, e => { broke = e; }).finally(() => { s.ended = true; });
          const until1 = Date.now() + Math.min(LIMITS.start * 1000, left()), began = Date.now(); let literal: number[] | null = null, looked = 0;
          while (!s.ended && Date.now() < until1) {
            if (signal.aborted) throw new Cannot('Stopped.');
            const host = id ? await answersAt(port) : null; if (host) { s.port = port; s.host = host; break; }
            // It may listen on a port of its own. Only one that was free before counts, and that the check, the server or its files name.
            if (id && Date.now() - looked > (WIN ? 700 : 250) && Date.now() - began > 300) {
              looked = Date.now(); const p = term.printed(id), now = before ? await listening() : null; if (Date.now() - began > 1000) literal ??= await portsOf(dir);
              for (const n of new Set([...named, ...portsIn(`${p.out}\n${p.err}`), ...(literal ?? [])])) {
                // The server of another check had this port when Atlas looked, and has let go of it since: that is no stranger.
                if (taken.has(n) || (before ? (before.has(n) && (ours.get(n) ?? 0) < looks) || !now?.has(n) : !quiet.has(n))) continue;
                const h = await answersAt(n); if (h && !s.ended && !USED.test(p.err + p.out)) { s.port = n; s.host = h; mine.add(n); taken.add(n); ours.set(n, Date.now()); break; }
              }
              if (s.port) break;
            }
            if (!asks && id && Date.now() - began > 3000) break;
            await sleep(80);
          }
          if (broke) throw broke instanceof Cannot ? broke : new Cannot(String((broke as Error).message));
          const p = id ? printed(id) : { out: '', err: '', outAll: 0, errAll: 0 }; came = { of: 'start', ...p, file };
          if (s.port || (!asks && !s.ended)) return null;
          if (USED.test(p.out + p.err)) {
            // Another check may have a server on the same fixed port: then this one waits for it.
            await stopServer(); if ((busy > 1 || freed >= looks) && again < 40 && left() > 3000) { await sleep(500 + Math.random() * 300); continue; }
            throw new Cannot('The server wants a port that another program on this PC uses, so it could not be tried. Let it read its port from PORT.');
          }
          done.push({ line, came: { ...p, of: 'run', code: s.ended ? ends?.exitCode ?? null : null } });
          if (s.ended) { const lack = notHere(command, ends?.raw ?? '', ends?.exitCode ?? null, dir); if (lack) throw new Cannot(lack); if (ends?.exitCode === null) throw new Cannot(spare(`The server could not be run. ${ends?.note ?? ''} ${plain(p.err || p.out).trim().slice(0, 300)}`)); return `The server ended by itself with exit code ${ends?.exitCode} before it answered.`; }
          if (left() < 100) throw new Cannot(late());
          return `The server did not answer within ${LIMITS.start} seconds. Atlas gave it the port ${port} in PORT. It must listen on that, or print the address it listens on.`;
        }
      };

      for (const [i, given] of steps.entries()) {
        if (signal.aborted) throw new Cannot('Stopped.');
        if (left() < 100) throw new Cannot(late());
        const s = given.do === 'run' || given.do === 'start' ? { ...given, ...fill({ do: given.do, command: given.command, ...('input' in given ? { input: given.input } : {}) }, safe(kept)) } as typeof given : fill(given, port ? new Map([...kept, ['port', String(port)]]) : kept);
        if (s.do === 'file') {
          let f: string; try { f = inside(dir, s.path, root); let near = path.dirname(f); while (!fs.existsSync(near)) near = path.dirname(near); if (path.relative(dir, fs.realpathSync.native(near)).startsWith('..')) throw new Error('outside'); fs.mkdirSync(path.dirname(f), { recursive: true }); const up = path.relative(dir, fs.realpathSync.native(path.dirname(f))); if (up.startsWith('..') || path.isAbsolute(up)) throw new Error('outside'); try { if (fs.lstatSync(f).isSymbolicLink()) fs.unlinkSync(f); } catch { /* it is new */ } fs.writeFileSync(f, s.text); }
          catch { throw new Cannot(`The file "${s.path.slice(0, 120)}" cannot be made in the copy of the project. Give a path inside the project, such as "data/people.csv".`, true); }
        } else if (s.do === 'wait') await Promise.race([sleep(Math.min(s.ms, Math.max(0, left()))), new Promise<void>(r => { signal.addEventListener('abort', () => r(), { once: true }); })]);
        else if (s.do === 'stop') { const p = server ? printed((server as Server).id) : { out: '', err: '' }; await stopServer(); came = { of: 'stop', ...p, file }; }
        else if (s.do === 'start') { const asks = !!visit || steps.slice(i + 1).some(x => x.do === 'ask'), wrong = await startServer(s.line, s.command, asks); if (wrong) return bad([wrong]); }
        else if (s.do === 'run') {
          const c = ready(s.command), own = Math.min(LIMITS.command, left() / 1000), r = await go(c, own, s.input); ran = `${r.out}\n${r.err}`;
          if (signal.aborted) throw new Cannot('Stopped.');
          came = { of: 'run', code: r.exitCode, out: r.out, err: r.err, outAll: r.outAll, errAll: r.errAll, file }; done.push({ line: s.line, came });
          if (r.state === 'timed-out') {
            if (own < LIMITS.command) throw new Cannot(late());
            const listens = /\blisten\w*|\brunning (?:on|at)\b|https?:\/\/(?:localhost|127\.0\.0\.1)/i.test(ran); if (listens) return { ok: false, hint: true, facts: tell([`This command is a server and never ends by itself. Write "start" instead of "run", and then what is asked of it, such as "GET /".`], done) };
            return bad([`The command did not end within ${LIMITS.command} seconds and was stopped.`]);
          }
          if (r.state === 'stopped') throw new Cannot('Stopped.');
          if (r.exitCode === null) throw new Cannot(spare(`The command could not be run. ${plain(ran).trim().slice(0, 400)}`));
          const lack = notHere(c, r.raw, r.exitCode, dir); if (lack) throw new Cannot(lack);
          if (visit && r.exitCode && steps[i + 1]?.do !== 'want') return unready(`"${s.line}" ended with exit code ${r.exitCode}`);
        } else if (s.do === 'ask') {
          const on = server as Server | null; if (!on || (!on.port && !on.ended)) throw new Cannot('No server is running for this request. Write "start" and its command first.', true);
          if (on.ended) { const got: Came = { of: 'ask', ...printed(on.id), out: '' }; done.push({ line: s.line, came: got }); return bad(['The server had ended before this request.']); }
          const own = Math.min(LIMITS.request * 1000, left()), a = await ask(s, on, own, signal, () => printed(on.id)); const got: Came = { ...a, file }; came = got; done.push({ line: s.line, came });
          if (a.status === undefined) { if (a.late && own < LIMITS.request * 1000) throw new Cannot(late()); return bad([a.late ? `The server did not answer this request within ${LIMITS.request} seconds.` : 'The server gave no answer to this request.']); }
          if (visit && a.status >= 400 && steps[i + 1]?.do !== 'want') return unready(`"${s.line}" was answered with status ${a.status}`);
        } else if (s.do === 'keep') {
          const c = came!, v = s.from === 'text' ? plain(c.out).trim() : s.from === 'header' ? s.path === 'set-cookie' ? c.headers?.['set-cookie']?.split(';')[0] : c.headers?.[s.path.toLowerCase()] : at(jsonOf(c.out), s.path);
          if (v === undefined || v === null || v === '') return (visit ? unready : (w: string) => bad([w]))(`Wanted to keep ${s.from === 'text' ? 'what came out' : `${s.from} ${s.path}`}, but ${s.from === 'json' && jsonOf(c.out) === undefined ? 'what came out is not JSON' : 'there is no such thing in the answer'}.`);
          kept.set(s.name, typeof v === 'object' ? JSON.stringify(v) : String(v));
        } else {
          let wrong = judge(s.want, came!);
          // A server prints when it gets to it, a moment after it answers.
          const srv = server as Server | null; if (wrong && came!.of === 'start' && srv && !(s.want.kind === 'says' && s.want.not)) for (let n = 0; wrong && n < 25 && !srv.ended && !signal.aborted; n++) { await sleep(100); const now: Came = { ...came!, ...printed(srv.id) }; came = now; wrong = judge(s.want, now); }
          if (!wrong) { if (came!.of === 'start' && !steps.slice(i + 1).some(x => x.do === 'ask' || x.do === 'run') && !done.some(x => x.came === came)) done.push({ line: srv?.line ?? 'start', came: came! }); continue; }
          // Everything else that is said about the same thing is looked at too, so that it is repaired in one go.
          const all = [wrong]; for (const x of steps.slice(i + 1)) { if (x.do !== 'want') break; const y = judge(fill(x, kept).want, came!); if (y) all.push(y); }
          if (came!.of === 'start' || came!.of === 'stop') done.push({ line: srv?.line ?? 'stop', came: came! });
          return visit ? unready(all.join(' ')) : bad(all);
        }
      }
      if (visit) {
        const s = server as Server | null; if (!s?.port) throw new Cannot('No server is running, so the page cannot be opened.', true); if (s.ended) return bad(['The server had ended before the page was opened.']);
        // One command may start a second server beside it, for the data. Only a port that was free before, and that the server or its files name.
        const now = quietBefore ? await listening() : null, was = printed(s.id), ports = [s.port, ...now ? [...new Set([...portsIn(`${s.command}\n${was.out}\n${was.err}`), ...await portsOf(dir)])].filter(n => n !== s.port && now.has(n) && !quietBefore!.has(n) && !taken.has(n)) : []].slice(0, 5); for (const p of ports) { mine.add(p); taken.add(p); }
        const page = visit.page.replace(/\{(\w+)\}/g, (all, k: string) => { const v = kept.get(k.toLowerCase()); return v === undefined ? all : encodeURIComponent(v); });
        const r = await visit.open({ url: `http://localhost:${s.port}${page}`, kind: 'here', ports }, Math.max(1000, left()), signal); r.facts = spare(r.facts).replaceAll(`http://localhost:${s.port}`, ''); if (signal.aborted) throw new Cannot('Stopped.');
        if (s.ended && !r.cannot) return bad([`The server ended while the page was used. ${r.facts}`]);
        // What the server itself complained about says where to look.
        const err = printed(s.id).err.slice(was.err.length).trim(); return !r.ok && !r.hint && !r.cannot && err ? { ...r, facts: `${r.facts}. The server printed: ${plain(err).replace(/\s+/g, ' ').slice(0, 300)}` } : r;
      }
      if (!proves(steps, done)) return { ok: false, hint: true, facts: tell([EMPTY], done) };
      return { ok: true, facts: tell([], done) };
    } finally {
      const s = server as Server | null; if (s) { if (!s.ended) void term.stop(s.id).catch(() => { /* already gone */ }); await Promise.race([s.over, sleep(8000)]); }
      for (const p of mine) { taken.delete(p); ours.set(p, Date.now()); }
      await throwAway(base).catch(e => log('trials', `a scratch copy could not be deleted: ${(e as Error).message.slice(0, 160)}`)); term.trialOver(base);
    }
  }

  /** From the lines to the outcome. Never throws. */
  async function tryOut(check: ProgramCheck, workspace: string | undefined, ctx: ToolCtx, o: { until?: number; visit?: Visit }, args: object, may: boolean): Promise<Outcome> {
    let steps: Step[]; try { steps = o.visit ? parseBefore(o.visit.start, o.visit.before) : parseProgram(check?.program); } catch (e) { return { ok: false, hint: true, facts: (e as Error).message }; }
    if (!may) return { ok: false, cannot: true, facts: 'Atlas may not run this here without asking first, so it was not tried.' };
    const stop = new AbortController(), pass = () => stop.abort(), began = Date.now(), until = o.until ?? Infinity; ctx.signal.addEventListener('abort', pass); if (ctx.signal.aborted) stop.abort();
    const work = (async (): Promise<Outcome> => {
      try { return await inTurn(stop.signal, until, () => carryOut(steps, terminal.find(workspace, ctx), ctx, until, args, stop.signal, o.visit)); }
      catch (e) { const words = stop.signal.aborted ? 'Stopped before it had ended.' : String((e as Error).message).slice(0, 900); return { ok: false, facts: words, ...(e instanceof Cannot && e.hint && !stop.signal.aborted ? { hint: true } : { cannot: true }) }; }
    })(), mine = { stop, over: work }; going.add(mine);
    try { const r = await work; aiLog(ctx.jobId ?? '--------', 'tried a program', { steps: steps.length, ok: r.ok, hint: !!r.hint, cannot: !!r.cannot, ms: Date.now() - began }); return r; }
    finally { going.delete(mine); ctx.signal.removeEventListener('abort', pass); }
  }

  const textOf = (args: Record<string, any>) => (Array.isArray(args.program) ? args.program.map(String).join('\n') : String(args.program ?? ''));
  /** Does a command take files away outside the copy? On Windows the box may write in the project, so this asks first, as run_command does. */
  const reachesOut = (args: Record<string, any>): boolean => {
    let steps: Step[]; try { steps = parseProgram(args.program); } catch { return false; }      // what cannot be read is not run
    return steps.some(s => (s.do === 'run' || s.do === 'start') && takesAway(s.command, f => !/^(?:\/|~|[a-z]:)|(?:^|\/)\.\.(?:\/|$)/i.test(f)));
  };
  /** Would this be carried out without a question? Without a check: would any? */
  const may = (ctx: ToolCtx, check?: ProgramCheck): boolean => { try { return !!ctx.workspaceId && !ctx.remote && !core.guards.strict(ctx) && terminal.allowed(ctx.workspaceId) && terminal.rights(ctx.workspaceId, ctx) !== 'refused' && textOf(check ?? {}).length <= MOST_LETTERS && !core.tools.wouldAskFor('try_program', { program: check?.program ?? [] }, ctx); } catch { return false; } };
  core.parts.trials = {
    may: (ctx: ToolCtx) => may(ctx),
    /** until: the moment (as Date.now() counts) at which it has to be over. */
    run: (check: ProgramCheck, ctx: ToolCtx, o: { until?: number } = {}): Promise<Outcome> => tryOut(check, ctx.workspaceId, ctx, o, {}, may(ctx, check)),
    /** Starts the server of the project like a check of a program, opens one of its pages, and ends it. */
    visit: (v: Visit, ctx: ToolCtx, o: { until?: number } = {}): Promise<Outcome> => { const check = { program: [...v.before, `start ${v.start}`] }; return tryOut(check, ctx.workspaceId, ctx, { ...o, visit: v }, {}, may(ctx, check)); },
  };

  const wrong = (args: Record<string, any>) => { try { parseProgram(args.program); return null; } catch (e) { return (e as Error).message; } };
  core.tools.register({
    name: 'try_program', title: 'Try a program or a server', group: 'Commands', risk: 'run', alwaysAsk: true,
    description: 'Tries a command line program or a server in a fresh copy of the workspace, which is thrown away afterwards, and tells you what really came out. The project\'s own data stays as it is. Atlas gives a server its port in PORT and stops it at the end.',
    parameters: { type: 'object', required: ['program'], properties: {
      program: { type: 'array', items: { type: 'string' }, description: 'One thing in each line: "file a.csv: x,y\\n1,2", "run node money.mjs list", "start node server.mjs", "POST /people {"name":"Al"}", "stop"; and after it what must come out: "says TEXT", "exit 0", "status 201", "json [0].name = Al".' },
      workspace: { type: 'string', description: 'The name or id of the workspace. Leave out to use the one this request is about.' },
    } },
    available: ctx => terminal.usable(ctx),
    // What cannot be read is not run, so there is nothing to ask about.
    noAsk: args => !!wrong(args) || textOf(args).length > MOST_LETTERS,
    trustKey: (args, ctx) => door.key(args.workspace, textOf(args), ctx),
    free: (args, ctx) => !reachesOut(args) && door.free(args.workspace, textOf(args), ctx, '', MOST_LETTERS + 500),
    warn: (_args, ctx) => door.warn(ctx),
    summary: (args, ctx) => (wrong(args) ? 'Read a check that cannot be carried out (nothing will be run)' : door.summary(args, args.workspace, textOf(args), ctx, '', MOST_LETTERS + 500)),
    detail: (args, ctx) => door.below(args.workspace, textOf(args), ctx),
    async run(args, ctx) {
      if (textOf(args).length > MOST_LETTERS) throw new Error('This check is too long to show the owner in full, so it was not run. Try one thing at a time.');
      const w = terminal.find(args.workspace, ctx); if (!terminal.allowed(w.id)) throw new Error(`Running commands is not turned on for "${w.name}". The owner can turn it on in the Workspace screen.`);
      const r = await tryOut({ program: args.program }, w.id, ctx, {}, args, true); if (ctx.signal.aborted) throw new Error('Stopped.');
      if (r.hint || r.cannot) throw new Error(r.facts);
      return `${r.ok ? 'All of it came out as the check says.' : 'NOT as the check says.'}\n${r.facts}`;
    },
  });
}

/** Where a file of a check lies in the copy. Throws when that is outside. */
function inside(dir: string, name: string, root: string): string {
  const p = path.isAbsolute(name) && !path.relative(root, name).startsWith('..') ? path.relative(root, name) : name, f = path.resolve(dir, p), rel = path.relative(dir, f);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('outside'); return f;
}
/** Kept values that go into a command: only plain letters, so that what a program printed never becomes a command of its own. */
function safe(kept: Map<string, string>): Map<string, string> { return new Map([...kept].filter(([, v]) => /^[\w.@:/+=,-]{1,500}$/.test(v))); }
/** Folders of the copy as the program names them are shortened to what the model knows. */
function fromHere(s: string, dir: string, base: string): string {
  let t = s; for (const d of [dir, base]) for (const p of new Set([d, d.replaceAll('\\', '/'), d.replaceAll('\\', '\\\\'), encodeURI(d.replaceAll('\\', '/'))])) t = t.replaceAll(`file:///${p.replace(/^\//, '')}/`, '').replaceAll(`${p}/`, '').replaceAll(`${p}\\`, '').replaceAll(p, '.'); return t;
}
/** What a trial finds in its environment: a home folder of its own, so that a program that keeps its data there begins with none and finds it again after a restart. Where tools live stays known. */
function envFor(home: string): Record<string, string> {
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', NO_COLOR: '1', BROWSER: 'none' }, real = os.homedir();
  for (const [k, p] of Object.entries({ CARGO_HOME: '.cargo', RUSTUP_HOME: '.rustup', GOPATH: 'go', ...(WIN ? {} : { PYTHONUSERBASE: '.local' }) })) { const f = path.join(real, p); if (!process.env[k] && fs.existsSync(f)) env[k] = f; }
  // Where the system names a place for data by itself, that would still be the person's own.
  const places: Record<string, string> = { APPDATA: 'AppData/Roaming', LOCALAPPDATA: 'AppData/Local', XDG_DATA_HOME: '.local/share', XDG_CONFIG_HOME: '.config', XDG_STATE_HOME: '.local/state', XDG_CACHE_HOME: '.cache' };
  // What was installed there stays known.
  if (WIN) for (const [k, at, p] of [['PYTHONUSERBASE', 'APPDATA', 'Python'], ['npm_config_prefix', 'APPDATA', 'npm'], ['npm_config_cache', 'LOCALAPPDATA', 'npm-cache'], ['PLAYWRIGHT_BROWSERS_PATH', 'LOCALAPPDATA', 'ms-playwright']]) { const f = process.env[at] && path.join(process.env[at], p); if (f && !process.env[k] && fs.existsSync(f)) env[k] = f; }
  for (const [k, p] of Object.entries(places)) if (process.env[k]) fs.mkdirSync(env[k] = path.join(home, p), { recursive: true });
  return env;
}
/** The program or a package it needs is not on this PC: a sentence, or null. What the project itself lacks is a fault of the work. */
function notHere(command: string, said: string, code: number | null, dir: string): string | null {
  if (!code) return null;
  const t = plain(said), first = /^["']?([\w.+-]+)/.exec(command)?.[1] ?? '', gone = /(?:^|: )([\w.+-]+): (?:command )?not found\s*$/m.exec(t)?.[1] ?? /['"]?([\w.+-]+)['"]? (?:: The term .* )?is not recognized as/.exec(t)?.[1];
  if (gone && (code === 127 || WIN || gone === first)) return `The program "${gone}" is not installed on this PC, so this could not be tried.`;
  const js = /Cannot find (?:module|package) '([^']+)'/.exec(t)?.[1]; if (js && !/^(?:[./\\]|[a-z]:|file:|node:|#)/i.test(js)) return `The package "${js}" is not installed for this project, so this could not be tried.`;
  const py = /No module named ['"]?([\w.]+)/.exec(t)?.[1]; if (py && !fs.existsSync(path.join(dir, `${py.split('.')[0]}.py`)) && !fs.existsSync(path.join(dir, py.split('.')[0]))) return `The Python package "${py}" is not installed on this PC, so this could not be tried.`;
  return null;
}
/** Ports that stand as numbers in the code of the copy: a server that says nothing may still listen on one of them. */
async function portsOf(dir: string): Promise<number[]> {
  const out = new Set<number>(), todo = [dir]; let n = 0;
  while (todo.length && n < 300) { const d = todo.pop()!; for (const e of await fs.promises.readdir(d, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) { const p = path.join(d, e.name); if (e.isDirectory()) { todo.push(p); continue; } if (!e.isFile() || !/\.(?:[cm]?[jt]s|py|go|rb|php|java|cs|rs|json|toml|ya?ml)$|^Procfile$/i.test(e.name) || e.name === 'package-lock.json' || ++n > 300) continue; try { if (fs.statSync(p).size < 300_000) for (const m of fs.readFileSync(p, 'utf8').matchAll(/(?:port|listen|bind|address|serve)\w*[^\n]{0,60}?(?<![\w.])(\d{4,5})(?![\w.])/gi)) { const v = Number(m[1]); if (v >= 1024 && v <= 65_535) out.add(v); } } catch { /* the next one */ } } }
  return [...out];
}

export const part: Part = { name: 'trials', install, async stop() {
  // Only the core that is closing: another one in the same program goes on.
  for (const c of live.filter(l => l.core.jobs.closing)) { live.splice(live.indexOf(c), 1); await c.stop(); }
} };
export { HOW };
