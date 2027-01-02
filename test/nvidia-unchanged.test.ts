// A computer with an NVIDIA card behaves as it did before other cards were known (commit ccfa7a8). A stand-in
// nvidia-smi answers here; what is expected was recorded by running the same steps on that commit. Not tried on a real card.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SystemGpu, type GpuReading } from '../src/core/gpu.ts';
import { backendOrder } from '../src/core/engines/manifest.ts';
import { Governor } from '../src/core/governor.ts';
import { BuiltinTextBrain } from '../src/core/brains/adapters.ts';
import type { Brain } from '../src/core/brains/types.ts';
import { tmpDir, sleep, until } from './helpers.ts';

const QUERY = '--query-gpu=name,memory.total,memory.free,memory.used,temperature.gpu --format=csv,noheader,nounits';
const RTX = 'NVIDIA GeForce RTX 3080, 10240, 9000, 1240, 52\n';
const APPLE = process.platform === 'darwin' && process.arch === 'arm64';
const NONE = APPLE ? 'Apple chip (memory shared with the system)' : 'No graphics card found: using the processor';
const bin = tmpDir('smi'), out = path.join(bin, 'out');

/** The stand-in says what the file "out" holds, and fails when there is none. It uses nothing but the shell, so PATH can hold this folder alone. */
function standIn(): boolean {
  if (process.platform === 'win32') return false;          // a program there needs a real .exe
  try {
    fs.writeFileSync(path.join(bin, 'nvidia-smi'), '#!/bin/sh\nd=${0%/*}\necho "$*" > "$d/args"\n[ -f "$d/out" ] || exit 9\nwhile IFS= read -r l || [ -n "$l" ]; do printf \'%s\\n\' "$l"; done < "$d/out"\n', { mode: 0o755 });
    fs.writeFileSync(out, 'ready\n');
    return execFileSync(path.join(bin, 'nvidia-smi'), ['x'], { encoding: 'utf8', timeout: 4000 }) === 'ready\n';
  } catch { return false; }                                  // no shell, or a folder nothing may be run from
}
const skip = standIn() ? false : 'a stand-in for nvidia-smi cannot be run on this system';
const say = (text: string | null) => (text === null ? fs.rmSync(out, { force: true }) : fs.writeFileSync(out, text));

/** A computer's files about AMD cards: none, or graphics built into a Ryzen. */
function sys(builtIn = false) {
  const drm = path.join(tmpDir('drm'), 'drm'), dir = path.join(drm, 'card0', 'device');
  fs.mkdirSync(drm);
  if (builtIn) for (const [k, v] of Object.entries({ vendor: '0x1002', device: '0x164e', revision: '0xc1', mem_info_vram_total: 2 ** 29, mem_info_vram_used: 2 ** 27, mem_info_gtt_total: 2 ** 34, mem_info_gtt_used: 2 ** 30,
    'hwmon/hwmon1/name': 'amdgpu', 'hwmon/hwmon1/temp1_label': 'edge', 'hwmon/hwmon1/temp1_input': 91000, 'hwmon/hwmon1/in1_input': 900 })) { fs.mkdirSync(path.dirname(path.join(dir, k)), { recursive: true }); fs.writeFileSync(path.join(dir, k), `${v}\n`); }
  return { drm, cardNames: [], pciNames: [] };
}

/** Runs with the stand-in as the only program there is, or with none. */
async function onPath<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const was = process.env.PATH, off = process.env.ATLAS_NO_GPU;
  process.env.PATH = dir; delete process.env.ATLAS_NO_GPU;
  try { return await fn(); } finally { process.env.PATH = was; if (off !== undefined) process.env.ATLAS_NO_GPU = off; }
}
const plain = ({ at, ...r }: GpuReading) => r;
const nvidia = (name: string, totalMb: number, freeMb: number, usedMb: number, tempC?: number) => ({ kind: 'nvidia', name, totalMb, freeMb, usedMb, exact: true, ...(tempC === undefined ? {} : { tempC }) });

/** Counts every look at the files about AMD cards. */
async function looksAt<T>(drm: string, fn: () => Promise<T>): Promise<{ looks: number; got: T }> {
  const read = fs.readFileSync, dir = fs.readdirSync, exists = fs.existsSync;
  let looks = 0;
  const seen = (p: unknown) => { if (String(p).startsWith(drm)) looks++; };
  fs.readFileSync = ((...a: any[]) => { seen(a[0]); return (read as any)(...a); }) as typeof fs.readFileSync;
  fs.readdirSync = ((...a: any[]) => { seen(a[0]); return (dir as any)(...a); }) as typeof fs.readdirSync;
  fs.existsSync = ((p: fs.PathLike) => { seen(p); return exists(p); }) as typeof fs.existsSync;
  try { return { got: await fn(), looks }; } finally { fs.readFileSync = read; fs.readdirSync = dir; fs.existsSync = exists; }
}

