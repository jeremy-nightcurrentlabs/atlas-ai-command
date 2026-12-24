// AMD cards on Linux, with stand-ins for the files the system's driver shows. Not tried on a real AMD card.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { findAmd, measureAmd } from '../src/core/amd.ts';
import { SystemGpu } from '../src/core/gpu.ts';
import { backendOrder } from '../src/core/engines/manifest.ts';
import { makeRig, tmpDir, sleep } from './helpers.ts';

const GB = 1024 ** 3;
type Made = { vendor?: string; device?: string; revision?: string; vram?: number; used?: number; gtt?: number; gttUsed?: number; edge?: number; builtIn?: boolean; status?: string };
function machine() {
  const root = tmpDir('amd'), drm = path.join(root, 'drm'), names = path.join(root, 'amdgpu.ids'), pci = path.join(root, 'pci.ids');
  fs.mkdirSync(drm); fs.mkdirSync(path.join(drm, 'renderD128')); fs.writeFileSync(path.join(drm, 'version'), 'drm 1.1.0');
  fs.writeFileSync(names, '# List of AMDGPU IDs\n1.0.0\n744C,\tC8,\tAMD Radeon RX 7900 XTX\n744C,\tCC,\tAMD Radeon RX 7900 XT\n164E,\tC1,\tAMD Radeon Graphics\n');
  fs.writeFileSync(pci, '10de  NVIDIA Corporation\n\t747e  Not this one\n1002  Advanced Micro Devices, Inc. [AMD/ATI]\n\t747e  Navi 32 [Radeon RX 7700 XT / 7800 XT]\n\t\t747e 1234  A board\n');
  const write = (dir: string, v: Record<string, unknown>) => { for (const [k, x] of Object.entries(v)) if (x !== undefined) { fs.mkdirSync(path.dirname(path.join(dir, k)), { recursive: true }); fs.writeFileSync(path.join(dir, k), x instanceof Buffer ? x : `${x}\n`); } };
  return {
    files: { drm, cardNames: [names], pciNames: [pci] },
    card(n: number, m: Made) {
      const dir = path.join(drm, `card${n}`, 'device');
      write(dir, { vendor: m.vendor ?? '0x1002', device: m.device ?? '0x744c', revision: m.revision ?? '0xc8', mem_info_vram_total: m.vram, mem_info_vram_used: m.used, mem_info_gtt_total: m.gtt, mem_info_gtt_used: m.gttUsed,
        'power/runtime_status': m.status ?? 'active', 'hwmon/hwmon4/name': 'amdgpu', 'hwmon/hwmon4/temp1_label': 'edge', 'hwmon/hwmon4/temp1_input': m.edge, 'hwmon/hwmon4/in1_input': m.builtIn ? 900 : undefined });
      fs.mkdirSync(path.join(drm, `card${n}-HDMI-A-1`), { recursive: true });
      return { dir, set: (v: Record<string, unknown>) => write(dir, v) };
    },
  };
}

test('an AMD card is found by name, with exact memory and its temperature', () => {
  const m = machine();
  const c = m.card(1, { vram: 24 * GB, used: 2 * GB, gtt: 16 * GB, gttUsed: 1 * GB, edge: 47000 });
  const g = measureAmd(findAmd(m.files)!, 8000);
  assert.equal(g.kind, 'amd'); assert.equal(g.name, 'AMD Radeon RX 7900 XTX'); assert.equal(g.exact, true); assert.equal(g.builtIn, undefined);
  assert.deepEqual([g.totalMb, g.usedMb, g.freeMb, g.tempC], [24576, 2048, 22528, 47]);
  c.set({ 'hwmon/hwmon4/temp1_input': 61000, mem_info_vram_used: 10 * GB });
  assert.equal(measureAmd(findAmd(m.files)!, 8000).tempC, 61);
  assert.deepEqual(backendOrder('amd', 'llama').includes('cuda'), false);
});

test('a name that only Linux\'s own list knows, and a card nobody knows', () => {
  const m = machine();
  m.card(0, { device: '0x747e', vram: 16 * GB, used: 0 });
  assert.equal(findAmd(m.files)!.name, 'AMD Radeon RX 7700 XT / 7800 XT');
  const n = machine();
  n.card(0, { device: '0x9999', vram: 16 * GB, used: 0 });
  assert.equal(findAmd(n.files)!.name, 'AMD graphics card');
});

test('graphics inside a Ryzen are never taken for the main card, and their numbers are never called exact', () => {
  const m = machine();
  m.card(0, { device: '0x164e', revision: '0xc1', vram: 32 * GB, used: 0, gtt: 32 * GB, gttUsed: 0, builtIn: true });
  m.card(1, { vram: 16 * GB, used: 1 * GB });
  m.card(2, { vram: 24 * GB, used: 1 * GB });
  m.card(3, { vendor: '0x10de', vram: 48 * GB, used: 0 });
  assert.equal(findAmd(m.files)!.totalMb, 24576);
  const only = machine();
  const c = only.card(0, { device: '0x164e', revision: '0xc1', vram: GB / 2, used: GB / 4, gtt: 16 * GB, gttUsed: 1 * GB, builtIn: true });
  const g = measureAmd(findAmd(only.files)!, 6000);
  assert.equal(g.exact, false); assert.equal(g.builtIn, true); assert.match(g.name, /built in/);
  assert.equal(g.totalMb, 16896); assert.equal(g.freeMb, 6256, 'no more than ordinary memory really has');
  fs.rmSync(path.join(c.dir, 'hwmon'), { recursive: true });
  c.set({ gpu_metrics: Buffer.from([120, 0, 2, 1]) });
  assert.equal(findAmd(only.files)!.builtIn, true, 'also known by its report');
  c.set({ gpu_metrics: Buffer.from([120, 0, 1, 3]) });
  assert.equal(findAmd(only.files)!.builtIn, false);
});

