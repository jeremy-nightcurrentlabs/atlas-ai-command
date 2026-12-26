// Cards that are not NVIDIA's (AMD, Intel and others) are reached through Vulkan. What is the same there, what differs,
// and what Atlas does when Vulkan is missing. The first tests hold the NVIDIA path to what it was before any of this.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FakeGpu, PretendSupervisor, sleep, tmpDir, until } from './helpers.ts';
import { makeBrain } from '../src/core/brains/adapters.ts';
import { engineEnv, logTail, stopWords } from '../src/core/engines/supervisor.ts';
import { CardWatch, parseDevices, vulkanAdvice, type Look } from '../src/core/engines/watch.ts';
import { Governor } from '../src/core/governor.ts';
import type { GpuReading } from '../src/core/gpu.ts';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
const kv = (k: string, type: number, v: Buffer) => Buffer.concat([str(k), u32(type), v]);
const M = 1048576;
/** Two model files: an ordinary one, and one made of experts (only its start is written; the rest is empty space). */
function models() {
  const dir = tmpDir('vulkan');
  const parts: [string, number][] = [['token_embd.weight', 32 * M], ['blk.0.ffn_down_exps.weight', 64 * M], ['blk.0.ffn_gate_up_exps.weight', 96 * M], ['blk.0.attn_q.weight', 8 * M]];
  const meta = [kv('general.architecture', 8, str('tiny')), kv('tiny.block_count', 4, u32(2)), kv('tiny.expert_count', 4, u32(256)), kv('tiny.expert_used_count', 4, u32(8))];
  let at = 0; const list = parts.map(([n, size]) => { const b = Buffer.concat([str(n), u32(1), u64(size), u32(24), u64(at)]); at += size; return b; });
  const start = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(parts.length), u64(meta.length), ...meta, ...list]);
  const moe = path.join(dir, 'moe.gguf'); fs.writeFileSync(moe, start); fs.truncateSync(moe, Math.ceil(start.length / 32) * 32 + at);
  const plain = path.join(dir, 'plain.gguf'); fs.writeFileSync(plain, Buffer.alloc(3 * M));
  return { dir, moe, plain };
}
const CUDA = { CUDA_MODULE_LOADING: 'EAGER', CUDA_DEVICE_ORDER: 'PCI_BUS_ID', CUDA_VISIBLE_DEVICES: '0' };
const KEY = ' --api-key-file /data/engine-key';
const LLAMA = (model: string, place: string, more = KEY) => `-m <dir>/${model}.gguf --host 127.0.0.1 --port {port} -c 8192 ${place} -np 1 --no-webui --jinja${more}`;
const SD = '--listen-ip 127.0.0.1 --listen-port {port} --no-media-view';
// Program, arguments, settings for the engine, how long it may take to be ready, and where it is asked if it is ready:
// written down from Atlas as it was before other cards were looked at (commit 794e5e8, the same as 8cdc763 here).
const BEFORE: Record<string, [string, string, Record<string, string> | null, number, string]> = {
  'text': ['/engines/llama-server', LLAMA('plain', '-ngl 999'), null, 240000, '/health'],
  'text, no key': ['/engines/llama-server', LLAMA('plain', '-ngl 999', ''), null, 240000, '/health'],
  'text, all options': ['/engines/llama-server', '-m <dir>/plain.gguf --host 127.0.0.1 --port {port} -c 32768 -ngl 20 --flash-attn off -np 1 --no-webui --jinja --api-key-file /data/engine-key --mmproj /m/eyes.gguf --threads 6', null, 240000, '/health'],
  'text, with an add-on': ['/engines/llama-server', LLAMA('plain', '-ngl 999', KEY + ' --lora /m/add-on.gguf'), null, 240000, '/health'],
  'experts, whole on the card': ['/engines/llama-server', LLAMA('moe', '-ngl 999'), null, 240000, '/health'],
  'experts, shared, best way': ['/engines/llama-server', LLAMA('moe', '--cache-ram 8192 --moe-cache-fit --fit on --fit-target 1024'), CUDA, 600000, '/health'],
  'experts, shared, little ordinary memory': ['/engines/llama-server', LLAMA('moe', '--cache-ram 0 --moe-cache-fit --fit on --fit-target 1524 --load-mode mmap --flash-attn off'), CUDA, 600000, '/health'],
  'experts, shared, whole layers': ['/engines/llama-server', LLAMA('moe', '--cache-ram 4640 --fit on --fit-target 2048'), CUDA, 600000, '/health'],
  'experts, shared, all experts in ordinary memory': ['/engines/llama-server', LLAMA('moe', '--cache-ram 0 -ngl 999 --cpu-moe --fit off'), CUDA, 600000, '/health'],
  'experts, shared, the owner chose a card': ['/engines/llama-server', LLAMA('moe', '--cache-ram 8192 --moe-cache-fit --fit on --fit-target 1024'), { CUDA_MODULE_LOADING: 'EAGER' }, 600000, '/health'],
  'picture': ['/engines/sd-server', SD + KEY + ' --diffusion-model /m/d.gguf --llm /m/l.gguf --vae /m/v.safetensors --cfg-scale 1 --steps 8 --offload-to-cpu', null, 300000, '/sdcpp/v1/capabilities'],
  'picture, all options': ['/engines/sd-server', SD + ' -m /m/full.safetensors --cfg-scale 4.5 --steps 20 --vae-tiling', null, 300000, '/sdcpp/v1/capabilities'],
  'video': ['/engines/sd-server', SD + KEY + ' --diffusion-model /m/low.gguf --high-noise-diffusion-model /m/high.gguf --t5xxl /m/t5.gguf --vae /m/v.safetensors --offload-to-cpu', null, 600000, '/sdcpp/v1/capabilities'],
  'video, one model': ['/engines/sd-server', SD + ' --diffusion-model /m/d.gguf --t5xxl /m/t5.gguf --vae /m/v.safetensors --offload-to-cpu', null, 600000, '/sdcpp/v1/capabilities'],
};
/** Every way Atlas starts an engine, by the names above. */
async function allSpecs(f: { dir: string; moe: string; plain: string }, cardEnv?: (engine: string) => Record<string, string> | undefined) {
  const out: typeof BEFORE = {};
  const one = async (name: string, kind: string, config: any, room?: any, key = true) => {
    const env = { resolveExe: async (e: string) => `/engines/${e}-server`, logDir: '/logs', keyFile: key ? '/data/engine-key' : undefined, cardEnv };
    const s = await makeBrain({ id: 'b1', name: 'B', kind, config } as any).engineSpec!(env as any, room);
    assert.deepEqual(Object.keys(s).sort(), ['args', 'cmd', ...(s.env ? ['env'] : []), 'healthHeaders', 'healthPath', 'label', 'logFile', 'readyTimeoutMs'], name);
    assert.equal(s.logFile, path.join('/logs', 'engine-b1.log'));
    out[name] = [s.cmd, s.args.join(' ').replaceAll(f.dir + path.sep, '<dir>/'), s.env ?? null, s.readyTimeoutMs!, s.healthPath];
  };
  const chosen = process.env.CUDA_VISIBLE_DEVICES; delete process.env.CUDA_VISIBLE_DEVICES;
  try {
    await one('text', 'builtin-text', { modelPath: f.plain });
    await one('text, no key', 'builtin-text', { modelPath: f.plain }, undefined, false);
    await one('text, all options', 'builtin-text', { modelPath: f.plain, ctx: 32768, gpuLayers: 20, flashAttention: 'off', mmprojPath: '/m/eyes.gguf', extraArgs: ['--threads', '6'] });
    await one('text, with an add-on', 'builtin-text', { modelPath: f.plain, loraPath: '/m/add-on.gguf' });
    await one('experts, whole on the card', 'builtin-text', { modelPath: f.moe });
    await one('experts, shared, best way', 'builtin-text', { modelPath: f.moe }, { step: 0, keepFreeMb: 1024, ramFreeMb: 20000 });
    await one('experts, shared, little ordinary memory', 'builtin-text', { modelPath: f.moe, flashAttention: 'off' }, { step: 0, keepFreeMb: 1524, ramFreeMb: 7000 });
    await one('experts, shared, whole layers', 'builtin-text', { modelPath: f.moe }, { step: 1, keepFreeMb: 1024, ramFreeMb: 12000 });
    await one('experts, shared, all experts in ordinary memory', 'builtin-text', { modelPath: f.moe }, { step: 2, keepFreeMb: 1024, ramFreeMb: 3000 });
    process.env.CUDA_VISIBLE_DEVICES = '1';
    await one('experts, shared, the owner chose a card', 'builtin-text', { modelPath: f.moe }, { step: 0, keepFreeMb: 1024, ramFreeMb: 20000 });
    delete process.env.CUDA_VISIBLE_DEVICES;
    await one('picture', 'builtin-image', { diffusionModel: '/m/d.gguf', llm: '/m/l.gguf', vae: '/m/v.safetensors' });
    await one('picture, all options', 'builtin-image', { model: '/m/full.safetensors', cfg: 4.5, steps: 20, offloadToCpu: false, extraArgs: ['--vae-tiling'] }, undefined, false);
    await one('video', 'builtin-video', { diffusionModel: '/m/low.gguf', highNoiseModel: '/m/high.gguf', t5xxl: '/m/t5.gguf', vae: '/m/v.safetensors' });
    await one('video, one model', 'builtin-video', { diffusionModel: '/m/d.gguf', t5xxl: '/m/t5.gguf', vae: '/m/v.safetensors' }, undefined, false);
  } finally { if (chosen === undefined) delete process.env.CUDA_VISIBLE_DEVICES; else process.env.CUDA_VISIBLE_DEVICES = chosen; }
  return out;
}

