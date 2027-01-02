// Starts, health-checks and stops engine programs. One process per loaded model.
// Stopping the process is how graphics memory is guaranteed to be returned.
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { log } from '../log.ts';

/** A program as it is really started. */
export type Started = { cmd: string; args: string[]; env: Record<string, string> };
export type EngineSpec = {
  label: string;
  cmd: string;
  args: string[];                 // "{port}" is replaced by the chosen port
  cwd?: string;
  env?: Record<string, string>;
  /** Puts the program in a box with reduced rights: gives back what to start instead. When it throws, nothing is started. */
  box?: (p: Started) => Promise<Started>;
  healthPath: string;             // answers 200 when the model is loaded and ready
  healthHeaders?: Record<string, string>;
  healthPort?: boolean;           // it speaks no http: ready means that its port takes a connection
  readyTimeoutMs?: number;
  logFile?: string;
};

export interface EngineProc {
  readonly label: string;
  readonly url: string;           // http://127.0.0.1:port
  readonly pid: number;
  readonly alive: boolean;
  stop(): Promise<void>;
  onExit(cb: (expected: boolean) => void): void;
}

export interface Supervisor {
  start(spec: EngineSpec, signal?: AbortSignal): Promise<EngineProc>;
  stopAll(): Promise<void>;
  /** The process numbers of the engines that run now. */
  pids?(): Set<number>;
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

/** What an engine program is started with: the owner's settings it needs to run, but nothing that looks like a secret. */
export function engineEnv(cmd: string, more: Record<string, string> = {}, from: NodeJS.ProcessEnv = process.env, platform: string = process.platform): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) if (v !== undefined && !/(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE)/i.test(k) && !/^(https?|all|no)_proxy$/i.test(k)) env[k] = v;
  Object.assign(env, more);
  // Let the engine find the libraries that sit beside it.
  const dir = path.dirname(cmd);
  if (path.isAbsolute(cmd)) {
    if (platform === 'win32') env.PATH = dir + ';' + (env.PATH ?? env.Path ?? '');
    else if (platform === 'linux') env.LD_LIBRARY_PATH = [dir, ...besides(dir)].join(':') + ':' + (env.LD_LIBRARY_PATH ?? '');
    else env.DYLD_LIBRARY_PATH = dir + ':' + (env.DYLD_LIBRARY_PATH ?? '');
  }
  return env;
}

/** The end of an engine's log. Each start begins a fresh log, so what is read is about the engine that runs now, or ran last. */
export function logTail(file: string, bytes = 20_000): string {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, n = Math.min(size, bytes), buf = Buffer.alloc(n);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, n, size - n));
  } catch { return ''; } finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* nothing to close */ } }
}

/**
 * What an engine's log says about why it stopped, or stopped answering. The words are the engines' own
 * (llama.cpp b13528: ggml-cuda.cu, ggml-vulkan.cpp and ggml-vulkan-buffers.cpp; stable-diffusion.cpp uses the same code).
 * 'card': the card or its driver gave up in the middle of the work. 'memory': the card had no room for what was asked.
 */
export function stopWords(tail: string): 'card' | 'memory' | null {
  if (/illegal memory access/i.test(tail)) return 'card';                                   // NVIDIA cards (CUDA)
  // Other cards (Vulkan). A card that runs out of room often gives up right after, so memory is looked for first.
  if (/ggml_vulkan: (Device m|M)emory allocation of size \d+ failed|ErrorOutOf(Device|Host)Memory|Requested buffer size exceeds device|No suitable memory type found|CUDA error: out of memory/.test(tail)) return 'memory';
  if (/ggml_vulkan: device lost|ErrorDeviceLost|DeviceLostError/.test(tail)) return 'card';
  return null;
}

/** Does something answer on this port of this PC? */
const takes = (port: number) => new Promise<boolean>(r => { const s = net.connect(port, '127.0.0.1'); s.setTimeout(1500, () => { s.destroy(); r(false); }); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => r(false)); });

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

class Proc implements EngineProc {
  label: string; url: string; child: ChildProcess; alive = true; expected = false; boxed = false;
  private exitCbs: ((expected: boolean) => void)[] = [];
  private exited: Promise<void>;
  private markGone: () => void = () => {};
  spawnError: Error | null = null;
  constructor(label: string, url: string, child: ChildProcess) {
    this.label = label; this.url = url; this.child = child;
    this.exited = new Promise(res => { this.markGone = res; child.once('exit', (code, sig) => {
      if (!this.alive) return;
      this.alive = false;
      log('engine', `${label} exited`, { code, sig, expected: this.expected });
      for (const cb of this.exitCbs) { try { cb(this.expected); } catch { /* listener errors must not break shutdown */ } }
      res();
    }); });
    // A program that cannot be started at all (missing, blocked) reports 'error' and never 'exit'.
    child.once('error', err => {
      if (!this.alive) return;
      this.alive = false; this.spawnError = err;
      log('engine', `${label} could not be started: ${err.message}`);
      for (const cb of this.exitCbs) { try { cb(this.expected); } catch { /* ignore */ } }
      this.markGone();
    });
  }
  get pid() { return this.child.pid ?? -1; }
  onExit(cb: (expected: boolean) => void) { this.exitCbs.push(cb); }
  async stop() {
    if (!this.alive) return;
    this.expected = true;
    this.child.kill();                       // Windows: ends the process at once. Others: SIGTERM.
    const t = setTimeout(() => { if (this.alive) this.child.kill('SIGKILL'); }, 4000);
    await this.exited;
    clearTimeout(t);
    // The box ends first. The program in it holds the card a moment longer.
    if (this.boxed) for (const end = Date.now() + 5000; Date.now() < end && await takes(Number(new URL(this.url).port));) await sleep(50);
  }
}

