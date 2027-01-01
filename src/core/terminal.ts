// The terminal: running commands in a workspace, the way an IDE's terminal panel does.
//
//   - Off everywhere until the owner turns it on for one workspace, and only where changes are allowed.
//   - This is the one place where a shell is the point: the owner's line is handed to the shell as ONE
//     argument. Nothing here builds a command line by joining pieces of text.
//   - What a command prints is kept in memory only: never on disk, never in the log.
//   - It is NOT a full terminal. There is no cursor control and no screen to draw on, so programs that
//     take over the whole window (text editors, menus, pagers) will not work. A command that asks a
//     question can be answered with write().
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Store } from './store.ts';
import type { Guards } from './guards.ts';
import type { Workspace, Workspaces } from './workspace.ts';
import { Careful, CAREFUL_MODES, CAREFUL_NOTE, PREPARING_NOTE, WAITING_NOTE, canConfine, confine, insideFolder, overlapping, realNative, type CarefulMode, type How } from './confine.ts';
import { log } from './log.ts';
import { inServiceMode } from './startup.ts';

export type RunState = 'running' | 'done' | 'failed' | 'stopped' | 'timed-out';
/**
 * `careful` says the command runs with reduced rights (see confine.ts), and `how`. `note` is a plain sentence for
 * the screen: while a workspace folder is made ready the first time, and when a careful command reported a problem.
 */
export type RunInfo = { id: string; workspaceId: string; command: string; startedAt: number; endedAt: number | null; exitCode: number | null; state: RunState; userId: string; careful: boolean; how: How; note: string | null;
  brain?: boolean };                // a model asked for it, and the person did not type it
export type ProgramResult = { exitCode: number | null; output: string; state: Exclude<RunState, 'running'>; careful?: boolean; note?: string };

class TermError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export const TERMINAL_NOTE = 'This runs commands and shows what they print. It is not a full terminal: programs that take over the whole window, such as text editors, menus and pagers, will not work here. A command that asks a question can be sent a line of text.';

const WIN = process.platform === 'win32';
/** What programs say when Windows gives them no secure connection because the command is kept out of other workspaces. */
const NO_SECURE = /SEC_E_NO_CREDENTIALS|0x8009030e|AcquireCredentialsHandle|underlying connection was closed/i;
/** Whose rules hold for a command. 'usual': the settings as they are, without what the owner lifted for their own screens. */
export type Rules = 'strict' | 'usual' | 'lifted';
const APART_NOTE = 'This command ran with reduced rights and was kept out of your other workspaces. Windows then refuses some programs a secure connection, which may be the problem here. npm, pip and git are not affected. The owner can lift "Keeping workspaces apart" for a while in Settings, under Safeguards.';
const MAX_LINE = 8000;                       // characters in one command line
const MAX_OUTPUT = 2 * 1024 * 1024;          // characters of output kept per run; the oldest is dropped
const MAX_READ = 256 * 1024;                 // characters handed out by one read, so a screen asks again for the rest
const MAX_RUNNING = 4;
const MAX_PROGRAMS = 8;                      // programs started by runProgram at the same time
const KEEP_FINISHED = 30;
const DEFAULT_LIMIT_MS = 10 * 60_000;
const MAX_LIMIT_MS = 2 * 60 * 60_000;
const PROGRAM_LIMIT_MS = 120_000;
const PROGRAM_OUTPUT = 200_000;
// The same names the engines are started without (see engines/supervisor.ts), and Atlas's own settings.
const SECRET = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|_PAT$|_DSN$|_AUTH$|DATABASE_URL|CONNECTION_?STRING)/i;

/** The owner's environment without anything that looks like a secret. Proxy settings stay: commands such as installers need them. */
export function commandEnv(more: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !SECRET.test(k) && !/^ATLAS_/i.test(k)) env[k] = v;
  return { ...env, ...more };
}

const sys32 = (name: string) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);

/** The shell program and its arguments. The owner's line is always exactly one argument. */
function shellFor(line: string): { program: string; args: string[]; verbatim?: boolean } {
  if (WIN) {
    const ps = sys32(path.join('WindowsPowerShell', 'v1.0', 'powershell.exe'));
    // PowerShell answers 1 for any failure. The added last line passes on the real exit code of the last program instead.
    if (fs.existsSync(ps)) return { program: ps, args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `${line}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }`] };
    // cmd.exe reads its own quoting: with /s it takes everything between the first and last quote as the line.
    return { program: sys32('cmd.exe'), args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { program: fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', args: ['-c', line] };
}

/** Ends a program and everything it started. */
function killTree(child: ChildProcess, stillRunning: () => boolean) {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;
  if (WIN) {
    execFile(sys32('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, err => {
      if (err && stillRunning()) { try { child.kill(); } catch { /* already gone */ } }
      void endOrphans(pid);
    });
    return;
  }
  // Elsewhere the command was started in its own group, so one signal reaches all of it.
  try { process.kill(-pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* already gone */ } }
  setTimeout(() => { if (stillRunning()) { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } } }, 2000).unref();
}
/**
 * Windows only. taskkill lists the programs first and ends them after, so a program started in that instant is
 * missed and left running with no parent. This ends anything that still names the ended program as its parent.
 * A process id can be given to a new program later, so only programs started before `before` are touched.
 */
export function endOrphans(parentPid: number, before = Date.now()): Promise<void> {
  return new Promise(resolve => {
    const ps = sys32(path.join('WindowsPowerShell', 'v1.0', 'powershell.exe'));
    if (!WIN || !Number.isInteger(parentPid) || parentPid <= 0 || !Number.isInteger(before) || !fs.existsSync(ps)) return resolve();
    // Built from two whole numbers only: nothing a person typed is in this line.
    const line = `$t = [DateTimeOffset]::FromUnixTimeMilliseconds(${before}).LocalDateTime; Get-CimInstance Win32_Process -Filter "ParentProcessId=${parentPid}" | Where-Object { $_.CreationDate -le $t } | ForEach-Object { & "$env:SystemRoot\\System32\\taskkill.exe" /PID $_.ProcessId /T /F } | Out-Null`;
    execFile(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', line], { windowsHide: true, timeout: 20_000 }, () => resolve());
  });
}
/** After the shell itself has ended: anything it left running in its group is ended too (not possible on Windows). */
function sweepGroup(child: ChildProcess) {
  if (!WIN && child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* nothing left */ } }
}

function limitMs(v: unknown, fallback: number): number {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 100 || v > MAX_LIMIT_MS) throw new TermError(400, 'The time limit must be between one second and two hours');
  return Math.round(v);
}