test('every engine is started with the same arguments and settings as before other cards were looked at', async () => {
  assert.deepEqual(await allSpecs(models()), BEFORE);
});

test('the one place that ties an engine to a card adds its settings and changes nothing else; without it nothing is added', async () => {
  const f = models(), vk = { GGML_VK_VISIBLE_DEVICES: '1' };
  const tied = await allSpecs(f, () => vk);
  for (const [name, [cmd, args, env, ms, health]] of Object.entries(BEFORE)) assert.deepEqual(tied[name], [cmd, args, { ...(env ?? {}), ...vk }, ms, health], name);
  // A place that gives nothing, or fails, leaves the engine as it was.
  assert.deepEqual(await allSpecs(f, () => undefined), BEFORE);
  assert.deepEqual(await allSpecs(f, () => { throw new Error('not known'); }), BEFORE);
});

test('an engine program gets the settings it had before: the owner\'s own, none that look like a secret, and the folder of its libraries', () => {
  const from = { HOME: '/home/a', PATH: '/usr/bin', LD_LIBRARY_PATH: '/opt/lib', CUDA_VISIBLE_DEVICES: '1', HF_TOKEN: 'x', OPENAI_API_KEY: 'x', MY_PASSWORD: 'x', https_proxy: 'http://p', NO_PROXY: 'x', GGML_VK_VISIBLE_DEVICES: '0', GONE: undefined };
  const kept = { HOME: '/home/a', PATH: '/usr/bin', CUDA_VISIBLE_DEVICES: '1', GGML_VK_VISIBLE_DEVICES: '0' };
  assert.deepEqual(engineEnv('/e/llama/llama-server', {}, from, 'linux'), { ...kept, LD_LIBRARY_PATH: '/e/llama:/opt/lib' });
  assert.deepEqual(engineEnv('/e/llama/llama-server', CUDA, from, 'linux'), { ...kept, ...CUDA, LD_LIBRARY_PATH: '/e/llama:/opt/lib' });
  assert.deepEqual(engineEnv('/e/llama/llama-server', {}, { HOME: '/home/a' }, 'linux'), { HOME: '/home/a', LD_LIBRARY_PATH: '/e/llama:' });
  assert.deepEqual(engineEnv('/e/sd/sd-server', {}, from, 'darwin'), { ...kept, LD_LIBRARY_PATH: '/opt/lib', DYLD_LIBRARY_PATH: '/e/sd:' });
  assert.deepEqual(engineEnv('/e/sd/sd-server.exe', {}, { Path: 'C:\\Windows' }, 'win32'), { Path: 'C:\\Windows', PATH: '/e/sd;C:\\Windows' });
  // A stand-in engine named without its folder gets no library folder.
  assert.deepEqual(engineEnv('node', {}, from, 'linux'), { ...kept, LD_LIBRARY_PATH: '/opt/lib' });
});