test('a sleeping card: what it put aside still counts as used, and it is not asked for its temperature', () => {
  const m = machine();
  const c = m.card(0, { vram: 16 * GB, used: 0, gtt: 16 * GB, gttUsed: 9 * GB, status: 'suspended', edge: 40000 });
  const g = measureAmd(findAmd(m.files)!, 8000);
  assert.equal(g.asleep, true); assert.equal(g.usedMb, 9216); assert.equal(g.tempC, undefined);
  c.set({ 'power/runtime_status': 'active', mem_info_vram_used: 9 * GB });
  const w = measureAmd(findAmd(m.files)!, 8000);
  assert.equal(w.asleep, undefined); assert.equal(w.usedMb, 9216); assert.equal(w.tempC, 40);
});

test('after waking, a model that still waits in ordinary memory keeps its place on the card until it is back or gone', () => {
  const m = machine();
  const c = m.card(0, { vram: 16 * GB, used: 10 * GB, gtt: 16 * GB, gttUsed: 1 * GB }), card = findAmd(m.files)!, usedGb = () => measureAmd(card, 8000).usedMb / 1024;
  assert.equal(usedGb(), 10, 'awake, what programs keep in ordinary memory does not count');
  c.set({ 'power/runtime_status': 'suspending', mem_info_vram_used: 0, mem_info_gtt_used: 11 * GB }); assert.equal(usedGb(), 10);
  c.set({ 'power/runtime_status': 'suspended', mem_info_gtt_used: 6 * GB }); assert.equal(usedGb(), 10, 'not all of it is told while the card sleeps');
  c.set({ 'power/runtime_status': 'active', mem_info_gtt_used: 11 * GB }); assert.equal(usedGb(), 10, 'awake, but nothing is back yet');
  c.set({ mem_info_vram_used: 10 * GB, mem_info_gtt_used: 1 * GB }); assert.equal(usedGb(), 10);
  c.set({ mem_info_vram_used: 2 * GB }); assert.equal(usedGb(), 2, 'back in place, the plain number counts again');
  c.set({ 'power/runtime_status': 'suspended', mem_info_vram_used: 0, mem_info_gtt_used: 3 * GB }); measureAmd(card, 8000);
  c.set({ 'power/runtime_status': 'active', mem_info_gtt_used: 0 }); assert.equal(usedGb(), 0, 'unloaded');
});

test('a real card whose driver is ready later than the graphics inside the processor is still taken', async () => {
  const m = machine(), was = process.env.PATH; process.env.PATH = '';
  try {
    m.card(0, { device: '0x164e', revision: '0xc1', vram: GB / 2, used: 0, gtt: 16 * GB, gttUsed: 0, builtIn: true });
    const gpu = new SystemGpu(m.files);
    assert.equal((await gpu.measure(true)).builtIn, true);
    m.card(1, { vram: 24 * GB, used: 0 });
    assert.equal((await gpu.measure(true)).totalMb, 24576);
  } finally { process.env.PATH = was; }
});

test('no card, an old driver, and a card that stops answering', async () => {
  const m = machine();
  assert.equal(findAmd(m.files), null); assert.equal(findAmd({ ...m.files, drm: '/nothing/here' }), null);
  const c = m.card(0, {});
  assert.equal(findAmd(m.files), null, 'a driver that does not tell the memory');
  const was = process.env.PATH; process.env.PATH = '';                // no nvidia-smi, also where these tests run beside a real card
  try {
    const gpu = new SystemGpu(m.files);
    assert.ok(['system', 'apple'].includes((await gpu.measure(true)).kind));
    c.set({ mem_info_vram_total: 8 * GB, mem_info_vram_used: 0 });
    assert.equal((await gpu.measure(true)).kind, 'amd', 'the driver was ready a little later');
    fs.rmSync(path.join(c.dir, 'mem_info_vram_used'));
    await assert.rejects(gpu.measure(true), /could not be measured/, 'never replaced by a guess');
  } finally { process.env.PATH = was; }
});

test('a card that falls asleep is not reported as a broken sensor', async () => {
  const r = await makeRig({ heatEveryMs: 3_600_000 });
  try {
    const plain = r.gpu.measure.bind(r.gpu), look = async () => { await sleep(3); await r.core.governor.measure(); await r.core.heat.look(); };
    const told = () => r.core.governor.snapshot().events.filter((e: any) => /cannot be read|can be read again/.test(e.what)).length;
    r.gpu.tempC = 55; await look();
    r.gpu.tempC = undefined; r.gpu.measure = async () => ({ ...(await plain()), asleep: true }); await look();
    let v = r.core.heat.view().gpu;
    assert.equal(v.c, null); assert.equal(v.resting, true); assert.equal(v.lost, false);
    r.gpu.tempC = 50; r.gpu.measure = plain; await look();
    assert.equal(r.core.heat.view().gpu.c, 50); assert.equal(told(), 0);
    r.gpu.tempC = undefined; await look();
    v = r.core.heat.view().gpu;
    assert.equal(v.lost, true); assert.equal(told(), 1, 'a sensor that really stopped is still told');
  } finally { await r.close(); }
});
