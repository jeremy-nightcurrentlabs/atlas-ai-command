// Shared test equipment: a pretend graphics card and stand-in engines.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import type { Gpu, GpuReading } from '../src/core/gpu.ts';
import { ProcessSupervisor, type EngineProc, type EngineSpec, type Supervisor } from '../src/core/engines/supervisor.ts';
import { startCore, type Core, type CoreOpts } from '../src/core/core.ts';
import { takeSealed, sealFromCode, sealFromKey } from '../src/core/sealed.ts';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FAKE = (n: string) => path.join(ROOT, 'tools', 'dev', `fake-${n}.mjs`);
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** A pretend card. Each running engine takes the memory its "--vram" argument says. */
export class FakeGpu implements Gpu {
  totalMb: number; externalMb = 0; tempC: number | undefined; engines = new Map<object, number>(); peakUsedMb = 0;
  constructor(totalMb = 8000) { this.totalMb = totalMb; }
  used() { let u = this.externalMb; for (const v of this.engines.values()) u += v; return u; }
  async measure(): Promise<GpuReading> {
    const u = this.used();
    return { kind: 'nvidia', name: 'Pretend card', totalMb: this.totalMb, usedMb: u, freeMb: this.totalMb - u, exact: true, at: Date.now(), ...(this.tempC === undefined ? {} : { tempC: this.tempC }) };
  }
  take(key: object, mb: number) { this.engines.set(key, mb); this.peakUsedMb = Math.max(this.peakUsedMb, this.used()); }
}

const vramOf = (spec: EngineSpec) => { const i = spec.args.indexOf('--vram'); return i >= 0 ? Number(spec.args[i + 1]) : 0; };

/** Real processes (the stand-in engines), with their memory counted on the pretend card. */
export class MeteredSupervisor implements Supervisor {
  inner = new ProcessSupervisor(); gpu: FakeGpu; started: string[] = []; procs: EngineProc[] = [];
  constructor(gpu: FakeGpu) { this.gpu = gpu; }
  async start(spec: EngineSpec, signal?: AbortSignal) {
    const p = await this.inner.start(spec, signal);
    this.gpu.take(p, vramOf(spec));
    p.onExit(() => { this.gpu.engines.delete(p); this.procs = this.procs.filter(x => x !== p); });
    this.started.push(spec.label); this.procs.push(p);
    return p;
  }
  stopAll() { return this.inner.stopAll(); }
}

/** No processes at all: for testing the Governor's decisions alone. */
export class PretendSupervisor implements Supervisor {
  gpu: FakeGpu; started: string[] = []; live = new Map<string, any>(); loadMs: number; failNext = false;
  constructor(gpu: FakeGpu, loadMs = 5) { this.gpu = gpu; this.loadMs = loadMs; }
  async start(spec: EngineSpec, signal?: AbortSignal): Promise<EngineProc> {
    await sleep(this.loadMs);
    if (signal?.aborted) throw new Error('start cancelled');
    if (this.failNext) { this.failNext = false; throw new Error('pretend load failure'); }
    const cbs: ((e: boolean) => void)[] = [];
    const self = this;
    const proc = {
      label: spec.label, url: 'http://pretend/' + spec.label, pid: 1, alive: true,
      async stop() { if (!proc.alive) return; proc.alive = false; self.gpu.engines.delete(proc); self.live.delete(spec.label); cbs.forEach(c => c(true)); },
      onExit(cb: (e: boolean) => void) { cbs.push(cb); },
      crash() { proc.alive = false; self.gpu.engines.delete(proc); self.live.delete(spec.label); cbs.forEach(c => c(false)); },
    };
    this.gpu.take(proc, vramOf(spec));
    this.started.push(spec.label); this.live.set(spec.label, proc);
    return proc;
  }
  async stopAll() { for (const p of [...this.live.values()]) await p.stop(); }
}

const made: string[] = [];
/** A folder for one test file. It is taken away when that file has ended; a link inside it is removed, never what it points to. */
export function tmpDir(name: string): string {
  if (!made.length) process.on('exit', () => { for (const d of made) for (const f of [d, `${d} browser`]) { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* still in use: left behind */ } } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `atlas-test-${name}-`));
  made.push(dir);
  return dir;
}

