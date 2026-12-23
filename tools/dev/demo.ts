// A demonstration core with stand-in engines and a pretend 8 GB graphics card, for working on
// the screens without loading any real model.   node tools/dev/demo.ts [port]
import fs from 'node:fs';
import os from 'node:os';
import { makeRig, tmpDir } from '../../test/helpers.ts';
import { startCore } from '../../src/core/core.ts';
import { FakeGpu, MeteredSupervisor, textCfg, picCfg } from '../../test/helpers.ts';

// The demo never shows the name of the computer it runs on: it calls itself "Home PC"
// (or the name in ATLAS_DEMO_RIG). Point OLLAMA_MODELS at a made-up folder to keep this
// computer's own Ollama models out of the "Downloaded by Ollama" list as well.
os.hostname = () => process.env.ATLAS_DEMO_RIG || 'Home PC';

const dir = tmpDir('demo');
const gpu = new FakeGpu(8000); gpu.externalMb = 1500; gpu.tempC = Number(process.env.ATLAS_DEMO_GPU_C ?? 61);
const sup = new MeteredSupervisor(gpu);
const core = await startCore({ dataDir: dir, port: Number(process.argv[2] ?? 47611), gpu, supervisor: sup, quiet: true, cpuTemp: async () => (process.env.ATLAS_DEMO_CPU_C ? Number(process.env.ATLAS_DEMO_CPU_C) : null), governor: { settleMs: 50, idleUnloadMs: 120000, marginMb: 300 } });
const slow = ['--delay', '120', '--words', '120', '--load', '1500'];
const t1 = core.brains.add({ name: 'Writer 9B', kind: 'builtin-text', config: textCfg(5000, slow) });
const t2 = core.brains.add({ name: 'Quick Helper 4B', kind: 'builtin-text', config: textCfg(1000, slow) });
const p1 = core.brains.add({ name: 'Painter', kind: 'builtin-image', config: picCfg(5000, ['--delay', '900']) });
// ATLAS_DEMO_VIDEO: any WebM file, shown as the "finished" video. Without it there is no video brain.
if (process.env.ATLAS_DEMO_VIDEO) core.brains.add({ name: 'Film maker', kind: 'builtin-video', config: { ...picCfg(5000, ['--delay', '400', '--video', process.env.ATLAS_DEMO_VIDEO]), width: 1280, height: 704, frames: 73, fps: 24 } });
core.store.run("INSERT INTO users (id, name, role, priority) VALUES ('kid', 'Maya', 'member', 3), ('friend', 'Leo', 'adult', 5)");
// Some history so the usage screens are not empty.
const day = 86_400_000, now = Date.now();
let n = 0;
for (let d = 6; d >= 0; d--) for (let i = 0; i < 4 + (d * 7) % 9; i++) {
  const who = ['owner', 'kid', 'friend'][(i + d) % 3], pic = i % 4 === 3, tb = (i + d) % 3 === 1 ? t2 : t1;
  core.store.run(`INSERT INTO usage (job_id, at, user_id, space, kind, brain_id, brain_name, rig, place, tokens_in, tokens_out, pictures, wait_ms, run_ms, result, detail, pauses, cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    'demo' + (n++), now - d * day - i * 2_700_000, who, 'dashboard', pic ? 'image' : 'text', pic ? p1.row.id : tb.row.id, pic ? p1.row.name : tb.row.name, core.rigName, 'on this PC',
    pic ? 0 : 400 + i * 310, pic ? 0 : 120 + i * 45, pic ? 1 : 0, 300 + i * 900, pic ? 21000 : 4000 + i * 800,
    i === 5 ? 'failed' : i === 7 ? 'stopped' : 'ok', i === 5 ? 'The model server had a problem (code 500)' : i === 7 ? 'stopped by the owner' : i === 2 ? 'paused 1 time, continued where it stopped' : '', i === 2 ? 1 : 0, 0);
}
console.log(`DEMO ${core.url}/?token=${fs.readFileSync(core.paths.token, 'utf8')}`);
process.on('SIGINT', async () => { await core.stop(); process.exit(0); });
