// A demonstration of the mesh: four whole cores on this computer, each with a pretend card and stand-in engines,
// linked door to door, with work going on.   node tools/dev/demo-mesh.ts [port]
import fs from 'node:fs';
import os from 'node:os';
import { startCore, type Core } from '../../src/core/core.ts';
import { freePort } from '../../src/core/engines/supervisor.ts';
import { FakeGpu, MeteredSupervisor, picCfg, sleep, textCfg, tmpDir } from '../../test/helpers.ts';

type M = { name: string; file: string; mb: number; delay: number; words: number; picture?: boolean };
const PCS: { name: string; card: number; models: M[] }[] = [
  { name: 'Study PC', card: 16000, models: [{ name: 'Writer 9B', file: 'gemma-9b-q4_k_m', mb: 6000, delay: 60, words: 120 }, { name: 'Quick Helper 4B', file: 'qwen3-4b-q4_k_m', mb: 3000, delay: 25, words: 80 }] },
  { name: 'Workshop Linux', card: 24000, models: [{ name: 'Coder 32B', file: 'qwen2.5-coder-32b-q4_k_m', mb: 19000, delay: 90, words: 140 }, { name: 'Writer 9B', file: 'gemma-9b-q8_0', mb: 10000, delay: 50, words: 120 }] },
  { name: 'Living room PC', card: 12000, models: [{ name: 'Writer 9B', file: 'gemma-9b-q4_k_m', mb: 6000, delay: 70, words: 120 }, { name: 'Painter', file: 'painter-xl', mb: 7000, delay: 700, words: 0, picture: true }] },
  { name: 'Mini server', card: 8000, models: [{ name: 'Thinker 8B', file: 'deepseek-r1-8b-q4_k_m', mb: 5000, delay: 60, words: 160 }] },
];
const dirs: string[] = [];
const cores: Core[] = [];
for (const [i, pc] of PCS.entries()) {
  const gpu = new FakeGpu(pc.card); gpu.externalMb = 900; const dir = tmpDir('mesh-demo'); dirs.push(dir);
  os.hostname = () => pc.name;       // the demo never shows the name of the computer it runs on
  const core = await startCore({ dataDir: dir, port: i ? 0 : Number(process.argv[2] ?? 47621), gpu, supervisor: new MeteredSupervisor(gpu), quiet: true, governor: { settleMs: 50, idleUnloadMs: 120_000, marginMb: 300 } });
  for (const m of pc.models) core.brains.add({ name: m.name, kind: m.picture ? 'builtin-image' : 'builtin-text', config: { ...(m.picture ? picCfg(m.mb, ['--delay', String(m.delay)]) : textCfg(m.mb, ['--delay', String(m.delay), '--words', String(m.words), '--load', '800'])), modelPath: `/models/${m.file}.gguf` } });
  core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'demo' }] as any;
  await core.door.set({ mode: 'tailscale', port: await freePort() });
  await core.pool.set({ on: true, auto: true });
  cores.push(core);
}
for (const a of cores) for (const b of cores) if (a !== b) {
  const from = PCS[cores.indexOf(a)].name, to = PCS[cores.indexOf(b)].name;
  if (a.pool.names().includes(to)) continue;
  await a.pool.add({ name: to, link: b.door.status().link, code: b.people.invite({ name: from, pc: true }).code });
}
// Two of the others lend their card to the first PC, which has a model that is too big for it: see "Across PCs".
for (const c of cores.slice(1, 3)) await c.split.setLend({ id: c.people.list().find(p => p.pc && p.name === PCS[0].name)!.id, on: true });
cores[0].brains.add({ name: 'Scholar 49B', kind: 'builtin-text', config: { ...textCfg(5000, ['--words', '120']), modelPath: '/models/scholar-49b-q4_k_m.gguf', vramEstimateMb: 27_000 } });
await cores[0].pool.checkAll();
console.log(`DEMO ${cores[0].url}/?token=${fs.readFileSync(cores[0].paths.token, 'utf8')}`);

const ASKS = ['Write a short story about a lighthouse', 'Fix this function: function add(a, b) { return a - b }', 'Prove step by step that the square root of 2 is irrational', 'Translate good morning to French', 'What is the capital of Peru?', 'Write an email to thank a neighbour', 'Hello, how are you today?'];
let going = true;
const stop = async () => { going = false; for (const c of cores) await c.stop().catch(() => {}); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
if (process.env.ATLAS_DEMO_MINUTES) setTimeout(stop, Number(process.env.ATLAS_DEMO_MINUTES) * 60_000);
// ATLAS_DEMO_QUIET=1: nobody asks anything, so every card is free.
for (let n = 0; going; n++) {
  if (process.env.ATLAS_DEMO_QUIET) { await sleep(1000); continue; }
  const c = cores[n % 3 === 2 ? 1 + (n % 3) : 0];
  if (c.jobs.live.size < 6) try {
    if (n % 9 === 4) c.jobs.submitImage({ brainId: cores[2] === c ? 'auto' : c.brains.list().find(b => b.caps.image)?.row.id ?? 'auto', prompt: 'a harbour at dusk' });
    else c.jobs.submitText({ brainId: 'auto', messages: [{ role: 'user', content: ASKS[n % ASKS.length] }] });
  } catch { /* nothing free to choose */ }
  await sleep(1300);
}