test('the cards an engine can use are read from its own answer, in the form of either engine', () => {
  // The text engine b13528 on a computer with only a renderer that works on the processor, shown because it was asked for by number.
  assert.deepEqual(parseDevices('Available devices:\n  Vulkan0: llvmpipe (LLVM 20.1.2, 256 bits) (16087 MiB, 15688 MiB free)\n'), [{ id: 'Vulkan0', name: 'llvmpipe (LLVM 20.1.2, 256 bits)', totalMb: 16087, freeMb: 15688 }]);
  assert.deepEqual(parseDevices('Available devices:\n  Vulkan0: AMD Radeon RX 7900 XTX (RADV NAVI31) (24560 MiB, 23012 MiB free)\n  Vulkan1: AMD Radeon Graphics (RADV RAPHAEL_MENDOCINO) (15700 MiB, 9000 MiB free)\n').map(d => [d.id, d.totalMb]), [['Vulkan0', 24560], ['Vulkan1', 15700]]);
  assert.deepEqual(parseDevices('Available devices:\r\n  CUDA0: NVIDIA GeForce RTX 4080 (16376 MiB, 15000 MiB free)\r\n')[0], { id: 'CUDA0', name: 'NVIDIA GeForce RTX 4080', totalMb: 16376, freeMb: 15000 });
  assert.deepEqual(parseDevices('Available devices:\n  (none)\n'), []);
  // The picture engine: its start-up lines, then a name and a description with a tab between. The processor is not a card.
  const sd = 'ggml_vulkan: Found 1 Vulkan devices:\nggml_vulkan: 0 = Intel(R) Arc(tm) A770 Graphics (DG2) (Intel open-source Mesa driver) | uma: 0 | fp16: 1 | bf16: 0\nload_backend: loaded Vulkan backend from /e/libggml-vulkan.so\nload_backend: loaded CPU backend from /e/libggml-cpu-haswell.so\nVulkan0\tIntel(R) Arc(tm) A770 Graphics (DG2)\nCPU\tIntel(R) Xeon(R) Processor @ 2.10GHz\n';
  assert.deepEqual(parseDevices(sd), [{ id: 'Vulkan0', name: 'Intel(R) Arc(tm) A770 Graphics (DG2)' }]);
  assert.deepEqual(parseDevices('ggml_vulkan: No devices found.\nload_backend: loaded CPU backend from /e/libggml-cpu-haswell.so\nCPU\tIntel(R) Xeon(R) Processor @ 2.10GHz\n'), []);
});