test('what an NVIDIA card says is read as before', { skip }, () => onPath(bin, async () => {
  const cases: [string, string, object][] = [
    ['one card', RTX, nvidia('NVIDIA GeForce RTX 3080', 10240, 9000, 1240, 52)],
    ['several cards: the first one', 'NVIDIA GeForce RTX 4090, 24564, 20000, 4564, 61\nNVIDIA GeForce RTX 3060, 12288, 12000, 288, 35\n', nvidia('NVIDIA GeForce RTX 4090', 24564, 20000, 4564, 61)],
    ['a card that does not tell its temperature', 'NVIDIA RTX A2000, 6138, 6000, 138, [N/A]\n', nvidia('NVIDIA RTX A2000', 6138, 6000, 138)],
    ['the same in other words', 'Tesla T4, 15360, 15000, 360, N/A\n', nvidia('Tesla T4', 15360, 15000, 360)],
    ['line ends as on Windows', 'NVIDIA GeForce GTX 1060 6GB, 6144, 5000, 1144, 70\r\nx, 1, 1, 0, 1\r\n', nvidia('NVIDIA GeForce GTX 1060 6GB', 6144, 5000, 1144, 70)],
    ['an old tool without the temperature', 'Old card, 4096, 4000, 96\n', nvidia('Old card', 4096, 4000, 96)],
  ];
  // Built-in AMD graphics beside the card change nothing, and are not even looked at.
  for (const files of [sys(), sys(true)]) {
    for (const [what, text, want] of cases) {
      say(text);
      const { got, looks } = await looksAt(files.drm, () => new SystemGpu(files).measure(true));
      assert.deepEqual(plain(got), want, what);
      assert.equal(looks, 0, `${what}: the files about AMD cards were read`);
    }
  }
  assert.equal(fs.readFileSync(path.join(bin, 'args'), 'utf8').trim(), QUERY, 'the same question is asked');
  say(RTX);
  const gpu = new SystemGpu(sys());
  const a = await gpu.measure(); say('NVIDIA GeForce RTX 3080, 10240, 1, 10239, 52\n');
  assert.equal(await gpu.measure(), a, 'a reading is kept for a moment');
  await sleep(420);
  assert.equal((await gpu.measure()).freeMb, 1);
}));

test('an NVIDIA card that stops answering is never replaced by a guess, nor by another card', { skip }, () => onPath(bin, async () => {
  for (const files of [sys(), sys(true)]) {
    say(RTX);
    const gpu = new SystemGpu(files);
    assert.equal((await gpu.measure(true)).kind, 'nvidia');
    say(null);
    const { looks } = await looksAt(files.drm, async () => {
      await assert.rejects(gpu.measure(true), /could not be measured just now/);
      await assert.rejects(gpu.measure(true), /could not be measured just now/);
    });
    assert.equal(looks, 0);
    say('NVIDIA GeForce RTX 3080, 10240, 2000, 8240, 77\n');
    assert.deepEqual(plain(await gpu.measure(true)), nvidia('NVIDIA GeForce RTX 3080', 10240, 2000, 8240, 77), 'and is read again when it answers');
  }
}));

test('no NVIDIA tool, or one that fails from the start: the processor, as before', { skip }, async () => {
  const system = (r: GpuReading) => { assert.deepEqual([r.kind, r.name, r.exact, r.tempC, r.usedMb], [APPLE ? 'apple' : 'system', NONE, false, undefined, r.totalMb - r.freeMb]); assert.ok(r.totalMb > 0); };
  system(await onPath(path.join(bin, 'nothing here'), () => new SystemGpu(sys()).measure(true)));
  await onPath(bin, async () => {
    for (const text of [null, '', 'No devices were found\n', 'Broken, 0, 0, 0, 40\n', 'NVIDIA Thing, [N/A], [N/A], [N/A], 40\n']) { say(text); system(await new SystemGpu(sys()).measure(true)); }
    say(null);
    const gpu = new SystemGpu(sys());
    system(await gpu.measure(true));
    say(RTX); fs.rmSync(path.join(bin, 'args'));
    system(await gpu.measure(true));
    assert.equal(fs.existsSync(path.join(bin, 'args')), false, 'the tool is not asked again');
    process.env.ATLAS_NO_GPU = '1';
    try { system(await new SystemGpu(sys(true)).measure(true)); assert.equal(fs.existsSync(path.join(bin, 'args')), false); } finally { delete process.env.ATLAS_NO_GPU; }
  });
});