/** Files put beside a command in a folder of its own, the environment that points there, and which one to read afterwards. */
export type Beside = { files: Record<string, string>; env: (dir: string, env: Record<string, string>) => Record<string, string>; read: string };
/** Stop a command that has printed something like `after` and then nothing at all for `ms`: a test in it never ends. */
/** over: asked after `soon` of silence, with what was printed. true: nothing more can come, so it is stopped then. */
export type Quiet = { ms: number; after: RegExp; soon?: number; over?: (printed: string) => boolean };

/** A command that Atlas tries in a copy of the project (parts/trials.ts): where it runs, what it finds in its environment and what is typed. Its two ways of printing are kept apart. */
export type Trial = { dir: string; home: string; env?: Record<string, string>; input?: string; started?: (id: string) => void };
/** The beginning and the end of what came out one way: a program may print without end. */
type Way = { head: string; tail: string; n: number };
const WAY = 512 * 1024;
const fits = (w: Way, text: string) => { w.n += text.length; const room = WAY - w.head.length; if (room > 0) { w.head += text.slice(0, room); text = text.slice(room); } if (text) w.tail = (w.tail + text).slice(-WAY); };
const wayText = (w: Way) => w.head + (w.n > w.head.length + w.tail.length ? '\n[...]\n' : '') + w.tail;