test('why an engine stopped is told from its own words, for NVIDIA cards and for all others alike', () => {
  assert.equal(stopWords('CUDA error: an illegal memory access was encountered\n  current device: 0, in function ggml_cuda_compute_forward'), 'card');
  // The words of the Vulkan engine (ggml-vulkan.cpp and ggml-vulkan-buffers.cpp at b13528).
  assert.equal(stopWords('ggml_vulkan: device lost on Vulkan0\n'), 'card');
  assert.equal(stopWords('ggml_vulkan: device lost on Vulkan0, likely caused by previous submission (nodes 12 to 40):\n'), 'card');
  assert.equal(stopWords("terminate called after throwing an instance of 'vk::DeviceLostError'\n  what():  vk::Queue::submit: ErrorDeviceLost\n"), 'card');
  assert.equal(stopWords('ggml_vulkan: Device memory allocation of size 1073741824 failed.\nggml_vulkan: vk::Device::allocateMemory: ErrorOutOfDeviceMemory\n'), 'memory');
  assert.equal(stopWords('ggml_vulkan: Memory allocation of size 4096 failed.\nggml_vulkan: Requested buffer size exceeds device buffer size limit\n'), 'memory');
  assert.equal(stopWords('ggml_vulkan: No suitable memory type found\n'), 'memory');
  // A card with no room left often gives up right after: it was the memory.
  assert.equal(stopWords('ggml_vulkan: Device memory allocation of size 99 failed.\nggml_vulkan: device lost on Vulkan0\n'), 'memory');
  assert.equal(stopWords('ggml_backend_cuda_buffer_type_alloc_buffer: allocating 9000.00 MiB on device 0: cudaMalloc failed: out of memory\nCUDA error: out of memory'), 'memory');
  // For an NVIDIA card nothing is read differently from before.
  assert.equal(stopWords('CUDA error: out of memory\nCUDA error: an illegal memory access was encountered'), 'card');
  assert.equal(stopWords('srv  load_model: loading model\nslot release: id 0 | stop processing'), null);
  assert.equal(stopWords(''), null);
  const dir = tmpDir('vulkan-log'), file = path.join(dir, 'engine.log');
  fs.writeFileSync(file, 'x'.repeat(50_000) + '\nggml_vulkan: device lost on Vulkan0\n');
  assert.equal(logTail(file).length, 20_000); assert.equal(stopWords(logTail(file)), 'card');
  assert.equal(logTail(path.join(dir, 'none.log')), '');
});

