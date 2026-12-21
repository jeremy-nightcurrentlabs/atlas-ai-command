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
import path from 'node:path';
import type { Store } from './store.ts';
import type { Workspace, Workspaces } from './workspace.ts';

export type RunState = 'running' | 'done' | 'failed' | 'stopped' | 'timed-out';
export type RunInfo = { id: string; workspaceId: string; command: string; startedAt: number; endedAt: number | null; exitCode: number | null; state: RunState; userId: string };
export type ProgramResult = { exitCode: number | null; output: string; state: Exclude<RunState, 'running'> };

class TermError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export const TERMINAL_NOTE = 'This runs commands and shows what they print. It is not a full terminal: programs that take over the whole window, such as text editors, menus and pagers, will not work here. A command that asks a question can be sent a line of text.';

const WIN = process.platform === 'win32';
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
export function commandEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !SECRET.test(k) && !/^ATLAS_/i.test(k)) env[k] = v;
  return env;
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

type Live = RunInfo & { child: ChildProcess; buf: string; base: number; ended: Promise<RunInfo>; stopAsked: boolean; timedOut: boolean };
const view = (r: Live): RunInfo => ({ id: r.id, workspaceId: r.workspaceId, command: r.command, startedAt: r.startedAt, endedAt: r.endedAt, exitCode: r.exitCode, state: r.state, userId: r.userId });

/** Emits 'start' and 'end' with the run (never with any output). */
export class Terminal extends EventEmitter {
  private d: { store: Store; workspaces: Workspaces };
  private runs = new Map<string, Live>();
  private programs = new Set<() => void>();
  constructor(d: { store: Store; workspaces: Workspaces }) { super(); this.d = d; }

  // ---------- where commands may be run

