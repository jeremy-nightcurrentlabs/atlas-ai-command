// The engine's own list of cards, Intel cards and cards of other makers, and the choice of one card among several.
// With stand-ins for the engine and for the files of Linux. Not tried on a real Intel, AMD or other card; the last test
// runs the real engine where it is installed, which here knows only a software stand-in for a card.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EngineDevices, cardEnv, isSoftware, listingEngine, matchCard, parseDevices, type Run } from '../src/core/engines/devices.ts';
import { SystemGpu, namedBuiltIn, type GpuReading } from '../src/core/gpu.ts';
import { findIntel } from '../src/core/intel.ts';
import { backendOrder } from '../src/core/engines/manifest.ts';
import { tmpDir } from './helpers.ts';

type Card = { name: string; total: number; free: number; type?: 'gpu' | 'igpu' | 'cpu' };
/** An engine like the real one: without a choice it lists the real cards, with one it lists the card at that place of Vulkan's list. */
function engine(cards: Card[]) {
  const line = (c: Card, i: number) => `  Vulkan${i}: ${c.name} (${c.total} MiB, ${c.free} MiB free)`;
  const state = { cards, fail: false, asked: [] as (string | undefined)[] };
  const run: Run = async (_exe, _args, env) => {
    state.asked.push(env.GGML_VK_VISIBLE_DEVICES);
    if (state.fail) throw new Error('timed out');
    const only = env.GGML_VK_VISIBLE_DEVICES;
    const shown = only === undefined ? state.cards.filter(c => c.type !== 'cpu') : state.cards[Number(only)] ? [state.cards[Number(only)]] : [];
    return `Available devices:\n${shown.length ? shown.map(line).join('\n') : '  (none)'}\n`;
  };
  return { state, devices: (everyMs = 30_000) => new EngineDevices({ exe: () => '/e/llama-b1-vulkan/llama-server', run, everyMs }) };
}
const SOFT: Card = { name: 'llvmpipe (LLVM 20.1.2, 256 bits)', total: 16087, free: 15391, type: 'cpu' };
const UHD: Card = { name: 'Intel(R) UHD Graphics 770 (ADL-S GT1)', total: 23900, free: 20000, type: 'igpu' };
const ARC: Card = { name: 'Intel(R) Arc(tm) A770 Graphics (DG2)', total: 16288, free: 15000 };
const XTX: Card = { name: 'AMD Radeon RX 7900 XTX (RADV NAVI31)', total: 24560, free: 23000 };
const RYZEN: Card = { name: 'AMD Radeon Graphics (RADV RAPHAEL_MENDOCINO)', total: 15700, free: 12000, type: 'igpu' };
const NVK: Card = { name: 'NVIDIA GeForce RTX 3060 (NVK GA106)', total: 12288, free: 12000 };
const VK = '/e/llama-b1-vulkan/llama-server', CUDA = '/e/llama-b1-cuda/llama-server';
const reading = (r: Partial<GpuReading>): GpuReading => ({ kind: 'amd', name: '', totalMb: 0, freeMb: 0, usedMb: 0, exact: true, at: 0, ...r });

// Linux names the place of a card like 0000:03:00.0, and Windows allows no folder with such a name. Atlas looks for Intel cards this way on Linux only.
const noSeats = process.platform === 'win32' ? 'folders named like the places of cards on Linux cannot be made on Windows' : false;
/** Stand-ins for what Linux shows of Intel cards: where the card sits, its driver, and for a card of its own its sensors. */
function machine() {
  const root = tmpDir('cards'), drm = path.join(root, 'drm'), pci = path.join(root, 'pci.ids');
  fs.mkdirSync(drm); fs.mkdirSync(path.join(root, 'drivers', 'i915'), { recursive: true }); fs.mkdirSync(path.join(root, 'drivers', 'xe'));
  fs.writeFileSync(pci, '8086  Intel Corporation\n\t4680  AlderLake-S GT1\n\t56a0  DG2 [Arc A770]\n\te20b  Battlemage G21 [Arc B580]\n1002  Advanced Micro Devices, Inc. [AMD/ATI]\n\t56a0  Not this one\n');
  return {
    files: { drm, cardNames: [], pciNames: [pci] },
    intel(n: number, seat: string, device: string, o: { driver?: string; temp?: number; status?: string } = {}) {
      const dir = path.join(root, 'seats', seat);
      fs.mkdirSync(path.join(dir, 'power'), { recursive: true }); fs.mkdirSync(path.join(drm, `card${n}`));
      fs.symlinkSync(dir, path.join(drm, `card${n}`, 'device')); fs.symlinkSync(path.join(root, 'drivers', o.driver ?? 'i915'), path.join(dir, 'driver'));
      fs.writeFileSync(path.join(dir, 'vendor'), '0x8086\n'); fs.writeFileSync(path.join(dir, 'device'), device + '\n'); fs.writeFileSync(path.join(dir, 'power', 'runtime_status'), (o.status ?? 'active') + '\n');
      if (o.temp !== undefined) { const h = path.join(dir, 'hwmon', 'hwmon3'); fs.mkdirSync(h, { recursive: true }); fs.writeFileSync(path.join(h, 'name'), (o.driver ?? 'i915') + '\n'); fs.writeFileSync(path.join(h, 'temp1_input'), `${o.temp}\n`); }
      return dir;
    },
  };
}
/** Without nvidia-smi, also where these tests run beside a real card. */
async function noNvidia<T>(f: () => Promise<T>): Promise<T> { const was = process.env.PATH; process.env.PATH = ''; try { return await f(); } finally { process.env.PATH = was; } }

