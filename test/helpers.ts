// Shared test equipment: a pretend graphics card and stand-in engines.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Gpu, GpuReading } from '../src/core/gpu.ts';
import { ProcessSupervisor, type EngineProc, type EngineSpec, type Supervisor } from '../src/core/engines/supervisor.ts';
import { startCore, type Core } from '../src/core/core.ts';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FAKE = (n: string) => path.join(ROOT, 'tools', 'dev', `fake-${n}.mjs`);
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** A pretend card. Each running engine takes the memory its "--vram" argument says. */
export class FakeGpu implements Gpu {
  totalMb: number; externalMb = 0; engines = new Map<object, number>(); peakUsedMb = 0;
  constructor(totalMb = 8000) { this.totalMb = totalMb; }
  used() { let u = this.externalMb; for (const v of this.engines.values()) u += v; return u; }
  async measure(): Promise<GpuReading> {
    const u = this.used();
    return { kind: 'nvidia', name: 'Pretend card', totalMb: this.totalMb, usedMb: u, freeMb: this.totalMb - u, exact: true, at: Date.now() };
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

export function tmpDir(name: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `atlas-test-${name}-`));
}

export type Rig = { core: Core; gpu: FakeGpu; sup: MeteredSupervisor; dir: string; text: string; text2: string; pic: string; close(): Promise<void> };

export const textCfg = (vram: number, extra: string[] = []) => ({ engineCmd: [process.execPath, FAKE('llama'), '--port', '{port}', '--vram', String(vram), ...extra], vramEstimateMb: vram });
export const picCfg = (vram: number, extra: string[] = []) => ({ engineCmd: [process.execPath, FAKE('sd'), '--port', '{port}', '--vram', String(vram), ...extra], vramEstimateMb: vram, steps: 8 });

/** A whole core on a pretend 8 GB card with a 5 GB text brain, a 1 GB text brain and a 6 GB picture brain. */
export async function makeRig(o: { dir?: string; totalMb?: number; delay?: number; words?: number; think?: number; hf?: string } = {}): Promise<Rig> {
  const dir = o.dir ?? tmpDir('rig');
  const gpu = new FakeGpu(o.totalMb ?? 8000);
  const sup = new MeteredSupervisor(gpu);
  const core = await startCore({ dataDir: dir, port: 0, gpu, supervisor: sup, quiet: true, hf: o.hf, governor: { settleMs: 50, idleUnloadMs: 0, marginMb: 300 } });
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