  private ids(): string[] { const v = this.d.store.getSetting<unknown>('terminal.workspaces', []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
  /** Commands may be run here: the owner turned it on, the folder is still a workspace, and changes are allowed in it. */
  allowed(workspaceId: unknown): boolean {
    if (typeof workspaceId !== 'string' || !this.ids().includes(workspaceId)) return false;
    try { if (this.d.workspaces.get(workspaceId).write === true) return true; } catch { /* no longer a workspace */ }
    this.forget(workspaceId);          // set to look only, or removed: the permission is gone for good, not just hidden
    return false;
  }
  private forget(id: string) { this.d.store.setSetting('terminal.workspaces', this.ids().filter(x => x !== id));
  }
  /** Every workspace, with whether commands may be run in it. */
  where() {
    for (const id of this.ids()) this.allowed(id);          // drops permissions for folders that became look only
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
  }
  private need(workspaceId: unknown): Workspace {
    if (typeof workspaceId !== 'string') throw new TermError(400, 'Choose a workspace');
    const w = this.d.workspaces.get(workspaceId);
    if (!w.write) throw new TermError(403, `"${w.name}" is set to look only, so no commands are run there.`);
    if (!this.ids().includes(w.id)) throw new TermError(403, `Running commands is not turned on for "${w.name}". The owner can turn it on in the Workspace screen.`);
    return w;
  }

  // ---------- running a command line

  private get(id: unknown): Live { const r = typeof id === 'string' ? this.runs.get(id) : undefined; if (!r) throw new TermError(404, 'That command is no longer in the list'); return r; }
  info(id: string): RunInfo { return view(this.get(id)); }
  list(): RunInfo[] { return [...this.runs.values()].map(view).reverse(); }
  running(): number { let n = 0; for (const r of this.runs.values()) if (r.state === 'running') n++; return n; }

  start(workspaceId: unknown, commandLine: unknown, o: { userId: string; timeoutMs?: number }): RunInfo {
    const w = this.need(workspaceId);
    if (typeof commandLine !== 'string' || !commandLine.trim()) throw new TermError(400, 'Type a command');
    if (commandLine.length > MAX_LINE) throw new TermError(400, `A command can be up to ${MAX_LINE.toLocaleString('en-US')} characters long`);
    if (commandLine.includes('\0')) throw new TermError(400, 'That command has a character in it that cannot be used');
    const ms = limitMs(o.timeoutMs, DEFAULT_LIMIT_MS);
    if (this.running() >= MAX_RUNNING) throw new TermError(429, `${MAX_RUNNING} commands are already running. Wait for one to end, or stop one.`);
    const sh = shellFor(commandLine);
    let child: ChildProcess;
    try {
      child = spawn(sh.program, sh.args, { cwd: fs.realpathSync(w.path), env: commandEnv(), shell: false, windowsHide: true, detached: !WIN, windowsVerbatimArguments: sh.verbatim === true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { throw new TermError(500, `The command could not be started: ${(e as Error).message}`); }

    let done!: (r: RunInfo) => void;
    const run: Live = { id: crypto.randomBytes(6).toString('hex'), workspaceId: w.id, command: commandLine, startedAt: Date.now(), endedAt: null, exitCode: null, state: 'running', userId: String(o.userId).slice(0, 80),
      child, buf: '', base: 0, ended: new Promise<RunInfo>(res => { done = res; }), stopAsked: false, timedOut: false };
    this.runs.set(run.id, run);

    const add = (text: string) => {
      if (!text) return;
      run.buf += text;
      if (run.buf.length > MAX_OUTPUT) { const cut = run.buf.length - Math.floor(MAX_OUTPUT * 0.9); run.buf = run.buf.slice(cut); run.base += cut; }
    };
    const timer = setTimeout(() => { run.timedOut = true; killTree(child, () => run.state === 'running'); }, ms);
    let late: NodeJS.Timeout | undefined;
    const finish = (code: number | null, problem?: Error) => {
      if (run.state !== 'running') return;
      clearTimeout(timer); clearTimeout(late);
      if (problem) add(`\nThe command could not be started: ${problem.message}\n`);
      run.endedAt = Date.now();
      run.state = run.timedOut ? 'timed-out' : run.stopAsked ? 'stopped' : code === 0 ? 'done' : 'failed';
      run.exitCode = run.state === 'done' || run.state === 'failed' ? code : null;
      child.stdout?.destroy(); child.stderr?.destroy(); child.stdin?.destroy();
      this.prune();
      this.emit('end', view(run));
      done(view(run));
    };
    for (const stream of [child.stdout!, child.stderr!]) { const dec = new StringDecoder('utf8'); stream.on('data', (b: Buffer) => { if (run.state === 'running') add(dec.write(b)); }); stream.on('error', () => { /* a closed pipe */ }); }
    child.stdin!.on('error', () => { /* the command stopped reading */ });
    child.once('error', err => finish(null, err));
    // 'close' comes when the last of the output has arrived. Something left running in the background can hold
    // the output open for ever, so after the shell itself has ended we wait only a moment for it.
    child.once('exit', code => { sweepGroup(child); late = setTimeout(() => finish(code), 400); });
    child.once('close', code => finish(code));

    this.emit('start', view(run));
    return view(run);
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

  /** Sends text to a running command's input, exactly as given (end it with a new line to answer a question). */
  write(id: string, text: unknown) {
    const r = this.get(id);
    if (typeof text !== 'string' || !text || text.length > MAX_LINE || text.includes('\0')) throw new TermError(400, `Text of up to ${MAX_LINE.toLocaleString('en-US')} characters is needed`);
    if (r.state !== 'running' || !r.child.stdin || r.child.stdin.destroyed) throw new TermError(409, 'That command has already ended');
    r.child.stdin.write(text);
  }

  /** Ends a command and everything it started. Resolves when it is gone. */
  stop(id: string): Promise<RunInfo> {
    const r = this.get(id);
    if (r.state === 'running') { r.stopAsked = true; killTree(r.child, () => r.state === 'running'); }
    return r.ended;
  }
  async stopAll() {
    for (const end of [...this.programs]) end();
    await Promise.all([...this.runs.values()].filter(r => r.state === 'running').map(r => this.stop(r.id)));
  }

  // ---------- running one program, with no shell (for tools the owner defines)

  /** Starts ONE program with a list of arguments. No shell reads them, so nothing in an argument can start anything else. */
  runProgram(workspaceId: unknown, program: unknown, args: unknown, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ProgramResult> {
    return new Promise((resolve, reject) => {
      const w = this.need(workspaceId);
      if (typeof program !== 'string' || !program.trim() || program.length > 1024 || program.includes('\0')) throw new TermError(400, 'The name of a program is needed');
      if (!Array.isArray(args) || args.length > 200 || args.some(a => typeof a !== 'string' || a.includes('\0')) || args.join(' ').length > 30_000) throw new TermError(400, 'The arguments must be a list of pieces of text');
      const ms = limitMs(o.timeoutMs, PROGRAM_LIMIT_MS);
      if (o.signal?.aborted) return resolve({ exitCode: null, output: '', state: 'stopped' });
      if (this.programs.size >= MAX_PROGRAMS) throw new TermError(429, 'Too many programs are running at once. Wait for one to end.');
      let child: ChildProcess;
      try { child = spawn(program, args as string[], { cwd: fs.realpathSync(w.path), env: commandEnv(), shell: false, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (e) { throw new TermError(400, `The program "${program.slice(0, 80)}" could not be started: ${(e as Error).message}`); }

      let output = '', over = false, live = true, why: 'stopped' | 'timed-out' | null = null;
      let late: NodeJS.Timeout | undefined;
      const end = (reason: 'stopped' | 'timed-out') => { if (live && !why) { why = reason; killTree(child, () => live); } };
      const stopNow = () => end('stopped');
      const timer = setTimeout(() => end('timed-out'), ms);
      const finish = (code: number | null, problem?: NodeJS.ErrnoException) => {
        if (!live) return;
        live = false; clearTimeout(timer); clearTimeout(late);
        o.signal?.removeEventListener('abort', stopNow); this.programs.delete(stopNow);
        child.stdout?.destroy(); child.stderr?.destroy();
        if (problem) return reject(new TermError(400, problem.code === 'ENOENT' ? `The program "${program.slice(0, 80)}" was not found on this PC.` : `The program "${program.slice(0, 80)}" could not be started: ${problem.message}`));
        if (over) output = '[The earlier output was left out because it is too long.]\n' + output;
        resolve({ exitCode: why ? null : code, output, state: why ?? (code === 0 ? 'done' : 'failed') });
      };
      this.programs.add(stopNow);
      o.signal?.addEventListener('abort', stopNow);
      for (const stream of [child.stdout!, child.stderr!]) {
        const dec = new StringDecoder('utf8');
        stream.on('data', (b: Buffer) => { output += dec.write(b); if (output.length > PROGRAM_OUTPUT) { output = output.slice(-PROGRAM_OUTPUT); over = true; } });
        stream.on('error', () => { /* a closed pipe */ });
      }
      child.once('error', err => finish(null, err));
      child.once('exit', code => { sweepGroup(child); late = setTimeout(() => finish(code), 400); });
      child.once('close', code => finish(code));
    });
  }
}