type Live = RunInfo & {
  trial?: Trial; ways?: [Way, Way];
  beside?: Beside; laid?: string; left?: string;
  child: ChildProcess | null;          // null while a careful command's folder is still being made ready
  buf: string; base: number; ended: Promise<RunInfo>; done: (r: RunInfo) => void;
  stopAsked: boolean; timedOut: boolean; input: string[]; timer?: NodeJS.Timeout; late?: NodeJS.Timeout; quiet?: Quiet; silence?: NodeJS.Timeout;
};
const view = (r: Live): RunInfo => ({ id: r.id, workspaceId: r.workspaceId, command: r.command, startedAt: r.startedAt, endedAt: r.endedAt, exitCode: r.exitCode, state: r.state, userId: r.userId, careful: r.careful, how: r.how, note: r.note, ...(r.brain ? { brain: true } : {}) });
const realOr = (p: string) => { try { return fs.realpathSync(p); } catch { return p; } };
const samePath = (a: string, b: string) => (WIN || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Emits 'start', 'prepare' (a careful command's folder is being made ready, or is ready) and 'end' with the run (never with any output). */
export class Terminal extends EventEmitter {
  private d: { store: Store; workspaces: Workspaces; dataDir?: string };
  private runs = new Map<string, Live>();
  private programs = new Map<() => void, string>();        // and the workspace each runs in
  private careful: Careful | null;
  private undoing = new Set<string>();
  constructor(d: { store: Store; workspaces: Workspaces; dataDir?: string; guards?: Guards }) {
    super(); this.d = d;
    this.careful = d.dataDir ? new Careful({ store: d.store, dataDir: d.dataDir, fullGit: { busy: f => d.workspaces.fullGitBusy(f), idle: f => d.workspaces.fullGitIdle(f) } }) : null;
  }

  // ---------- careful commands (reduced rights; see confine.ts)

  carefulMode(): CarefulMode { const v = this.d.store.getSetting<unknown>('commands.careful', 'brains'); return CAREFUL_MODES.includes(v as CarefulMode) ? v as CarefulMode : 'brains'; }
  fullRights(): string[] { const v = this.d.store.getSetting<unknown>('commands.fullRights', []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
  /** Whether a command in this workspace should run with reduced rights, before asking whether this PC can. */
  wantsCareful(workspaceId: string, forBrain: boolean, rules: Rules = this.own()): boolean {
    if (rules === 'strict') return true;                                   // for a model on another PC, whatever was chosen for the owner's own
    if (forBrain && rules === 'lifted') return false;
    const mode = this.carefulMode();
    if (mode === 'off' || this.fullRights().includes(workspaceId)) return false;
    return mode === 'all' || forBrain;
  }
  /** Whether it really will: wanted, possible on this PC, and possible for this folder. */
  private carefulFor(w: Workspace, forBrain: boolean, rules: Rules): boolean {
    return !!this.careful && this.wantsCareful(w.id, forBrain, rules) && canConfine().can && this.careful.folderWhy(realOr(w.path)) === null;
  }
  /** Why reduced rights are not possible for this workspace, in plain words, or null when they are. */
  private carefulWhyNot(w: Workspace): string | null {
    if (!this.careful) return 'Careful commands are not possible here.';
    const c = canConfine();
    if (!c.can) return c.why ?? 'Careful commands are not possible on this PC.';
    return this.careful.folderWhy(realOr(w.path));
  }
  /**
   * The rights a command would get: 'reduced', 'full', or 'refused'. Refused only when Atlas runs as a service and
   * reduced rights are wanted but not possible: the service's own full rights are never used in their place.
   */
  rightsFor(w: Workspace, forBrain: boolean, rules: Rules = this.own()): { rights: 'reduced' | 'full' | 'refused'; why?: string } {
    if (this.carefulFor(w, forBrain, rules)) return { rights: 'reduced' };
    if (rules === 'strict') return { rights: 'refused', why: `This command was not run: a model on another PC asked for it, such commands always get reduced rights, and that is not possible here. ${this.carefulWhyNot(w) ?? ''} The owner of this PC can lift "Stricter rules for models on other PCs" in Settings, under Safeguards.`.replace(/\s+/g, ' ') };
    if (this.wantsCareful(w.id, forBrain, rules) && inServiceMode()) {
      return { rights: 'refused', why: `This command was not run: Atlas runs as a service here and cannot give it reduced rights. ${this.carefulWhyNot(w) ?? ''} If the owner accepts that, they can choose full rights for "${w.name}" on the Workspace screen.`.replace(/\s+/g, ' ') };
    }
    return { rights: 'full' };
  }
  /** The separate Chromium for a project's own browser tests, once the owner installed it (see chromium.ts): where it is, and the settings that tell test programs so. */
  browser: () => { dir: string; env: Record<string, string> } | null = () => null;

  /** For the owner's approval: the rights a brain's command would get in this workspace right now. */
  rightsNow(workspaceId: string, rules: Rules = this.own()): 'reduced' | 'full' | 'refused' {
    try { return this.rightsFor(this.d.workspaces.get(workspaceId), true, rules).rights; } catch { return 'full'; }
  }
  /** For work the owner's own tools start: the owner may have lifted reduced rights. */
  private own(): Rules { return this.d.guards?.lifted('careful') ? 'lifted' : 'usual'; }
  /** Windows: is a careful command kept out of the other workspaces? With only one workspace there is nothing to keep it out of. */
  private apart(lifted = this.d.guards?.lifted('apart') === true): boolean { return !lifted && this.d.workspaces.list().length > 1; }

  // ---------- Atlas's own git calls in workspaces where reduced-rights commands have run (see workspace.ts)

  /** Careful programs running now, by workspace id (careful commands are counted from this.runs). */
  private carefulPrograms = new Map<() => void, string>();
  /** Confined git calls running now, by workspace id. */
  private confinedGit = new Map<string, number>();
  /**
   * Workspaces where Atlas is sending or getting the latest through its private copy of the history. Nothing with
   * reduced rights may start in that folder, or in a folder inside or around it, until it ends; the confined steps
   * of that work itself carry the token.
   */
  private relayLocks = new Map<string, { done: Promise<void>; token: object }>();
  /** How many of Atlas's own git calls ran with reduced rights (for tests and the record). */
  gitConfinedCalls = 0;
  /** How many times Atlas sent or got the latest through its private copy in a marked workspace (for tests and the record). */
  gitRelayCalls = 0;

  /** The workspace this folder is, or is inside (the closest one). */
  private workspaceOf(cwd: string): (Workspace & { exists: boolean }) | undefined {
    const real = realNative(cwd);
    return this.d.workspaces.list().map(w => ({ w, r: realNative(w.path) })).filter(x => x.w.exists && insideFolder(real, x.r)).sort((x, y) => y.r.length - x.r.length)[0]?.w;
  }
  /** This workspace and every workspace whose folder is inside or around its folder: a command in any of them can change the others' files. */
  private related(w: Workspace): Set<string> {
    const real = realNative(w.path);
    return new Set([w.id, ...this.d.workspaces.list().filter(x => x.exists && overlapping(real, realNative(x.path))).map(x => x.id)]);
  }
  /** A command has run with reduced rights in the workspace this folder belongs to: its version history is no longer trusted. */
  marked(cwd: string): boolean {
    if (!this.careful) return false;
    const m = new Set(this.careful.marked());
    const real = realNative(cwd);
    // A careful command is being made ready here for the first time: Atlas's own git waits for it, with reduced rights.
    if (this.careful.startingIn(real)) return true;
    // Also by folder: a folder that was marked once stays untrusted, whatever workspace it is in now, and so does a folder around it.
    if (this.careful.markedFolders().some(f => overlapping(real, f))) return true;
    if (!m.size) return false;
    return this.d.workspaces.list().some(w => m.has(w.id) && insideFolder(real, realNative(w.path)));
  }
  private busyIn(ids: Set<string>): boolean {
    if ([...this.runs.values()].some(r => r.state === 'running' && r.careful && ids.has(r.workspaceId))) return true;
    if ([...this.carefulPrograms.values()].some(id => ids.has(id))) return true;
    return [...this.confinedGit.entries()].some(([id, n]) => n > 0 && ids.has(id));
  }
  /** This workspace and those inside or around it, by id. */
  around(id: string): Set<string> { const w = this.d.workspaces.list().find(x => x.id === id); return w ? this.related(w) : new Set([id]); }
  /** Does any command or program run in one of these workspaces now, whatever its rights? */
  working(ids: Set<string>): boolean { return [...this.runs.values()].some(r => r.state === 'running' && ids.has(r.workspaceId)) || [...this.programs.values()].some(id => ids.has(id)); }
  /** Is a reduced-rights command, program or git call running (or waiting to start) in this folder's workspace, or in one inside or around it? */
  busy(cwd: string): boolean {
    const w = this.workspaceOf(cwd);
    return !!w && this.busyIn(this.related(w));
  }
  /**
   * Runs fn (sending or getting the latest) while nothing with reduced rights can start in this folder's workspace or
   * in one inside or around it. fn is given a token for its own confined git calls. Null when something runs there now.
   */
  exclusive<T>(cwd: string, fn: (token: object) => Promise<T>): Promise<T> | null {
    const w = this.workspaceOf(cwd);
    if (!w) return null;
    const ids = this.related(w);
    if (this.busyIn(ids) || [...ids].some(id => this.relayLocks.has(id))) return null;
    let release!: () => void;
    const token = {};
    this.relayLocks.set(w.id, { done: new Promise<void>(r => { release = r; }), token });
    this.gitRelayCalls++;
    let out: Promise<T>;
    try { out = fn(token); } catch (e) { out = Promise.reject(e); }
    void out.catch(() => undefined).finally(() => { if (this.relayLocks.get(w.id)?.token === token) this.relayLocks.delete(w.id); release(); });
    return out;
  }
  /** Waits while Atlas sends or gets the latest in this workspace, or in one inside or around it (except the work that holds `token`). */
  private async afterRelay(workspaceId: string, waiting?: () => void, token?: object) {
    let told = false;
    for (;;) {
      let w: Workspace;
      try { w = this.d.workspaces.get(workspaceId); } catch { return; }
      const ids = this.related(w);
      const lock = [...this.relayLocks.entries()].find(([id, l]) => ids.has(id) && l.token !== token)?.[1];
      if (!lock) return;
      if (!told && waiting) { waiting(); told = true; }
      await lock.done;
    }
  }
  /**
   * Runs one of Atlas's own git calls with reduced rights. Never with full rights: when that is not possible, `refused`
   * says why. With `out`, what git prints is written to that open file, up to `max` bytes (`tooBig` when it was more).
   */
  async runGit(cwd: string, program: string, args: string[], o: { timeout: number; env: Record<string, string>; token?: object; out?: { fd: number; max: number } }): Promise<{ code: number | null; stdout: string; stderr: string; refused?: string; tooBig?: boolean }> {
    const w = this.workspaceOf(cwd);
    if (!w) return { code: null, stdout: '', stderr: '', refused: 'this folder is not a workspace' };
    this.confinedGit.set(w.id, (this.confinedGit.get(w.id) ?? 0) + 1);
    try {
      try { this.checkPlace(w); } catch (e) { return { code: null, stdout: '', stderr: '', refused: (e as Error).message }; }
      const why = this.carefulWhyNot(w);
      if (why) return { code: null, stdout: '', stderr: '', refused: why };
      let child: ChildProcess, where: string;
      try {
        await this.afterRelay(w.id, undefined, o.token);
        const ready = await this.careful!.prepare(w, () => { /* the first time only */ });
        where = path.join(ready.folder, path.relative(realNative(w.path), realNative(cwd)));
        const plan = confine({ program, args, cwd: where, env: { ...commandEnv(), ...o.env }, workspace: ready.folder, scratch: realOr(ready.scratch), dataDir: realOr(this.d.dataDir!), launcher: ready.launcher, outside: this.apart(false) ? ready.outside : undefined });
        child = spawn(plan.program, plan.args, { cwd: where, env: plan.env, shell: false, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) { return { code: null, stdout: '', stderr: '', refused: `Atlas could not set up reduced rights for it: ${(e as Error).message}` }; }
      this.gitConfinedCalls++;
      return await new Promise(resolve => {
        let stdout = '', stderr = '', live = true, written = 0, tooBig = false, writeFailed = '';
        const outDec = new StringDecoder('utf8'), errDec = new StringDecoder('utf8');
        child.stdout!.on('data', (b: Buffer) => {
          if (!o.out) { if (stdout.length < 8 * 1024 * 1024) stdout += outDec.write(b); return; }
          if (tooBig || writeFailed) return;
          written += b.length;
          if (written > o.out.max) { tooBig = true; killTree(child, () => live); return; }
          try { for (let at = 0; at < b.length;) at += fs.writeSync(o.out.fd, b, at, b.length - at); } catch (e) { writeFailed = (e as Error).message; killTree(child, () => live); }
        });
        child.stderr!.on('data', (b: Buffer) => { if (stderr.length < 64 * 1024) stderr += errDec.write(b); });
        const timer = setTimeout(() => { killTree(child, () => live); stderr += '\nGit took too long and was stopped.'; }, o.timeout);
        const end = (code: number | null, problem?: string) => {
          if (!live) return; live = false; clearTimeout(timer);
          if (problem) return resolve({ code: null, stdout: '', stderr: '', refused: problem });
          if (writeFailed) return resolve({ code: null, stdout: '', stderr: `Atlas could not write what git sent: ${writeFailed}` });
          resolve({ code: tooBig ? null : code, stdout, stderr, ...(tooBig ? { tooBig } : {}) });
        };
        child.once('error', err => end(null, `Atlas could not start git with reduced rights: ${err.message}`));
        child.once('close', code => end(code));
      });
    } finally {
      const n = (this.confinedGit.get(w.id) ?? 1) - 1;
      if (n > 0) this.confinedGit.set(w.id, n); else this.confinedGit.delete(w.id);
    }
  }
  /** A new file in this workspace's scratch folder for Atlas to write into (see Careful.freshScratchFile). The folders are made ready first. */
  async scratchFile(cwd: string, prefix: string): Promise<{ file: string; fd: number }> {
    const w = this.workspaceOf(cwd);
    if (!w || !this.careful) throw new Error('this folder is not a workspace');
    this.checkPlace(w);
    const why = this.carefulWhyNot(w);
    if (why) throw new Error(why);
    await this.careful.prepare(w, () => { /* the first time only */ });
    return this.careful.freshScratchFile(w.id, prefix);
  }

  /** The workspace folder must still be the folder that was checked when it was added: not moved, and not replaced by a link. */
  private checkPlace(w: Workspace) {
    let real: string;
    try { real = fs.realpathSync(w.path); } catch { throw new TermError(404, `The folder ${w.path} is no longer there`); }
    if (!samePath(real, w.path)) throw new TermError(409, `The folder of "${w.name}" is no longer the folder that was added: it was moved or replaced by a link. Remove the workspace and add it again.`);
  }
  /** For the Commands screen: the setting, whether this PC can do it and, if not, why in plain words. */
  carefulInfo() {
    const c = canConfine();
    const can = c.can && !!this.careful;
    const full = new Set(this.fullRights());
    const notPossible = this.careful ? this.d.workspaces.list().filter(w => w.exists && w.write && !full.has(w.id)).map(w => ({ workspaceId: w.id, why: this.careful!.folderWhy(realOr(w.path)) })).filter((x): x is { workspaceId: string; why: string } => !!x.why) : [];
    return { mode: this.carefulMode(), can, how: c.how, why: can ? null : (this.careful ? c.why ?? 'Careful commands are not possible on this PC.' : 'Careful commands are not possible here.'), fullRights: [...full], notPossible };
  }
  /** Changes the setting ({ mode }) or one workspace's choice ({ workspaceId, fullRights }). Answers what changed, in plain words. */
  setCareful(b: { mode?: unknown; workspaceId?: unknown; fullRights?: unknown }): string {
    if (b.mode !== undefined) {
      if (!CAREFUL_MODES.includes(b.mode as CarefulMode)) throw new TermError(400, 'Choose brains, all or off');
      this.d.store.setSetting('commands.careful', b.mode);
      this.sweep();
      return b.mode === 'off' ? 'Careful commands were turned off: every command runs with full rights' : b.mode === 'all' ? 'Every command now runs with reduced rights, also the ones the owner types' : 'Commands a brain asks for now run with reduced rights';
    }
    if (typeof b.workspaceId !== 'string') throw new TermError(400, 'Choose a workspace');
    if (typeof b.fullRights !== 'boolean') throw new TermError(400, 'Yes or no is needed');
    const w = this.d.workspaces.get(b.workspaceId);
    const known = new Set(this.d.workspaces.list().map(x => x.id));
    const next = this.fullRights().filter(id => id !== w.id && known.has(id));
    if (b.fullRights) next.push(w.id);
    this.d.store.setSetting('commands.fullRights', next);
    this.sweep();
    return b.fullRights ? `Commands in "${w.name}" now run with full rights` : `Commands a brain asks for in "${w.name}" now run with reduced rights again`;
  }
  /** Folders made ready for careful commands that no longer need it are put back the way they were. */
  private sweep() {
    if (!this.careful) return;
    const mode = this.carefulMode(), full = new Set(this.fullRights()), on = new Set(this.ids());
    const live = new Map(this.d.workspaces.list().map(w => [w.id, w]));
    this.careful.forgetMarks(new Set(live.keys()));             // a removed workspace is forgotten, mark and all
    const marked = new Set(this.careful.marked());
    for (const id of Object.keys(this.careful.prepared())) {
      const w = live.get(id);
      // A marked workspace keeps its folder ready while it exists: Atlas's own git calls there run with reduced rights and need it.
      const keep = !!w && w.exists && w.write && (marked.has(id) || (mode !== 'off' && on.has(id) && !full.has(id)));
      if (keep || this.undoing.has(id)) continue;
      this.undoing.add(id);
      this.careful.undo(id).catch(e => log('terminal', 'could not put a workspace folder back after careful commands: ' + (e as Error).message)).finally(() => this.undoing.delete(id));
    }
  }
  /** Waits for folder changes still under way (for tests and for closing). */
  settle(): Promise<void> { return this.careful ? this.careful.settle() : Promise.resolve(); }

  // ---------- where commands may be run

  private ids(): string[] { const v = this.d.store.getSetting<unknown>('terminal.workspaces', []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
  /** Commands may be run here: the owner turned it on, the folder is still a workspace, and changes are allowed in it. */
  allowed(workspaceId: unknown): boolean {
    if (typeof workspaceId !== 'string' || !this.ids().includes(workspaceId)) return false;
    try { if (this.d.workspaces.get(workspaceId).write === true) return true; } catch { /* no longer a workspace */ }
    this.forget(workspaceId);          // set to look only, or removed: the permission is gone for good, not just hidden
    return false;
  }
  private forget(id: string) { this.d.store.setSetting('terminal.workspaces', this.ids().filter(x => x !== id)); this.sweep(); }
  /** Every workspace, with whether commands may be run in it. */
  where() {
    for (const id of this.ids()) this.allowed(id);          // drops permissions for folders that became look only
    this.sweep();                                           // and puts back folders of workspaces that were removed
    const on = new Set(this.ids());
    return this.d.workspaces.list().map(w => ({ id: w.id, name: w.name, write: w.write, allowed: on.has(w.id) && w.write && w.exists }));
  }
  setAllowed(workspaceId: unknown, allow: unknown) {
    if (typeof workspaceId !== 'string') throw new TermError(400, 'Choose a workspace');
    if (typeof allow !== 'boolean') throw new TermError(400, 'Yes or no is needed');
    const known = new Set(this.d.workspaces.list().map(w => w.id));
    if (allow) {
      const w = this.d.workspaces.get(workspaceId);
      if (!w.write) throw new TermError(403, `"${w.name}" is set to look only. Allow changes for this workspace first.`);
    }
    // Workspaces that were removed are forgotten here too.
    const next = this.ids().filter(id => id !== workspaceId && known.has(id));
    if (allow) next.push(workspaceId);
    this.d.store.setSetting('terminal.workspaces', next);
    this.sweep();
  }
  private need(workspaceId: unknown): Workspace {
    if (typeof workspaceId !== 'string') throw new TermError(400, 'Choose a workspace');
    const w = this.d.workspaces.get(workspaceId);
    if (!w.write) throw new TermError(403, `"${w.name}" is set to look only, so no commands are run there.`);
    if (!this.ids().includes(w.id)) throw new TermError(403, `Running commands is not turned on for "${w.name}". The owner can turn it on in the Workspace screen.`);
    this.checkPlace(w);
    return w;
  }

  // ---------- running a command line

  private get(id: unknown): Live { const r = typeof id === 'string' ? this.runs.get(id) : undefined; if (!r) throw new TermError(404, 'That command is no longer in the list'); return r; }
  info(id: string): RunInfo { return view(this.get(id)); }
  list(): RunInfo[] { return [...this.runs.values()].map(view).reverse(); }
  running(): number { let n = 0; for (const r of this.runs.values()) if (r.state === 'running') n++; return n; }

  /**
   * Starts a command line. `forBrain` says it was asked for by a brain (the run_command tool): with the usual
   * setting those run with reduced rights. A careful command whose workspace folder must first be made ready
   * is already 'running' (and can be stopped or sent text) while that happens.
   */
  start(workspaceId: unknown, commandLine: unknown, o: { userId: string; timeoutMs?: number; forBrain?: boolean; strict?: Rules; apartLifted?: boolean; quiet?: Quiet; beside?: Beside; trial?: Trial }): RunInfo {
    const w = this.need(workspaceId);
    if (typeof commandLine !== 'string' || !commandLine.trim()) throw new TermError(400, 'Type a command');
    if (commandLine.length > MAX_LINE) throw new TermError(400, `A command can be up to ${MAX_LINE.toLocaleString('en-US')} characters long`);
    if (commandLine.includes('\0')) throw new TermError(400, 'That command has a character in it that cannot be used');
    const ms = limitMs(o.timeoutMs, DEFAULT_LIMIT_MS);
    if (this.running() >= MAX_RUNNING) throw new TermError(429, `${MAX_RUNNING} commands are already running. Wait for one to end, or stop one.`);
    const sh = shellFor(commandLine);
    if (o.trial && ![...this.trials].some(d => o.trial!.dir.startsWith(d + path.sep))) throw new TermError(400, 'Choose a workspace');      // only a folder that trialFolder made
    const rights = this.rightsFor(w, o.forBrain === true, o.strict);
    if (rights.rights === 'refused') throw new TermError(403, rights.why!);
    const careful = rights.rights === 'reduced';

    let done!: (r: RunInfo) => void;
    const run: Live = { id: crypto.randomBytes(6).toString('hex'), workspaceId: w.id, command: commandLine, startedAt: Date.now(), endedAt: null, exitCode: null, state: 'running', userId: String(o.userId).slice(0, 80), ...(o.forBrain ? { brain: true } : {}),
      careful, how: careful ? canConfine().how : 'none', note: null,
      child: null, buf: '', base: 0, beside: o.beside, ended: new Promise<RunInfo>(res => { done = res; }), done: r => done(r), stopAsked: false, timedOut: false, input: [], quiet: o.quiet, trial: o.trial, ways: o.trial ? [{ head: '', tail: '', n: 0 }, { head: '', tail: '', n: 0 }] : undefined };

    if (!careful) {
      let child: ChildProcess;
      try {
        const env = this.lay(run, commandEnv({ ...this.browser()?.env, ...run.trial?.env }), os.tmpdir());
        child = spawn(sh.program, sh.args, { cwd: run.trial?.dir ?? fs.realpathSync(w.path), env, shell: false, windowsHide: true, detached: !WIN, windowsVerbatimArguments: sh.verbatim === true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) { throw new TermError(500, `The command could not be started: ${(e as Error).message}`); }
      this.runs.set(run.id, run);
      this.attach(run, child, ms, 'The command could not be started');
      this.emit('start', view(run));
      return view(run);
    }

    this.runs.set(run.id, run);
    this.emit('start', view(run));
    void this.startCareful(run, w, sh, ms, o.strict === 'strict' ? false : o.apartLifted, o.strict === 'strict');
    return view(run);
  }

  /** Makes the folders ready, then starts the command confined. Never starts it with full rights instead. */
  /** noNetwork: for a model on another PC, so that what the command can read cannot be sent anywhere by the command itself. */
  private async startCareful(run: Live, w: Workspace, sh: { program: string; args: string[]; verbatim?: boolean }, ms: number, apartLifted?: boolean, noNetwork = false) {
    let child: ChildProcess;
    try {
      await this.afterRelay(w.id, () => { run.note = WAITING_NOTE; this.emit('prepare', view(run)); });
      if (run.state !== 'running') return;                     // stopped while waiting
      const ready = await this.careful!.prepare(w, () => { run.note = PREPARING_NOTE; this.emit('prepare', view(run)); }, () => { run.note = WAITING_NOTE; this.emit('prepare', view(run)); });
      if (run.state !== 'running') return;                     // stopped while the folder was made ready
      if (run.note === PREPARING_NOTE || run.note === WAITING_NOTE) { run.note = null; this.emit('prepare', view(run)); }
      const cwd = run.trial?.dir ?? ready.folder;
      const c = confine({ program: sh.program, args: sh.args, cwd, env: this.lay(run, commandEnv({ ...this.browser()?.env, ...run.trial?.env }), this.careful!.ownScratch(w.id)), show: this.browser()?.dir, workspace: ready.folder, lookOnly: !!run.trial, home: run.trial?.home, scratch: realOr(ready.scratch), dataDir: realOr(this.d.dataDir!), verbatim: sh.verbatim, launcher: ready.launcher, outside: this.apart(apartLifted) ? ready.outside : undefined, noNetwork }, run.how);
      child = spawn(c.program, c.args, { cwd, env: c.env, shell: false, windowsHide: true, detached: !WIN, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      this.finish(run, null, `The command was not run, because Atlas could not set up reduced rights for it: ${(e as Error).message}`);
      return;
    }
    this.attach(run, child, ms, 'The command was not run, because Atlas could not start it with reduced rights');
  }

  /** Files a command needs beside it, in a new folder of its own (see watching.ts), and the environment that points to them. */
  private lay(run: Live, env: Record<string, string>, under: string): Record<string, string> {
    if (!run.beside) return env;
    const dir = fs.mkdtempSync(path.join(under, 'beside-'));
    for (const [name, text] of Object.entries(run.beside.files)) fs.writeFileSync(path.join(dir, name), text, { flag: 'wx' });
    run.laid = dir; return run.beside.env(dir, env);
  }
  /** What the command left in one of those files. A link put in its place is not followed. The folder is thrown away with it. */
  private takeUp(run: Live) {
    if (!run.laid) return;
    try {
      const f = path.join(run.laid, run.beside!.read), st = fs.lstatSync(f);
      if (st.isFile() && !fs.lstatSync(run.laid).isSymbolicLink() && st.nlink === 1) {
        const fd = fs.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); try { const b = Buffer.alloc(Math.min(st.size, 4_000_000)); run.left = b.subarray(0, fs.readSync(fd, b, 0, b.length, 0)).toString('utf8'); } finally { fs.closeSync(fd); }
      }
    } catch { /* nothing was seen */ }
    try { fs.rmSync(run.laid, { recursive: true, force: true }); } catch { /* swept with the scratch folder */ }
    run.laid = undefined;
  }
  /** What was left in the file beside a command that has ended. */
  leftBeside(id: string): string { return this.get(id).left ?? ''; }

  private add(run: Live, text: string) {
    if (!text) return;
    run.buf += text;
    // Each new piece of output starts the wait for silence again. Only what came last is looked at, so that long output costs nothing.
    if (run.quiet && run.child && (run.silence || run.quiet.after.test(run.buf.slice(-text.length - 400)))) {
      clearTimeout(run.silence);
      const { ms, soon = ms, over } = run.quiet, end = () => { run.timedOut = true; killTree(run.child!, () => run.state === 'running'); };
      const isOver = () => { try { return over!(run.buf); } catch { return false; } };
      run.silence = !over || soon >= ms ? setTimeout(end, ms) : setTimeout(() => { if (isOver()) end(); else run.silence = setTimeout(end, ms - soon); }, soon);
    }
    if (run.buf.length > MAX_OUTPUT) { const cut = run.buf.length - Math.floor(MAX_OUTPUT * 0.9); run.buf = run.buf.slice(cut); run.base += cut; }
  }

  private attach(run: Live, child: ChildProcess, ms: number, cannot: string) {
    run.child = child;
    run.timer = setTimeout(() => { run.timedOut = true; killTree(child, () => run.state === 'running'); }, ms);
    for (const [i, stream] of [child.stdout!, child.stderr!].entries()) { const dec = new StringDecoder('utf8'); stream.on('data', (b: Buffer) => { if (run.state !== 'running') return; const text = dec.write(b); this.add(run, text); if (run.ways) fits(run.ways[i], text); }); stream.on('error', () => { /* a closed pipe */ }); }
    child.stdin!.on('error', () => { /* the command stopped reading */ });
    for (const text of run.input.splice(0)) child.stdin!.write(text);   // sent while the folder was made ready
    // Nobody sits at a trial: what is typed is all there is, and then the input ends.
    if (run.trial) child.stdin!.end(run.trial.input ?? '');
    child.once('error', err => this.finish(run, null, `${cannot}: ${err.message}`));
    // 'close' comes when the last of the output has arrived. Something left running in the background can hold
    // the output open for ever, so after the shell itself has ended we wait only a moment for it.
    child.once('exit', code => { sweepGroup(child); run.late = setTimeout(() => this.finish(run, code), 400); });
    child.once('close', code => this.finish(run, code));
  }

  private finish(run: Live, code: number | null, problem?: string) {
    if (run.state !== 'running') return;
    clearTimeout(run.timer); clearTimeout(run.late); clearTimeout(run.silence); run.quiet = undefined;
    if (problem) this.add(run, `\n${problem}\n`);
    run.endedAt = Date.now();
    run.state = run.timedOut ? 'timed-out' : run.stopAsked ? 'stopped' : code === 0 ? 'done' : 'failed';
    run.exitCode = run.state === 'done' || run.state === 'failed' ? code : null;
    run.note = run.careful && run.state === 'failed' && run.exitCode !== null ? (NO_SECURE.test(run.buf) ? APART_NOTE : CAREFUL_NOTE) : null;
    this.takeUp(run);
    const c = run.child;
    c?.stdout?.destroy(); c?.stderr?.destroy(); c?.stdin?.destroy();
    this.prune();
    this.emit('end', view(run));
    run.done(view(run));
  }
  private prune() {
    const finished = [...this.runs.values()].filter(r => r.state !== 'running');
    for (const r of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) this.runs.delete(r.id);
  }

  /** Resolves when the command has ended, however it ended. */
  wait(id: string): Promise<RunInfo> { return this.get(id).ended; }

  /** Output from a character position on, for a screen that asks "what is new since N". */
  read(id: string, from: unknown = 0) {
    const r = this.get(id);
    const total = r.base + r.buf.length;
    const asked = typeof from === 'number' && Number.isFinite(from) && from > 0 ? Math.floor(from) : 0;
    const start = Math.min(Math.max(asked, r.base), total);
    const text = r.buf.slice(start - r.base, start - r.base + MAX_READ);
    // `missed` says that older output had already been dropped, so `from` is where this text really begins.
    return { ...view(r), from: start, text, next: start + text.length, total, missed: asked < r.base };
  }
  /** The last part of what a command printed. */
  tail(id: string, chars: number): string { return this.get(id).buf.slice(-chars); }

  /** What a trial printed so far, the ordinary output and the errors apart, and how long each was. */
  printed(id: string): { out: string; err: string; outAll: number; errAll: number } { const w = this.get(id).ways; return w ? { out: wayText(w[0]), err: wayText(w[1]), outAll: w[0].n, errAll: w[1].n } : { out: '', err: '', outAll: 0, errAll: 0 }; }
  private trials = new Set<string>();
  /** A new folder for a copy of this workspace, where its commands may work. Whoever asked for it gives it back with trialOver. */
  async trialFolder(workspaceId: string, rules: Rules): Promise<string> {
    const w = this.need(workspaceId), r = this.rightsFor(w, true, rules); if (r.rights === 'refused') throw new TermError(403, r.why!);
    if (!this.careful) throw new TermError(400, 'Careful commands are not possible here.');
    await this.afterRelay(w.id);
    const dir = await this.careful.trialFolder(w, r.rights === 'reduced'); this.trials.add(dir); return dir;
  }
  trialOver(dir: string) { this.trials.delete(dir); }
  oldTrials(): string[] { return this.careful?.oldTrials().filter(d => !this.trials.has(d)) ?? []; }

  /** Sends text to a running command's input, exactly as given (end it with a new line to answer a question). */
  write(id: string, text: unknown) {
    const r = this.get(id);
    if (typeof text !== 'string' || !text || text.length > MAX_LINE || text.includes('\0')) throw new TermError(400, `Text of up to ${MAX_LINE.toLocaleString('en-US')} characters is needed`);
    if (r.state === 'running' && !r.child) { r.input.push(text); return; }     // still getting ready: sent once it starts
    if (r.state !== 'running' || !r.child?.stdin || r.child.stdin.destroyed) throw new TermError(409, 'That command has already ended');
    r.child.stdin.write(text);
  }

  /** Ends a command and everything it started. Resolves when it is gone. */
  stop(id: string): Promise<RunInfo> {
    const r = this.get(id);
    if (r.state === 'running') {
      r.stopAsked = true;
      if (r.child) killTree(r.child, () => r.state === 'running'); else this.finish(r, null);
    }
    return r.ended;
  }
  async stopAll() {
    for (const end of [...this.programs.keys()]) end();
    await Promise.all([...this.runs.values()].filter(r => r.state === 'running').map(r => this.stop(r.id)));
  }

  // ---------- running one program, with no shell (for tools the owner defines)

  /**
   * Starts ONE program with a list of arguments. No shell reads them, so nothing in an argument can start anything else.
   * Programs started this way are started for a brain (own tools), so with the usual setting they run with reduced rights.
   */
  runProgram(workspaceId: unknown, program: unknown, args: unknown, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ProgramResult> {
    return new Promise((resolve, reject) => {
      const w = this.need(workspaceId);
      if (typeof program !== 'string' || !program.trim() || program.length > 1024 || program.includes('\0')) throw new TermError(400, 'The name of a program is needed');
      if (!Array.isArray(args) || args.length > 200 || args.some(a => typeof a !== 'string' || a.includes('\0')) || args.join(' ').length > 30_000) throw new TermError(400, 'The arguments must be a list of pieces of text');
      const ms = limitMs(o.timeoutMs, PROGRAM_LIMIT_MS);
      if (o.signal?.aborted) return resolve({ exitCode: null, output: '', state: 'stopped' });
      if (this.programs.size >= MAX_PROGRAMS) throw new TermError(429, 'Too many programs are running at once. Wait for one to end.');
      const rights = this.rightsFor(w, true);
      if (rights.rights === 'refused') throw new TermError(403, rights.why!);
      const careful = rights.rights === 'reduced';
      const name = program.slice(0, 80);

      let child: ChildProcess | null = null;
      let output = '', over = false, live = true, why: 'stopped' | 'timed-out' | null = null;
      let late: NodeJS.Timeout | undefined, timer: NodeJS.Timeout | undefined;
      const end = (reason: 'stopped' | 'timed-out') => { if (live && !why) { why = reason; if (child) { const c = child; killTree(c, () => live); } else finish(null); } };
      const stopNow = () => end('stopped');
      const finish = (code: number | null, problem?: NodeJS.ErrnoException | string) => {
        if (!live) return;
        live = false; clearTimeout(timer); clearTimeout(late);
        o.signal?.removeEventListener('abort', stopNow); this.programs.delete(stopNow); this.carefulPrograms.delete(stopNow);
        child?.stdout?.destroy(); child?.stderr?.destroy();
        if (typeof problem === 'string') return reject(new TermError(500, problem));
        if (problem) return reject(new TermError(400, problem.code === 'ENOENT' ? `The program "${name}" was not found on this PC.` : `The program "${name}" could not be started: ${problem.message}`));
        if (over) output = '[The earlier output was left out because it is too long.]\n' + output;
        const state = why ?? (code === 0 ? 'done' : 'failed');
        const exitCode = why ? null : code;
        if (careful && state === 'failed' && exitCode !== null) { const note = NO_SECURE.test(output) ? APART_NOTE : CAREFUL_NOTE; output += (output && !output.endsWith('\n') ? '\n' : '') + note + '\n'; return resolve({ exitCode, output, state, careful, note }); }
        resolve({ exitCode, output, state, careful });
      };
      const attach = (c: ChildProcess, cannot?: string) => {
        child = c;
        timer = setTimeout(() => end('timed-out'), ms);
        for (const stream of [c.stdout!, c.stderr!]) {
          const dec = new StringDecoder('utf8');
          stream.on('data', (b: Buffer) => { output += dec.write(b); if (output.length > PROGRAM_OUTPUT) { output = output.slice(-PROGRAM_OUTPUT); over = true; } });
          stream.on('error', () => { /* a closed pipe */ });
        }
        c.once('error', err => finish(null, cannot ? `${cannot}: ${err.message}` : err));
        c.once('exit', code => { sweepGroup(c); late = setTimeout(() => finish(code), 400); });
        c.once('close', code => finish(code));
      };
      this.programs.set(stopNow, w.id);
      if (careful) this.carefulPrograms.set(stopNow, w.id);
      o.signal?.addEventListener('abort', stopNow);

      if (!careful) {
        try { attach(spawn(program, args as string[], { cwd: fs.realpathSync(w.path), env: commandEnv(), shell: false, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] })); }
        catch (e) { this.programs.delete(stopNow); this.carefulPrograms.delete(stopNow); o.signal?.removeEventListener('abort', stopNow); throw new TermError(400, `The program "${name}" could not be started: ${(e as Error).message}`); }
        return;
      }
      // Careful: the folders are made ready first. If that or the start fails, the program is not run at all.
      void (async () => {
        let c: ChildProcess;
        try {
          await this.afterRelay(w.id);
          if (!live) return;
          const ready = await this.careful!.prepare(w, () => { /* the screen hears of it through the command list */ });
          if (!live) return;
          const cwd = ready.folder;
          const plan = confine({ program, args: args as string[], cwd, env: commandEnv(), workspace: cwd, scratch: realOr(ready.scratch), dataDir: realOr(this.d.dataDir!), launcher: ready.launcher, outside: this.apart() ? ready.outside : undefined });
          c = spawn(plan.program, plan.args, { cwd, env: plan.env, shell: false, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return finish(null, e as NodeJS.ErrnoException);
          return finish(null, `The program "${name}" was not run, because Atlas could not set up reduced rights for it: ${(e as Error).message}`);
        }
        attach(c, `The program "${name}" was not run, because Atlas could not start it with reduced rights`);
      })();
    });
  }
}