export type Rig = { core: Core; gpu: FakeGpu; sup: MeteredSupervisor; dir: string; text: string; text2: string; pic: string; close(): Promise<void> };

export const textCfg = (vram: number, extra: string[] = []) => ({ engineCmd: [process.execPath, FAKE('llama'), '--port', '{port}', '--vram', String(vram), ...extra], vramEstimateMb: vram });
export const picCfg = (vram: number, extra: string[] = []) => ({ engineCmd: [process.execPath, FAKE('sd'), '--port', '{port}', '--vram', String(vram), ...extra], vramEstimateMb: vram, steps: 8 });

/** A whole core on a pretend 8 GB card with a 5 GB text brain, a 1 GB text brain and a 6 GB picture brain. */
export async function makeRig(o: { dir?: string; totalMb?: number; delay?: number; words?: number; think?: number; hf?: string; mesh?: Record<string, number>; cpu?: () => Promise<number | null>; heatEveryMs?: number; updates?: CoreOpts['updates']; split?: Record<string, number>; asks?: Record<string, number>; tuning?: CoreOpts['tuning'] } = {}): Promise<Rig> {
  const dir = o.dir ?? tmpDir('rig');
  const gpu = new FakeGpu(o.totalMb ?? 8000);
  const sup = new MeteredSupervisor(gpu);
  const core = await startCore({ dataDir: dir, port: 0, gpu, supervisor: sup, quiet: true, hf: o.hf, meshTiming: o.mesh, cpuTemp: o.cpu ?? (async () => null), heatEveryMs: o.heatEveryMs, updates: o.updates, splitTiming: o.split, askTiming: o.asks, tuning: o.tuning ?? { ask: false }, lendProgram: o.split && { cmd: process.execPath, args: [FAKE('lend'), '--port', '{port}', '--vram', '3000', ...(o.split.lateMs ? ['--late', String(o.split.lateMs)] : [])] }, governor: { settleMs: 50, idleUnloadMs: 0, marginMb: 300 } });
  const find = (n: string) => core.brains.list().find(b => b.row.name === n)?.row.id;
  const extra = ['--delay', String(o.delay ?? 15), '--words', String(o.words ?? 40), '--think', String(o.think ?? 0)];
  const text = find('Text 5GB') ?? core.brains.add({ name: 'Text 5GB', kind: 'builtin-text', config: textCfg(5000, extra) }).row.id;
  const text2 = find('Text 1GB') ?? core.brains.add({ name: 'Text 1GB', kind: 'builtin-text', config: textCfg(1000, extra) }).row.id;
  const pic = find('Picture 6GB') ?? core.brains.add({ name: 'Picture 6GB', kind: 'builtin-image', config: picCfg(6000, ['--delay', String((o.delay ?? 15) * 2)]) }).row.id;
  return { core, gpu, sup, dir, text, text2, pic, close: async () => { await core.stop(); } };
}

export function words(n: number, from = 1): string { return Array.from({ length: n - from + 1 }, (_, i) => 'w' + (i + from)).join(' '); }

export async function until(cond: () => boolean | Promise<boolean>, ms = 8000, what = 'condition'): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await cond()) return; await sleep(10); }
  throw new Error('timed out waiting for ' + what);
}

export function finished(core: Core, id: string, ms = 15000): Promise<any> {
  return new Promise((resolve, reject) => {
    const j = core.jobs.get(id);
    if (j?.result) return resolve(j);
    const t = setTimeout(() => { core.jobs.off('finished', on); reject(new Error('job did not finish in time')); }, ms);
    const on = (job: any) => { if (job.id === id) { clearTimeout(t); core.jobs.off('finished', on); resolve(job); } };
    core.jobs.on('finished', on);
  });
}

/** openssl: on PATH, or the copy that comes with Git for Windows. Null when there is none. */
export function opensslPath(): string | null {
  const tries = ['openssl'];
  if (process.platform === 'win32') {
    try { const exec = execFileSync('git', ['--exec-path'], { windowsHide: true }).toString().trim(); tries.push(path.join(exec, '..', '..', 'bin', 'openssl.exe'), path.join(exec, '..', '..', '..', 'usr', 'bin', 'openssl.exe')); } catch { /* no git */ }
  }
  for (const t of tries) { try { execFileSync(t, ['version'], { stdio: 'ignore', windowsHide: true }); return t; } catch { /* not this one */ } }
  return null;
}