/** The program name of a running process, or null if there is no such process. */
function processName(pid: number): string | null {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }).toString();
      const m = /^"([^"]+)"/.exec(out.trim());
      return m ? m[1] : null;
    }
    // Linux: the program's real path. (The short name shown by "ps" can be a thread name instead.)
    if (process.platform === 'linux') return fs.readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '');
    return execFileSync('ps', ['-p', String(pid), '-o', 'comm=']).toString().trim() || null;
  } catch { return null; }
}

/** Linux: NVIDIA's own files come in a second archive that unpacks into a folder beside the engine's ("cudart-..."). Without them the engine would quietly use the processor. */
export function besides(dir: string): string[] {
  try { const up = path.dirname(dir); return fs.readdirSync(up, { withFileTypes: true }).filter(e => e.isDirectory() && e.name.startsWith('cudart-')).map(e => path.join(up, e.name)); } catch { return []; }
}

export class ProcessSupervisor implements Supervisor {
  private procs = new Set<Proc>();
  private pidFile: string | null;
  private names = new Map<number, string>();

  /** pidFile: where the running engines are noted, so a later start can clear up after a crash of the core. */
  constructor(pidFile: string | null = null) { this.pidFile = pidFile; }

  private writePids() {
    if (!this.pidFile) return;
    try { fs.writeFileSync(this.pidFile, JSON.stringify([...this.names].map(([pid, name]) => ({ pid, name })))); } catch { /* best effort */ }
  }

  /**
   * If the core died without stopping its engines, they would still be holding graphics memory.
   * Stop any that are left, but only if the process still has the engine's program name.
   */
  cleanupOrphans(): number {
    if (!this.pidFile || !fs.existsSync(this.pidFile)) return 0;
    let n = 0;
    try {
      for (const { pid, name } of JSON.parse(fs.readFileSync(this.pidFile, 'utf8')) as { pid: number; name: string }[]) {
        const now = processName(pid);
        if (now && path.parse(now).name.toLowerCase() === path.parse(name).name.toLowerCase()) {
          try { process.kill(pid); n++; log('engine', 'stopped an engine left over from an earlier run', { pid, name }); } catch { /* already gone */ }
        }
      }
    } catch { /* unreadable note: nothing to do */ }
    try { fs.rmSync(this.pidFile, { force: true }); } catch { /* best effort */ }
    return n;
  }

  async start(spec: EngineSpec, signal?: AbortSignal): Promise<EngineProc> {
    const port = await freePort();
    if (signal?.aborted) throw new Error('start cancelled');
    const plain = { cmd: spec.cmd, args: spec.args.map(a => a.replaceAll('{port}', String(port))), env: engineEnv(spec.cmd, spec.env) };
    const { cmd, args, env } = spec.box ? await spec.box(plain) : plain;
    if (signal?.aborted) throw new Error('start cancelled');
    const out = spec.logFile ? fs.openSync(spec.logFile, 'w') : 'ignore';   // each start begins a fresh log, so logs do not grow for ever
    const dir = path.dirname(spec.cmd);
    const child = spawn(cmd, args, { cwd: spec.cwd ?? (path.isAbsolute(spec.cmd) ? dir : undefined), env, windowsHide: true, stdio: ['ignore', out, out] });
    if (typeof out === 'number') fs.closeSync(out);
    const proc = new Proc(spec.label, `http://127.0.0.1:${port}`, child);
    proc.boxed = !!spec.box; this.procs.add(proc);
    if (proc.pid > 0) { this.names.set(proc.pid, path.basename(cmd)); this.writePids(); }
    proc.onExit(() => { this.procs.delete(proc); this.names.delete(proc.pid); this.writePids(); });
    log('engine', `${spec.label} starting`, { pid: proc.pid, port });

    const deadline = Date.now() + (spec.readyTimeoutMs ?? 180_000);
    while (true) {
      if (signal?.aborted) { await proc.stop(); throw new Error('start cancelled'); }
      if (!proc.alive) throw proc.spawnError ? new Error(`${spec.label} could not be started: ${proc.spawnError.message}`) : Object.assign(new Error(`${spec.label} stopped while starting (see its log)`), { stoppedLoading: true });
      if (Date.now() > deadline) { await proc.stop(); throw new Error(`${spec.label} was not ready in time`); }
      if (spec.healthPort) { if (await takes(port)) break; await sleep(100); continue; }
      try {
        const r = await fetch(proc.url + spec.healthPath, { headers: spec.healthHeaders, signal: AbortSignal.timeout(1500) });
        if (r.ok) { await r.arrayBuffer().catch(() => {}); break; }
        await r.arrayBuffer().catch(() => {});
      } catch { /* not listening yet */ }
      await sleep(250);
    }
    log('engine', `${spec.label} ready`, { pid: proc.pid });
    return proc;
  }

  pids(): Set<number> { return new Set([...this.procs].map(p => p.pid).filter(p => p > 0)); }
  async stopAll() { await Promise.all([...this.procs].map(p => p.stop())); }
}