const look = (more: Partial<Look> = {}): Look => ({ platform: 'linux', cards: 1, library: true, drivers: 2, nodes: 1, open: 1, user: 'ada', ...more });
test('what to install or change is said in plain words, for what is really missing', () => {
  assert.match(vulkanAdvice(look({ library: false })), /Vulkan, which the engines need to reach the card, is not installed\. On Ubuntu, run: sudo apt install libvulkan1 mesa-vulkan-drivers$/);
  assert.match(vulkanAdvice(look({ drivers: 0 })), /The Vulkan driver for the card is not installed\. On Ubuntu, run: sudo apt install libvulkan1 mesa-vulkan-drivers$/);
  assert.match(vulkanAdvice(look({ drivers: 0 }), true), /NVIDIA's own driver/);
  assert.match(vulkanAdvice(look({ open: 0 })), /The account Atlas runs as \(ada\) is not allowed to use the card\. Run: sudo usermod -aG render,video ada and then sign out and in again/);
  assert.match(vulkanAdvice(look({ open: 0, user: 'odd name;rm' })), /sudo usermod -aG render,video \$USER and then/);
  assert.match(vulkanAdvice(look({ nodes: 0, open: 0 })), /Linux has not started a driver for the card/);
  assert.match(vulkanAdvice(look()), /does not offer this card.*sudo apt install libvulkan1 mesa-vulkan-drivers.*sudo usermod -aG render,video ada/);
  assert.match(vulkanAdvice(look({ platform: 'win32' })), /newest driver for the card from its maker/);
  for (const l of [look({ library: false }), look({ drivers: 0 }), look({ open: 0 }), look({ nodes: 0 }), look(), look({ platform: 'win32' })]) assert.doesNotMatch(vulkanAdvice(l), /[—–!]|undefined/);
});

const amd = (): GpuReading => ({ kind: 'amd', name: 'AMD Radeon RX 7800 XT', totalMb: 16368, freeMb: 15000, usedMb: 1368, exact: true, tempC: 41, at: Date.now() });
test('a card the engines cannot reach is not counted: Atlas says so, counts ordinary memory, and takes the card back when it works', async () => {
  let reading = amd(), found: any = [], l = look({ library: false }), asked = 0;
  const said: string[] = [];
  const w = new CardWatch({ measure: async () => reading }, m => said.push(m), { ask: async () => { asked++; return found; }, look: () => l });
  assert.deepEqual(await w.measure(), reading, 'nothing changes before an engine was asked');
  await w.check('llama', '/e/llama-server');
  assert.equal(said.length, 1);
  assert.match(said[0], /^The graphics card cannot be used yet, so models run on the processor, which is much slower\. Vulkan, .* is not installed\. On Ubuntu, run: sudo apt install libvulkan1 mesa-vulkan-drivers$/);
  const r = await w.measure();
  assert.equal(r.kind, 'system'); assert.equal(r.exact, false, 'never an exact number for memory that is not the card\'s');
  assert.match(r.name, /^AMD Radeon RX 7800 XT: cannot be used yet, using the processor$/);
  assert.ok(r.totalMb !== 16368 && r.freeMb <= r.totalMb && r.usedMb === r.totalMb - r.freeMb);
  // It is said again at the next load, without asking the engine more than once a minute.
  await w.check('llama', '/e/llama-server'); await w.check('sd', '/e/sd-server');
  assert.equal(said.length, 3); assert.equal(asked, 2);
  // The owner installed what was missing. A minute later the engines are asked again.
  found = [{ id: 'Vulkan0', name: 'AMD Radeon RX 7800 XT (RADV NAVI32)' }];
  (w as any).asked.clear();
  await w.check('llama', '/e/llama-server');
  assert.equal((await w.measure()).kind, 'system', 'the other engine has not been asked yet');
  await w.check('sd', '/e/sd-server');
  assert.deepEqual(await w.measure(), reading); assert.equal(said.at(-1), 'The graphics card can be used now.'); assert.equal(w.why, null);
  // An engine that finds its card is not asked again.
  asked = 0; await w.check('llama', '/e/llama-server'); assert.equal(asked, 0); assert.equal(said.length, 4);
});

test('an engine that could not be asked, a computer without a card, and an NVIDIA card change nothing', async () => {
  const said: string[] = [];
  const make = (reading: GpuReading, found: any, l = look()) => new CardWatch({ measure: async () => reading }, m => said.push(m), { ask: async () => found, look: () => l });
  const unknown = make(amd(), null);
  await unknown.check('llama', '/e/llama-server');
  assert.equal((await unknown.measure()).kind, 'amd'); assert.equal(said.length, 0);
  const failing = new CardWatch({ measure: async () => amd() }, m => said.push(m), { ask: async () => { throw new Error('no such program'); }, look });
  await failing.check('llama', '/e/llama-server'); assert.equal(said.length, 0);
  // No card at all: the processor is the plan, and nobody is told to install anything.
  const none: GpuReading = { kind: 'system', name: 'No graphics card found: using the processor', totalMb: 32000, freeMb: 20000, usedMb: 12000, exact: false, at: 1 };
  const bare = make(none, [], look({ cards: 0 }));
  await bare.check('llama', '/e/llama-server');
  assert.deepEqual(await bare.measure(), none); assert.equal(said.length, 0);
  // A card that Atlas cannot measure but Linux knows of: said, and the numbers were ordinary memory already.
  const unmeasured = make(none, [], look({ cards: 1, drivers: 0 }));
  await unmeasured.check('llama', '/e/llama-server');
  assert.deepEqual(await unmeasured.measure(), none); assert.match(said.pop()!, /The Vulkan driver for the card is not installed/);
  // NVIDIA: the text engine reaches the card its own way. The picture engine on Linux uses Vulkan, so that much is said. The numbers stay.
  const nv: GpuReading = { kind: 'nvidia', name: 'RTX 4080', totalMb: 16376, freeMb: 16000, usedMb: 376, exact: true, at: 1 };
  const nvidia = make(nv, [], look({ drivers: 0 }));
  await nvidia.check('sd', '/e/sd-server');
  assert.deepEqual(await nvidia.measure(), nv); assert.equal(nvidia.why, null);
  assert.match(said.pop()!, /^Pictures and video cannot use the graphics card yet.*NVIDIA's own driver/);
});

/** A Governor over pretend engines whose logs the test writes. */
function rig() {
  const gpu = new FakeGpu(8000), sup = new PretendSupervisor(gpu), logs = new Map<string, string>(), config: Record<string, any> = { engineCmd: ['x', '--vram', '3000'], vramEstimateMb: 3000 };
  const brain = makeBrain({ id: 'm', name: 'Model', kind: 'builtin-text', config } as any);
  const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' }, brain: id => id === 'm' ? brain : undefined, opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300 },
    whyStopped: id => stopWords(logs.get(id) ?? ''), cardLost: id => /ggml_vulkan: device lost/.test(logs.get(id) ?? ''),
    crashed: id => { if (config.flashAttention || stopWords(logs.get(id) ?? '') !== 'card') return false; config.flashAttention = 'off'; return true; } });
  let n = 0; const get = () => gov.acquire({ id: 't' + n++, brainId: 'm', userId: 'owner', priority: 5 });
  const notes = () => gov.snapshot().events.map(e => e.what);
  return { gpu, sup, gov, logs, config, get, notes };
}