test('the engine\'s list is read as cards, and software stand-ins are never cards', () => {
  const out = 'ggml_vulkan: Found 2 Vulkan devices:\nAvailable devices:\n  Vulkan0: Intel(R) Arc(tm) A770 Graphics (DG2) (16288 MiB, 15000 MiB free)\r\n  Vulkan1: llvmpipe (LLVM 20.1.2, 256 bits) (16087 MiB, 15391 MiB free)\n  Vulkan2: Odd (0 MiB, 0 MiB free)\n  Vulkan3: More free than there is (100 MiB, 900 MiB free)\nsomething else\n';
  assert.deepEqual(parseDevices(out), [{ id: 'Vulkan0', name: 'Intel(R) Arc(tm) A770 Graphics (DG2)', totalMb: 16288, freeMb: 15000 }, { id: 'Vulkan3', name: 'More free than there is', totalMb: 100, freeMb: 100 }]);
  assert.equal(parseDevices(out, true).length, 3);
  assert.deepEqual(parseDevices('Available devices:\n  (none)\n'), []); assert.deepEqual(parseDevices(''), []);
  for (const n of ['llvmpipe (LLVM 17.0.6, 256 bits)', 'lavapipe', 'SwiftShader Device (Subzero)', 'Microsoft Basic Render Driver']) assert.equal(isSoftware(n), true, n);
  assert.equal(isSoftware(XTX.name), false);
});

test('the engine is started seldom, and one that is missing or does not answer breaks nothing', async () => {
  const e = engine([XTX]), d = e.devices();
  const all = await Promise.all([d.list(), d.list(), d.list()]);
  assert.equal(all[0]![0].totalMb, 24560); assert.equal(d.runs, 1, 'asked at the same time, started once');
  for (let i = 0; i < 20; i++) await d.list();
  assert.equal(d.runs, 1, 'measuring every two seconds does not start it again');
  const often = e.devices(0);
  await often.list(); await often.list(); assert.equal(often.runs, 2);
  e.state.fail = true;
  assert.deepEqual((await often.list())?.map(x => x.name), [XTX.name], 'the last list stays for a while');
  const tries = often.runs; await often.list(); await often.list();
  assert.equal(often.runs, tries, 'an engine that did not answer is not started again at once');
  assert.equal(await engine([XTX]).devices().list().then(() => 1), 1);
  const dead = engine([XTX]); dead.state.fail = true;
  assert.equal(await dead.devices().list(), null);
  const none = new EngineDevices({ exe: () => null, run: async () => { throw new Error('never started'); } });
  assert.equal(await none.list(), null); assert.equal(none.runs, 0);
  assert.equal(listingEngine([tmpDir('no-engines')]), null);
  const gpu = new SystemGpu({ drm: '/nothing/here', cardNames: [], pciNames: [] }, none);
  assert.equal((await noNvidia(() => gpu.measure(true))).kind, process.platform === 'darwin' && process.arch === 'arm64' ? 'apple' : 'system');
});