test('the engines tried for an NVIDIA card, an Apple chip and no card are the same', () => {
  const real = process.platform, got: Record<string, string> = {};
  try {
    for (const p of ['linux', 'win32', 'darwin']) {
      Object.defineProperty(process, 'platform', { value: p });
      for (const k of ['nvidia', 'apple', 'system'] as const) for (const e of ['llama', 'sd'] as const) got[`${p} ${k} ${e}`] = backendOrder(k, e, 'arm64').join(' ');
    }
    assert.deepEqual(backendOrder('system', 'llama', 'x64'), ['cpu'], 'a Mac with an Intel processor');
  } finally { Object.defineProperty(process, 'platform', { value: real }); }
  const rest = { apple: 'vulkan cpu', system: 'vulkan cpu' }, want: Record<string, string> = {};
  for (const [p, cards] of Object.entries({ linux: { nvidia: ['cuda vulkan cpu', 'vulkan cpu'], ...rest }, win32: { nvidia: 'cuda vulkan cpu', ...rest }, darwin: { nvidia: 'metal', apple: 'metal', system: 'metal' } })) {
    for (const [k, v] of Object.entries(cards)) { want[`${p} ${k} llama`] = Array.isArray(v) ? v[0] : v; want[`${p} ${k} sd`] = Array.isArray(v) ? v[1] : v; }
  }
  assert.deepEqual(got, want);
});

test('the Governor decides the same with an NVIDIA card', { skip }, () => onPath(bin, async () => {
  // The pretend engines take their memory on the stand-in card, so every decision rests on what SystemGpu reads from it.
  const total = 8000; let used = 500;
  const tell = () => say(`Pretend RTX, ${total}, ${total - used}, ${used}, 50\n`); tell();
  const brains = new Map<string, Brain>(), started: string[] = [];
  const supervisor = { async start(spec: any) {
    const mb = Number(spec.args[spec.args.indexOf('--vram') + 1]), cbs: ((e: boolean) => void)[] = [];
    used += mb; tell(); started.push(spec.label);
    const p = { label: spec.label, url: 'http://pretend/' + spec.label, pid: 1, alive: true, async stop() { if (!p.alive) return; p.alive = false; used -= mb; tell(); cbs.forEach(c => c(true)); }, onExit(cb: (e: boolean) => void) { cbs.push(cb); } };
    return p;
  }, async stopAll() { /* nothing runs */ } };
  for (const [id, mb] of [['text', 4000], ['small', 2500], ['pic', 5000], ['huge', 9000]] as const) brains.set(id, new BuiltinTextBrain({ id, name: id, kind: 'builtin-text', config: { engineCmd: ['x', '--vram', String(mb)], vramEstimateMb: mb } } as any));
  const gov = new Governor({ gpu: new SystemGpu(sys(true)), supervisor: supervisor as any, env: { resolveExe: async () => 'x', logDir: '.' } as any, brain: id => brains.get(id), opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300 } });
  let n = 0;
  const ask = (brainId: string) => gov.acquire({ id: 't' + ++n, brainId, userId: 'u', priority: 5 });
  const reasons = () => gov.snapshot().queue.map(q => q.reason), loaded = () => gov.snapshot().loaded.map(l => [l.name, l.state, l.vramMb]);
  try {
    const g1 = await ask('text'), g2 = await ask('small');
    assert.deepEqual(loaded(), [['text', 'busy', 4000], ['small', 'busy', 2500]], 'two models that fit are loaded together');
    const pic = ask('pic');
    await until(() => reasons()[0] === 'waiting: the graphics card is busy with another model');
    g1.release(); g2.release(); (await pic).release();
    assert.deepEqual(loaded(), [['pic', 'idle', 5000]]);
    await assert.rejects(ask('huge'), { message: 'This model needs about 9,000 MB of graphics memory and the card has 8,000 MB' });
    // Another program takes most of the card. Unloading the picture model would not make enough room, so it stays: changed on purpose since then.
    used += 6000; tell();
    ask('text').catch(() => { /* ended by the shutdown below */ });
    await until(() => reasons()[0] === 'waiting: does not fit right now, because another program is using the graphics card (this model needs about 3.9 GB, 1.5 GB is free). It starts by itself when there is room');
    say(null);
    assert.deepEqual([(await gov.measure())?.kind, gov.lastReading?.freeMb], ['nvidia', -3500], 'a failed reading leaves the last one standing');
    assert.deepEqual(started, ['text', 'small', 'pic']);
    assert.deepEqual(gov.snapshot().events.map(e => e.what), [
      'Loading text. 7,500 MB free before.', 'text is loaded and took 4,000 MB. 3,500 MB free now.',
      'Loading small. 3,500 MB free before.', 'small is loaded and took 2,500 MB. 1,000 MB free now.',
      'Unloaded text: to make room. 5,000 MB free now.', 'Unloaded small: to make room. 7,500 MB free now.',
      'Loading pic. 7,500 MB free before.', 'pic is loaded and took 5,000 MB. 2,500 MB free now.']);
  } finally { await gov.shutdown(); }
}));