test('a card that is lost under a Vulkan engine does not end the engine: Atlas stops it, and the next job gets a fresh one started the safer way', async () => {
  const r = rig();
  const g = await r.get();
  r.logs.set('m', 'slot launch_slot_: processing task\nggml_vulkan: device lost on Vulkan0\n');
  g.release();
  await until(() => r.notes().some(n => /^Unloaded Model: the graphics card stopped answering it\./.test(n)), 2000, 'the engine without a card is stopped');
  assert.equal(r.gov.snapshotLease('m'), null); assert.equal(r.sup.live.size, 0); assert.equal(r.gpu.used(), 0);
  assert.equal(r.config.flashAttention, 'off');
  r.logs.delete('m');                                        // every start begins a fresh log
  const again = await r.get();
  assert.equal(r.sup.started.length, 2); again.release();
  await sleep(30);
  assert.equal(r.gov.snapshotLease('m'), 'idle', 'an engine whose card is well stays loaded');
});

test('when an engine stops, the reason from its log is told in plain words', async () => {
  const r = rig();
  (await r.get()).release();
  r.logs.set('m', 'ggml_vulkan: Device memory allocation of size 2147483648 failed.\nggml_vulkan: vk::Device::allocateMemory: ErrorOutOfDeviceMemory\n');
  r.sup.live.get('Model').crash();
  await until(() => r.gov.snapshotLease('m') === null);
  assert.ok(r.notes().some(n => n === 'Model stopped unexpectedly; its memory is counted as free again. The graphics card ran out of memory. Close other programs that use it, or choose a smaller model'), r.notes().join(' | '));
  assert.equal(r.config.flashAttention, undefined, 'running out of memory is no reason for the slower way');
  // While loading: the job is told why, not only that it failed.
  r.sup.start = async () => { throw Object.assign(new Error('Model stopped while starting (see its log)'), { stoppedLoading: true }); };
  await assert.rejects(r.get(), /Could not load Model: Model stopped while starting \(see its log\)\. The graphics card ran out of memory/);
  // A log that does not tell leaves the words as they were.
  r.logs.set('m', 'nothing of note');
  await assert.rejects(r.get(), /Could not load Model: Model stopped while starting \(see its log\)$/);
});