test('of several cards the engine gets the one that is measured', async () => {
  const e = engine([SOFT, UHD, XTX, RYZEN]), d = e.devices();
  const amd = reading({ kind: 'amd', name: 'AMD Radeon RX 7900 XTX', totalMb: 24576 });
  assert.deepEqual(await cardEnv(amd, VK, d), { GGML_VK_VISIBLE_DEVICES: '2' }, 'the place in Vulkan\'s own list, which counts the software stand-in too');
  const runs = d.runs;
  assert.deepEqual(await cardEnv(reading({ kind: 'amd', name: 'AMD Radeon Graphics (built in, memory shared with the system)', builtIn: true, exact: false, totalMb: 16000 }), VK, d), { GGML_VK_VISIBLE_DEVICES: '3' });
  assert.deepEqual(await cardEnv(reading({ kind: 'intel', name: 'x', card: UHD.name, totalMb: 23900 }), '/e/sd-m-vulkan/sd-server', d), { GGML_VK_VISIBLE_DEVICES: '1' });
  assert.equal(d.runs, runs, 'the places are found out once');
  assert.deepEqual(await cardEnv(amd, CUDA, d), {}, 'an engine that is not for Vulkan gets nothing');
  assert.deepEqual(await cardEnv(reading({ kind: 'nvidia', name: 'NVIDIA GeForce RTX 3090', totalMb: 24576 }), CUDA, d), {});
  assert.deepEqual(await cardEnv(reading({ kind: 'system', name: 'No graphics card found: using the processor' }), VK, d), {});
  assert.deepEqual(await cardEnv(reading({ kind: 'nvidia', name: 'NVIDIA GeForce RTX 3090', totalMb: 24576 }), VK, d), {}, 'a card the engine does not list');
  process.env.GGML_VK_VISIBLE_DEVICES = '0';
  try { assert.deepEqual(await cardEnv(amd, VK, d), {}, 'the owner\'s own choice stays'); } finally { delete process.env.GGML_VK_VISIBLE_DEVICES; }
  assert.deepEqual(await cardEnv(amd, VK, engine([SOFT, XTX]).devices()), {}, 'one card: nothing to choose');
  const dead = engine([UHD, XTX]); dead.state.fail = true;
  assert.deepEqual(await cardEnv(amd, VK, dead.devices()), {});
  assert.deepEqual(await cardEnv(amd, VK, new EngineDevices({ exe: () => null })), {}, 'no engine yet');
});

test('cards that cannot be told apart are left to the engine, and the same card under two drivers is not mixed up', async () => {
  const list = parseDevices(engine([XTX, { ...XTX }, RYZEN]).state.cards.map((c, i) => `  Vulkan${i}: ${c.name} (${c.total} MiB, ${c.free} MiB free)`).join('\n'));
  assert.equal(matchCard({ kind: 'amd', name: 'AMD Radeon RX 7900 XTX', totalMb: 24576 }, list), null);
  assert.equal(matchCard({ kind: 'amd', name: 'AMD Radeon Graphics', totalMb: 15000, builtIn: true }, list)?.id, 'Vulkan2');
  const two = parseDevices('  Vulkan0: AMD Radeon Pro (RADV A) (8100 MiB, 8000 MiB free)\n  Vulkan1: AMD Radeon Pro (RADV B) (16300 MiB, 16000 MiB free)\n');
  assert.equal(matchCard({ kind: 'amd', name: 'AMD graphics card', totalMb: 16384 }, two)?.id, 'Vulkan1', 'by the size of its memory');
  assert.equal(matchCard({ kind: 'other', name: 'x', totalMb: 1 }, two), null);
  // Vulkan's own list has the card twice, the engine's list once: the place of the one the engine keeps is taken.
  const e = engine([{ ...XTX, name: 'AMD Radeon RX 7900 XTX', type: 'cpu' }, XTX, UHD]);
  assert.deepEqual(await cardEnv(reading({ kind: 'amd', name: 'AMD Radeon RX 7900 XTX', totalMb: 24576 }), VK, e.devices()), { GGML_VK_VISIBLE_DEVICES: '1' });
});

test('an Intel card is found, with memory from the engine that is never called exact', { skip: noSeats }, async () => {
  const m = machine();
  m.intel(0, '0000:00:02.0', '0x4680');
  const arc = m.intel(1, '0000:03:00.0', '0x56a0', { temp: 52000 });
  assert.deepEqual(findIntel(m.files), { dir: path.join(m.files.drm, 'card1', 'device'), name: 'Intel Arc A770', builtIn: false });
  const e = engine([UHD, ARC]), d = e.devices(0);
  const gpu = new SystemGpu(m.files, d);
  const g = await noNvidia(() => gpu.measure(true));
  assert.deepEqual([g.kind, g.name, g.card, g.totalMb, g.freeMb, g.usedMb, g.exact, g.builtIn, g.tempC], ['intel', 'Intel Arc A770', ARC.name, 16288, 15000, 1288, false, undefined, 52]);
  assert.deepEqual(backendOrder(g.kind, 'llama'), process.platform === 'darwin' ? ['metal'] : ['vulkan', 'cpu']);
  assert.deepEqual(await cardEnv(g, VK, d), { GGML_VK_VISIBLE_DEVICES: '1' });
  fs.writeFileSync(path.join(arc, 'power', 'runtime_status'), 'suspended\n');
  const s = await noNvidia(() => gpu.measure(true));
  assert.equal(s.asleep, true); assert.equal(s.tempC, undefined);
  // Before the engine is on the computer the card is named, and no number is made up for it.
  const early = await noNvidia(() => new SystemGpu(m.files, new EngineDevices({ exe: () => null })).measure(true));
  assert.equal(early.kind, 'system'); assert.match(early.name, /^Intel Arc A770: its memory is measured once a model has been started$/); assert.equal(early.exact, false);
  const noDriver = await noNvidia(() => new SystemGpu(m.files, engine([SOFT]).devices()).measure(true));
  assert.equal(noDriver.kind, 'system'); assert.match(noDriver.name, /Intel Arc A770: the engine cannot use this card/);
});