/**
 * A stand-in remote for tests, on this PC only: git's own http-backend behind a small https server listening on
 * 127.0.0.1, serving the bare repositories in `base` at https://127.0.0.1:<port>/<name>. Its certificate is made up
 * for the test, so git is told not to check it (GIT_SSL_NO_VERIFY) while the server runs. close() ends the server and
 * every program it started, and puts the environment back.
 */
export async function gitServer(base: string): Promise<{ url: (name: string) => string; close: () => Promise<void> }> {
  const ssl = opensslPath();
  if (!ssl) throw new Error('openssl is needed for the stand-in remote');
  const certDir = tmpDir('git-server-cert');
  const key = path.join(certDir, 'key.pem'), cert = path.join(certDir, 'cert.pem');
  execFileSync(ssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore', windowsHide: true });
  const kids = new Set<ChildProcess>();
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const u = new URL(req.url ?? '/', 'https://127.0.0.1');
    const env = { ...process.env, GIT_PROJECT_ROOT: base, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: decodeURIComponent(u.pathname), QUERY_STRING: u.search.slice(1), REQUEST_METHOD: req.method ?? 'GET',
      CONTENT_TYPE: String(req.headers['content-type'] ?? ''), REMOTE_USER: 'test', REMOTE_ADDR: '127.0.0.1', GIT_PROTOCOL: String(req.headers['git-protocol'] ?? ''), HTTP_CONTENT_ENCODING: String(req.headers['content-encoding'] ?? '') };
    const cgi = spawn('git', ['http-backend'], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    kids.add(cgi); cgi.once('close', () => kids.delete(cgi));
    req.pipe(cgi.stdin!); cgi.stdin!.on('error', () => { /* ended early */ });
    let head = Buffer.alloc(0), started = false;
    cgi.stdout!.on('data', (d: Buffer) => {
      if (started) { res.write(d); return; }
      head = Buffer.concat([head, d]);
      const at = head.indexOf('\r\n\r\n');
      if (at < 0) return;
      started = true;
      let status = 200;
      for (const line of head.subarray(0, at).toString().split('\r\n')) { const i = line.indexOf(':'); const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim(); if (/^status$/i.test(k)) status = parseInt(v, 10); else if (k) res.setHeader(k, v); }
      res.writeHead(status);
      res.write(head.subarray(at + 4));
    });
    cgi.stdout!.on('end', () => { if (!started) res.writeHead(500); res.end(); });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  const before = { verify: process.env.GIT_SSL_NO_VERIFY, noProxy: process.env.NO_PROXY };
  process.env.GIT_SSL_NO_VERIFY = '1';
  process.env.NO_PROXY = ['127.0.0.1', before.noProxy].filter(Boolean).join(',');
  return {
    url: name => `https://127.0.0.1:${port}/${name}`,
    close: async () => {
      for (const k of kids) k.kill();
      server.closeAllConnections();
      await new Promise<void>(r => server.close(() => r()));
      for (const [k, v] of [['GIT_SSL_NO_VERIFY', before.verify], ['NO_PROXY', before.noProxy]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      fs.rmSync(certDir, { recursive: true, force: true });
    },
  };
}

/**
 * Linux: whether any process is still running the given script. A boxed command sees its own private
 * process numbers, so the numbers it prints say nothing outside the box; this looks at the real processes.
 * On other systems the answer is null and the caller checks the process numbers.
 */
export function runningScript(script: string): boolean | null {
  if (process.platform !== 'linux') return null;
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try { if (fs.readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').includes(script)) return true; } catch { /* ended meanwhile, or not ours to read */ }
  }
  return false;
}

/** Makes a stand-in for another PC's door take the sealed line, as a real door does. secrets: the invitation codes and keys it "knows". */
export function sealFake(server: http.Server, ...secrets: string[]) {
  const all = secrets.map(s => (s.startsWith('atlas_') ? sealFromKey(s) : sealFromCode(s)));
  takeSealed(server, id => all.find(s => s.identity === id)?.psk ?? null);
}