test('graphics inside an Intel processor share ordinary memory', { skip: noSeats }, async () => {
  const m = machine();
  m.intel(0, '0000:00:02.0', '0x4680', { driver: 'xe' });
  assert.equal(findIntel(m.files)!.builtIn, true);
  const g = await noNvidia(() => new SystemGpu(m.files, engine([SOFT, { ...UHD, free: 99_000_000 }]).devices()).measure(true));
  assert.deepEqual([g.kind, g.builtIn, g.exact, g.totalMb, g.card], ['intel', true, false, 23900, UHD.name]);
  assert.equal(g.name, 'Intel UHD Graphics 770 (ADL-S GT1) (built in, memory shared with the system)'); assert.ok(g.freeMb < 23900, 'no more than ordinary memory really has');
  const early = await noNvidia(() => new SystemGpu(m.files, null).measure(true));
  assert.deepEqual([early.kind, early.builtIn, early.exact, early.name], ['intel', true, false, 'Intel graphics (built in, memory shared with the system)']);
  // A card of another maker beside it comes first.
  const both = await noNvidia(() => new SystemGpu(m.files, engine([UHD, NVK]).devices()).measure(true));
  assert.deepEqual([both.kind, both.name, both.totalMb, both.exact, both.builtIn], ['other', NVK.name, 12288, false, undefined]);
  assert.deepEqual(backendOrder(both.kind, 'llama').includes('cuda'), false);
});

test('any other card the engine can use is measured through the engine', async () => {
  const none = { drm: '/nothing/here', cardNames: [], pciNames: [] };
  const e = engine([SOFT, { name: 'AMD Radeon(TM) Graphics', total: 16000, free: 99_000_000, type: 'igpu' }, { name: 'AMD Radeon RX 7800 XT', total: 16300, free: 15000 }]);
  const g = await noNvidia(() => new SystemGpu(none, e.devices()).measure(true));
  assert.deepEqual([g.kind, g.name, g.exact, g.totalMb, g.freeMb], ['amd', 'AMD Radeon RX 7800 XT', false, 16300, 15000]);
  assert.deepEqual(await cardEnv(g, VK, e.devices()), { GGML_VK_VISIBLE_DEVICES: '2' });
  const only = await noNvidia(() => new SystemGpu(none, engine([{ name: 'AMD Radeon(TM) Graphics', total: 16000, free: 99_000_000, type: 'igpu' }]).devices()).measure(true));
  assert.deepEqual([only.kind, only.builtIn, only.exact], ['amd', true, false]); assert.ok(only.freeMb <= 16000);
  const soft = await noNvidia(() => new SystemGpu(none, engine([SOFT]).devices()).measure(true));
  assert.ok(['system', 'apple'].includes(soft.kind), 'a software stand-in is no card');
  for (const [n, b] of [[ARC.name, false], [UHD.name, true], ['Intel(R) Arc(tm) Graphics (MTL)', true], ['Intel(R) Arc(TM) B580 Graphics', false], [XTX.name, false], ['AMD Radeon 780M Graphics', true], [NVK.name, false]] as [string, boolean][]) assert.equal(namedBuiltIn(n), b, n);
  process.env.ATLAS_NO_GPU = '1';
  try { assert.equal((await new SystemGpu(none, e.devices()).measure(true)).kind === 'amd', false); } finally { delete process.env.ATLAS_NO_GPU; }
});

test('the real engine, where it is installed, answers in the form that is read here', async t => {
  const exe = listingEngine();
  if (!exe) return t.skip('no Vulkan build of the text engine on this computer');
  const d = new EngineDevices();
  const list = await d.list();
  assert.ok(Array.isArray(list), 'it answered within the time limit'); assert.equal(d.runs, 1);
  for (const c of list!) { assert.ok(c.totalMb > 0 && c.freeMb <= c.totalMb); assert.equal(isSoftware(c.name), false); }
});
